import { providerBaseUrl, apiKeyFor } from '../config.js';

/**
 * Liste les modeles reellement gratuits (prix 0 en entree ET en sortie) chez OpenRouter,
 * capables d appels d outils. Trie par fenetre de contexte decroissante.
 */
export async function listFreeModels({ timeoutMs = 8000 } = {}) {
  const base = providerBaseUrl('openrouter').replace(/\/v1$/, '');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);

  try {
    const headers = {};
    const key = apiKeyFor('openrouter');
    if (key) headers.authorization = 'Bearer ' + key;

    const res = await fetch(base + '/v1/models', { headers, signal: ctrl.signal });
    if (!res.ok) return { up: false, models: [], error: 'HTTP ' + res.status };

    const data = await res.json();
    const isZero = (v) => v === '0' || v === '0.0' || Number(v) === 0;
    const models = (data.data || [])
      .filter((m) => {
        const p = m.pricing || {};
        if (!isZero(p.prompt) || !isZero(p.completion)) return false;
        return (m.supported_parameters || []).includes('tools');
      })
      .map((m) => ({
        id: m.id,
        name: m.name,
        context: m.context_length || 0,
        created: m.created || 0,
        vision: (m.architecture?.input_modalities || []).includes('image'),
      }))
      .sort((a, b) => b.context - a.context);

    return { up: true, models, error: null, hasKey: !!key };
  } catch (err) {
    return {
      up: false,
      models: [],
      error: err.name === 'AbortError' ? 'delai depasse' : err.message,
    };
  } finally {
    clearTimeout(timer);
  }
}
