import { buildSystemPrompt, loadHistory, appendMessage } from '../memory/store.js';
import { selectTools, toolSchemas, executeTool, TOOLS } from '../tools/index.js';
import { runWithFallback } from '../llm/registry.js';
import { currentProfile, getSettings } from '../config.js';
import { routeTask } from '../llm/router.js';
import { extractPseudoToolCalls } from '../llm/tooljson.js';

const TOOL_NAMES = new Set(TOOLS.map((t) => t.name));
const TOOL_BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

const CODE_WORKFLOW = 'Pour toute modification de code : code_search ou code_outline pour trouver le bon endroit, puis file_patch (pas file_write) pour modifier, puis code_test. Si code_test est rouge, corrige ou appelle code_rollback. Avant une modification risquee, code_checkpoint cree un point de retour.';

const AGENT_PROMPTS = {
  agentA: 'Tu es agentA, developpeur principal du projet JARVIS. Tu implementes, tu corriges, tu livres du code fonctionnel. Verrouille un fichier (coord_lock) avant de le modifier et journalise tes changements (coord_log).',
  agentB: 'Tu es agentB, architecte et auditeur. Tu cherches les bugs, les failles et les regressions. Tu proposes des corrections precises, tu ne reecris pas tout. Tu communiques tes conclusions a agentA via coord_send.',
};

async function runCall(call, { agent, approve, emit }) {
  emit({ type: 'tool_call', id: call.id, name: call.function.name, args: call.function.arguments, agent });
  let out;
  try {
    const parsed = JSON.parse(call.function.arguments || '{}');
    out = await executeTool(call.function.name, parsed, { agent, approve, emit });
  } catch (err) {
    out = { ok: false, error: 'Arguments illisibles : ' + err.message };
  }
  emit({
    type: 'tool_result',
    id: call.id,
    name: call.function.name,
    ok: out.ok,
    denied: !!out.denied,
    output: out.ok ? out.output : out.error,
  });
  return { call, out };
}

/**
 * Boucle ReAct : LLM -> outils -> LLM -> reponse finale.
 * Optimisations : jeux d outils reduits, outils non sensibles en parallele,
 * plafond de jetons et delai par profil.
 */
