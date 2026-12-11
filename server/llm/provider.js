export class LLMError extends Error {
  constructor(message, { status = 0, retryable = false } = {}) {
    super(message);
    this.name = 'LLMError';
    this.status = status;
    this.retryable = retryable;
  }
}

const RETRYABLE_STATUS = new Set([408, 409, 429, 500, 502, 503, 504]);

async function* sseStream(body) {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    let idx;
    while ((idx = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line || line.startsWith(':')) continue;
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') return;
      try {
        yield JSON.parse(data);
      } catch {
        /* fragment SSE invalide : ignore */
      }
    }
  }
}

/**
 * Stream une completion chat. Async generator.
 * Emet : { type: 'text' | 'reasoning', value } puis { type: 'finish', toolCalls, finishReason, usage }.
 */
export async function* streamChat({
  baseUrl,
  apiKey,
  model,
  messages,
  tools,
  temperature = 0.7,
  maxTokens,
  signal,
  timeoutMs = 120000,
  extraHeaders = {},
}) {
  if (!apiKey) throw new LLMError('Cle API absente pour ce fournisseur', { retryable: false });

  const body = { model, messages, stream: true, temperature };
  if (maxTokens) body.max_tokens = maxTokens;
  if (tools && tools.length) {
    body.tools = tools;
    body.tool_choice = 'auto';
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error('timeout')), timeoutMs);
  const onAbort = () => ctrl.abort(signal.reason);
  if (signal) signal.addEventListener('abort', onAbort, { once: true });

  const url = String(baseUrl).replace(/\/+$/, '') + '/chat/completions';

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + apiKey,
        ...extraHeaders,
      },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new LLMError('HTTP ' + res.status + ' ' + text.slice(0, 400), {
        status: res.status,
        retryable: RETRYABLE_STATUS.has(res.status),
      });
    }
    if (!res.body) throw new LLMError('Reponse vide du fournisseur', { retryable: true });

    const toolAcc = new Map();
    let finishReason = null;
    let usage = null;

    for await (const evt of sseStream(res.body)) {
      const choice = evt.choices && evt.choices[0];
      if (evt.usage) usage = evt.usage;
      if (!choice) continue;
      const delta = choice.delta || {};

      if (delta.content) yield { type: 'text', value: delta.content };
      if (delta.reasoning_content) yield { type: 'reasoning', value: delta.reasoning_content };

      if (delta.tool_calls) {
        for (const tc of delta.tool_calls) {
          const key = tc.index ?? 0;
          const acc = toolAcc.get(key) || { id: '', type: 'function', function: { name: '', arguments: '' } };
          if (tc.id) acc.id = tc.id;
          if (tc.function?.name) acc.function.name += tc.function.name;
          if (tc.function?.arguments) acc.function.arguments += tc.function.arguments;
          toolAcc.set(key, acc);
        }
      }
      if (choice.finish_reason) finishReason = choice.finish_reason;
    }

    const toolCalls = [...toolAcc.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v).filter((c) => c.function.name);
    yield { type: 'finish', toolCalls, finishReason, usage };
  } catch (err) {
    if (err instanceof LLMError) throw err;
    const aborted = ctrl.signal.aborted;
    const msg = aborted ? 'Requete interrompue ou expiree' : err.message;
    throw new LLMError(msg, { retryable: true });
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

/** Collecte un stream complet en un seul message assistant (usage: audit, titres, resumes). */
export async function complete(opts) {
  let text = '';
  let reasoning = '';
  const toolCalls = [];
  for await (const evt of streamChat(opts)) {
    if (evt.type === 'text') text += evt.value;
    else if (evt.type === 'reasoning') reasoning += evt.value;
    else if (evt.type === 'finish') toolCalls.push(...evt.toolCalls);
  }
  return { role: 'assistant', content: text, reasoning, toolCalls };
}
