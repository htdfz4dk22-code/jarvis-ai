import { PROVIDERS, apiKeyFor, getSettings, providerBaseUrl } from '../config.js';
import { streamChat, LLMError } from './provider.js';

export function describeModel(m) {
  const def = PROVIDERS[m.provider] || {};
  return {
    name: m.name,
    provider: m.provider,
    providerLabel: def.label || m.provider,
    model: m.model,
    role: m.role,
    enabled: !!m.enabled,
    hasKey: !!apiKeyFor(m.provider),
    free: isFreeModel(m),
  };
}

export function listModels() {
  return getSettings().models.map(describeModel);
}

export function resolveModel(name) {
  const models = getSettings().models;
  return models.find((m) => m.name === name) || models.find((m) => m.model === name) || null;
}

/**
 * Ordre de tentative : role demande d abord, puis le reste des modeles actifs.
 * Seuls les modeles actives ET dotes d une cle sont retenus.
 */
export function isFreeModel(m) {
  if (!m) return false;
  if (m.free === true) return true;
  if (m.provider === 'ollama') return true;
  return /:free$/.test(String(m.model || ''));
}

export function buildChain(role) {
  const settings = getSettings();
  const models = settings.models.filter((m) => {
    if (!m.enabled || !apiKeyFor(m.provider)) return false;
    if (settings.freeOnly && !isFreeModel(m)) return false;
    return true;
  });
  const sorted = [...models].sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
  if (!role) return sorted;
  return [...sorted.filter((m) => m.role === role), ...sorted.filter((m) => m.role !== role)];
}

/**
 * Execute une requete avec fallback automatique.
 * onEvent recoit : {type:'model', model} | {type:'fallback', from, to, reason}
 * Retourne { text, reasoning, toolCalls, model, usage }.
 */
export async function runWithFallback({ role, preferred, messages, tools, temperature, maxTokens, signal, onEvent, onText, onReasoning, timeoutMs }) {
  const chain = buildChain(role);
  if (preferred) {
    const idx = chain.findIndex((m) => m.name === preferred || m.model === preferred);
    if (idx > 0) {
      chain.unshift(chain.splice(idx, 1)[0]);
    } else if (idx === -1) {
      // modele designe par le routage mais desactive dans les reglages : on l ajoute en tete
      const routed = getSettings().models.find((m) => (m.name === preferred || m.model === preferred) && apiKeyFor(m.provider));
      if (routed) chain.unshift(routed);
    }
  }
  if (!chain.length) {
    throw new LLMError('Aucun modele disponible : active un modele et renseigne sa cle API dans .env');
  }

  let lastError = null;
  for (let i = 0; i < chain.length; i++) {
    const candidate = chain[i];
    const def = PROVIDERS[candidate.provider];
    let produced = false;
    try {
      onEvent?.({ type: 'model', model: candidate.model, name: candidate.name, provider: candidate.provider, index: i });
      onEvent?.({ type: 'status', state: 'thinking', model: candidate.name });

      let text = '';
      let reasoning = '';
      let toolCalls = [];
      let usage = null;

      for await (const evt of streamChat({
        baseUrl: providerBaseUrl(candidate.provider),
        apiKey: apiKeyFor(candidate.provider),
        model: candidate.model,
        messages,
        tools,
        temperature,
        maxTokens: candidate.maxTokens || maxTokens,
        signal,
        timeoutMs: candidate.timeoutMs || timeoutMs,
      })) {
        if (evt.type === 'text') {
          produced = true;
          text += evt.value;
          onText?.(evt.value);
        } else if (evt.type === 'reasoning') {
          reasoning += evt.value;
          onReasoning?.(evt.value);
        } else if (evt.type === 'finish') {
          toolCalls = evt.toolCalls;
          usage = evt.usage;
          if (toolCalls.length) produced = true;
        }
      }

      if (!produced && !text.trim()) throw new LLMError('Reponse vide', { retryable: true });
      return { text, reasoning, toolCalls, model: candidate.model, name: candidate.name, usage };
    } catch (err) {
      lastError = err;
      const next = chain[i + 1];
      if (err?.name === 'AbortError' || signal?.aborted) throw err;
      if (produced || !next) {
        throw new LLMError(candidate.model + ' : ' + err.message, { status: err.status, retryable: err.retryable });
      }
      onEvent?.({ type: 'fallback', from: candidate.name, to: next.name, reason: err.message });
    }
  }
  throw lastError || new LLMError('Echec de tous les modeles');
}
