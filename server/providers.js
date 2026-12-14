/**
 * Catalogue des fournisseurs proposes dans l onglet Reglages.
 * `models` = suggestions ; l utilisateur peut toujours saisir un autre identifiant.
 */
export const CATALOG = [
  {
    id: 'openai',
    label: 'ChatGPT (OpenAI)',
    hint: 'platform.openai.com → API keys',
    keyLabel: 'sk-...',
    models: ['gpt-4o', 'gpt-4o-mini', 'gpt-4.1', 'gpt-4.1-mini'],
    tier: 'payant',
  },
  {
    id: 'anthropic',
    label: 'Claude (Anthropic)',
    hint: 'console.anthropic.com → API keys',
    keyLabel: 'sk-ant-...',
    models: ['claude-sonnet-4-5', 'claude-opus-4-1', 'claude-haiku-4-5', 'claude-3-7-sonnet-latest'],
    tier: 'payant',
  },
  {
    id: 'gemini',
    label: 'Gemini (Google)',
    hint: 'aistudio.google.com → Get API key',
    keyLabel: 'AIza...',
    models: ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.5-flash', 'gemini-3.7-flash'],
    tier: 'gratuit',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    hint: 'platform.deepseek.com → API keys',
    keyLabel: 'sk-...',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    tier: 'payant',
  },
  {
    id: 'moonshot',
    label: 'Kimi (Moonshot)',
    hint: 'platform.moonshot.ai → API keys',
    keyLabel: 'sk-...',
    models: ['kimi-latest', 'kimi-k2-0711-preview', 'moonshot-v1-128k'],
    tier: 'payant',
  },
  {
    id: 'groq',
    label: 'Groq',
    hint: 'console.groq.com → API keys',
    keyLabel: 'gsk_...',
    models: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'openai/gpt-oss-120b'],
    tier: 'gratuit',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter (tous les modeles)',
    hint: 'openrouter.ai → Keys',
    keyLabel: 'sk-or-v1-...',
    models: ['nvidia/nemotron-3-ultra-550b-a55b:free', 'meta/muse-ember-1.1:free', 'anthropic/claude-sonnet-4.5', 'openai/gpt-4o'],
    tier: 'gratuit',
  },
];

export function providerInfo(id) {
  return CATALOG.find((p) => p.id === id) || null;
}
