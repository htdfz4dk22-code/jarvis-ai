import { buildSystemPrompt, loadHistory, appendMessage } from '../memory/store.js';
import { toolSchemas, executeTool } from '../tools/index.js';
import { runWithFallback } from '../llm/registry.js';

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

    const assistantMsg = { role: 'assistant', content: result.text || '' };
    if (result.toolCalls.length) {
      assistantMsg.tool_calls = result.toolCalls.map((tc) => ({
        id: tc.id || 'call_' + Math.random().toString(36).slice(2),
        type: 'function',
        function: { name: tc.function.name, arguments: tc.function.arguments || '{}' },
      }));
    }
    messages.push(assistantMsg);
    transcript.push(assistantMsg);
    if (result.text) finalText = result.text;

    emit({ type: 'usage', model: result.model, usage: result.usage });

    if (!result.toolCalls.length) break;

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
