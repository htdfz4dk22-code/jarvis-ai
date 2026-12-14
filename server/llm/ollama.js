import { providerBaseUrl } from '../config.js';

/** Liste les modeles installes sur l instance Ollama locale. */
export async function listOllamaModels({ timeoutMs = 2500 } = {}) {
  const base = providerBaseUrl('ollama').replace(/\/v1$/, '');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    // 1) Ollama natif : /api/tags
    const res = await fetch(base + '/api/tags', { signal: ctrl.signal });
    if (res.ok) {
      const data = await res.json();
      const models = (data.models || []).map((m) => ({
        name: m.name,
        sizeGb: m.size ? Number((m.size / 1e9).toFixed(1)) : null,
        family: m.details?.family || '',
        params: m.details?.parameter_size || '',
      }));
      return { up: true, baseUrl: base, models, error: null, runtime: 'ollama' };
    }

    // 2) Tout serveur local compatible OpenAI : LM Studio, llama.cpp, MLX, Jan, vLLM
    const alt = await fetch(base + '/v1/models', { signal: ctrl.signal });
    if (alt.ok) {
      const data = await alt.json();
      const models = (data.data || []).map((m) => ({
        name: m.id,
        sizeGb: null,
        family: '',
        params: m.owned_by || '',
      }));
      return { up: true, baseUrl: base, models, error: null, runtime: 'openai-compatible' };
    }
    return { up: false, baseUrl: base, models: [], error: 'HTTP ' + res.status };
  } catch (err) {
    return {
      up: false,
      baseUrl: base,
      models: [],
      error: err.name === 'AbortError' ? 'delai depasse' : err.message,
    };
  } finally {
    clearTimeout(timer);
  }
}
