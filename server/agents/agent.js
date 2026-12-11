import { buildSystemPrompt, loadHistory, appendMessage } from '../memory/store.js';
import { toolSchemas, executeTool, TOOLS } from '../tools/index.js';
import { runWithFallback } from '../llm/registry.js';

const TOOL_NAMES = new Set(TOOLS.map((t) => t.name));

/**
 * Certains petits modeles locaux ecrivent l appel d outil en JSON dans le texte
 * au lieu d utiliser le champ tool_calls. On le recupere pour que l utilisateur
 * ne voie pas de JSON brut.
 */
export function extractPseudoToolCalls(text) {
  const source = String(text || '');
  const calls = [];
  const spans = [];
  let idx = 0;

  while (idx < source.length) {
    const start = source.indexOf('{"name"', idx);
    if (start === -1) break;

    let depth = 0;
    let end = -1;
    let inString = false;
    let escaped = false;
    for (let i = start; i < source.length; i++) {
      const ch = source[i];
      if (inString) {
        if (escaped) { escaped = false; continue; }
        if (ch === '\\') { escaped = true; continue; }
        if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') { inString = true; continue; }
      if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) { end = i + 1; break; }
      }
    }
    if (end === -1) break;

    const raw = source.slice(start, end);
    try {
      const obj = JSON.parse(raw);
      const name = obj.name || obj.tool || obj.function?.name;
      const args = obj.parameters || obj.arguments || obj.args || obj.function?.arguments || {};
      if (name && TOOL_NAMES.has(name)) {
        calls.push({
          id: 'pseudo_' + Math.random().toString(36).slice(2),
          type: 'function',
          function: { name, arguments: JSON.stringify(args) },
        });
        spans.push([start, end]);
      }
    } catch { /* pas un appel d outil */ }
    idx = end;
  }

  let cleaned = source;
  for (const [a, b] of spans.reverse()) cleaned = cleaned.slice(0, a) + cleaned.slice(b);
  cleaned = cleaned.replace(/\n{3,}/g, '\n\n').trim();
  return { calls, cleaned };
}

const AGENT_PROMPTS = {
  agentA: 'Tu es agentA, developpeur principal du projet JARVIS. Tu implementes, tu corriges, tu livres du code fonctionnel. Verrouille un fichier (coord_lock) avant de le modifier et journalise tes changements (coord_log).',
  agentB: 'Tu es agentB, architecte et auditeur. Tu cherches les bugs, les failles et les regressions. Tu proposes des corrections precises, tu ne reecris pas tout. Tu communiques tes conclusions a agentA via coord_send.',
};

/**
 * Boucle ReAct : LLM -> outils -> LLM -> reponse finale.
 * emit : (event) => void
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
  const history = loadHistory(sessionId);
  const messages = [
    { role: 'system', content: buildSystemPrompt({ query: userText }) + '\n\n' + (AGENT_PROMPTS[agent] || '') + (systemExtra ? '\n\n' + systemExtra : '') },
    ...history,
    { role: 'user', content: userText },
  ];

  appendMessage(sessionId, { role: 'user', content: userText });

  const transcript = [];
  let finalText = '';
  const tools = toolSchemas();
  const t0 = Date.now();

  for (let step = 0; step < maxSteps; step++) {
    const result = await runWithFallback({
      role: agent === 'agentB' ? 'auditor' : 'primary',
      preferred: preferredModel,
      messages,
      tools,
      temperature: agent === 'agentB' ? 0.2 : 0.7,
      signal,
      onEvent: (evt) => emit(evt),
      onText: (chunk) => emit({ type: 'delta', text: chunk }),
    });

    let resolvedCalls = result.toolCalls;
    let visibleText = result.text || '';

    if (!resolvedCalls.length && visibleText) {
      const pseudo = extractPseudoToolCalls(visibleText);
      if (pseudo.calls.length) {
        resolvedCalls = pseudo.calls;
        visibleText = pseudo.cleaned;
        emit({ type: 'replace_text', text: visibleText });
      }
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

    emit({ type: 'usage', model: result.model, usage: result.usage });

    if (!resolvedCalls.length) break;

    for (const call of assistantMsg.tool_calls) {
      emit({ type: 'tool_call', id: call.id, name: call.function.name, args: call.function.arguments, agent });

      let out;
      try {
        const parsed = JSON.parse(call.function.arguments || '{}');
        out = await executeTool(call.function.name, parsed, { agent, approve });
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

      const payload = out.ok
        ? JSON.stringify(out.output ?? null)
        : JSON.stringify({ error: out.error || 'echec', refused: !!out.denied });

      const toolMsg = { role: 'tool', tool_call_id: call.id, content: payload.slice(0, 12000) };
      messages.push(toolMsg);
      transcript.push(toolMsg);

      if (!out.ok && out.denied) {
        const note = 'L utilisateur a refuse cette action. Ne la relance pas ; propose une alternative ou demande des precisions.';
        messages.push({ role: 'system', content: note });
      }
    }
  }

  if (finalText) appendMessage(sessionId, { role: 'assistant', content: finalText });

  emit({ type: 'done', text: finalText, durationMs: Date.now() - t0 });
  return { text: finalText, transcript };
}