export async function runAgent({
  agent = 'agentA',
  sessionId = 'main',
  userText,
  emit = () => {},
  signal,
  approve,
  preferredModel,
  maxSteps = 8,
  systemExtra = '',
}) {
  const profile = currentProfile();
  const settings = getSettings();
  const route = routeTask(userText);
  const routingOn = settings.routing?.enabled !== false;

  // Le modele de la categorie passe devant ; le reste de la chaine sert de secours.
  const routeProvider = routingOn ? settings.routing?.[route.category] : null;
  const routeModel = routeProvider
    ? (settings.models.find((m) => m.provider === routeProvider && m.enabled)
       || settings.models.find((m) => m.provider === routeProvider) || {}).model
    : null;

  if (routingOn && routeModel) {
    emit({ type: 'route', category: route.category, provider: routeProvider, model: routeModel, reason: route.reason });
  }
  const history = loadHistory(sessionId);
  const messages = [
    { role: 'system', content: buildSystemPrompt({ query: userText }) + '\n\n' + (AGENT_PROMPTS[agent] || '') + '\n\n' + CODE_WORKFLOW + (systemExtra ? '\n\n' + systemExtra : '') },
    ...history,
    { role: 'user', content: userText },
  ];

  appendMessage(sessionId, { role: 'user', content: userText });

  const selected = selectTools(userText + ' ' + history.slice(-2).map((m) => m.content).join(' '), profile.tools);
  const tools = toolSchemas(selected);

  const transcript = [];
  let finalText = '';
  const t0 = Date.now();
  let firstTokenAt = 0;
  let toolCount = 0;
  let promptTokens = 0;

  let toolsDisabled = false;

  for (let step = 0; step < maxSteps; step++) {
    const activeTools = toolsDisabled ? [] : tools;
    let result;
    try {
      result = await runWithFallback({
        role: agent === 'agentB' ? 'auditor' : 'primary',
        preferred: preferredModel || routeModel || undefined,
        messages,
        tools: activeTools,
        temperature: profile.temperature,
        maxTokens: profile.maxTokens,
        timeoutMs: profile.timeoutMs,
        signal,
        onEvent: (evt) => {
          if (evt.type === 'model') emit(evt);
          else if (evt.type === 'fallback') emit(evt);
        },
        onText: (chunk) => {
          if (!firstTokenAt) firstTokenAt = Date.now();
          emit({ type: 'delta', text: chunk });
        },
      });
    } catch (err) {
      // Un petit modele local peut caler quand on lui envoie des outils.
      // On rejoue une fois sans outils plutot que de laisser l utilisateur sans reponse.
      if (activeTools.length && /interrompue|expiree|timeout|abort/i.test(err.message || '')) {
        toolsDisabled = true;
        emit({ type: 'notice', text: 'Le modele local a depasse le delai avec les outils : nouvelle tentative sans outils.' });
        continue;
      }
      throw err;
    }

    let resolvedCalls = result.toolCalls;
    let visibleText = result.text || '';

    if (!resolvedCalls.length && visibleText) {
      const pseudo = extractPseudoToolCalls(visibleText, TOOL_NAMES);
      if (pseudo.calls.length) {
        resolvedCalls = pseudo.calls;
        visibleText = pseudo.cleaned;
        emit({ type: 'replace_text', text: visibleText });
      }
    }

    // Un petit modele peut repeter le meme appel plusieurs fois dans le meme tour :
    // on ne l execute qu une fois.
    if (resolvedCalls.length > 1) {
      const seen = new Set();
      resolvedCalls = resolvedCalls.filter((c) => {
        const key = c.function.name + '|' + (c.function.arguments || '');
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }

    const assistantMsg = { role: 'assistant', content: visibleText };
    if (resolvedCalls.length) {
      assistantMsg.tool_calls = resolvedCalls.map((tc) => ({
        id: tc.id || 'call_' + Math.random().toString(36).slice(2),
        type: 'function',
        function: { name: tc.function.name, arguments: tc.function.arguments || '{}' },
      }));
    }
    messages.push(assistantMsg);
    transcript.push(assistantMsg);
    if (visibleText) finalText = visibleText;

    if (result.usage?.prompt_tokens) promptTokens += result.usage.prompt_tokens;
    emit({ type: 'usage', model: result.model, usage: result.usage });

    if (!resolvedCalls.length) break;

    // Les outils non sensibles partent en parallele ; les sensibles restent
    // sequentiels pour que les confirmations s affichent une par une.
    const safe = [];
    const guarded = [];
    for (const call of assistantMsg.tool_calls) {
      const def = TOOL_BY_NAME.get(call.function.name);
      (def && def.sensitive ? guarded : safe).push(call);
    }

    const results = new Map();
    if (safe.length) {
      const done = await Promise.all(safe.map((call) => runCall(call, { agent, approve, emit })));
      for (const r of done) results.set(r.call.id, r.out);
    }
    for (const call of guarded) {
      const r = await runCall(call, { agent, approve, emit });
      results.set(r.call.id, r.out);
    }

    for (const call of assistantMsg.tool_calls) {
      toolCount += 1;
      const out = results.get(call.id) || { ok: false, error: 'resultat manquant' };
      const payload = out.ok ? JSON.stringify(out.output ?? null) : JSON.stringify({ error: out.error || 'echec', refused: !!out.denied });
      messages.push({ role: 'tool', tool_call_id: call.id, content: payload.slice(0, 12000) });
      transcript.push({ role: 'tool', tool_call_id: call.id, content: payload.slice(0, 200) });
      if (!out.ok && out.denied) {
        messages.push({ role: 'system', content: 'L utilisateur a refuse cette action. Ne la relance pas ; propose une alternative ou demande des precisions.' });
      }
    }
  }

  if (finalText) appendMessage(sessionId, { role: 'assistant', content: finalText });

  emit({
    type: 'done',
    text: finalText,
    durationMs: Date.now() - t0,
    firstTokenMs: firstTokenAt ? firstTokenAt - t0 : null,
    toolsUsed: toolCount,
    toolsOffered: tools.length,
    promptTokens,
    profile: profile.name,
  });
  return { text: finalText, transcript };
}
