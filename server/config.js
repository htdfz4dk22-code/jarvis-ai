import 'dotenv/config';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '..');
export const STATE_DIR = path.join(ROOT, '.jarvis');

/**
 * Dossier sur lequel le modele travaille (clone GitHub, projet Roblox, etc.).
 * Par defaut : le dossier de JARVIS lui-meme. Surchargeable par JARVIS_WORKSPACE.
 */
export const WORKSPACE = (() => {
  const raw = (process.env.JARVIS_WORKSPACE || '').trim();
  if (!raw) return ROOT;
  return path.resolve(raw.replace(/^~(?=\/|$)/, os.homedir()));
})();
export const PATHS = {
  root: ROOT,
  state: STATE_DIR,
  settings: path.join(STATE_DIR, 'settings.json'),
  secrets: path.join(STATE_DIR, 'secrets.json'),
  sessions: path.join(STATE_DIR, 'memory', 'sessions'),
  longterm: path.join(STATE_DIR, 'memory', 'longterm.json'),
  profile: path.join(STATE_DIR, 'memory', 'profile.json'),
  changelog: path.join(STATE_DIR, 'changelog.jsonl'),
  mailbox: path.join(STATE_DIR, 'mailbox.jsonl'),
  locks: path.join(STATE_DIR, 'locks'),
  reviews: path.join(STATE_DIR, 'reviews'),
};

/**
 * Profils de performance. `tools` = nombre max d outils envoyes au modele,
 * `maxTokens` = plafond de la reponse, `timeoutMs` = delai avant bascule.
 */
export const PROFILES = {
  fast:     { tools: 12, maxTokens: 500,  timeoutMs: 30000,  temperature: 0.5, label: 'Rapide' },
  balanced: { tools: 20, maxTokens: 900,  timeoutMs: 60000,  temperature: 0.7, label: 'Équilibré' },
  power:    { tools: 99, maxTokens: 3200, timeoutMs: 180000, temperature: 0.7, label: 'Puissant' },
};

export function currentProfile() {
  const name = getSettings().perf?.profile || 'balanced';
  return { name, ...(PROFILES[name] || PROFILES.balanced) };
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

export function writeJson(file, value) {
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
  return value;
}

export function appendJsonl(file, entry) {
  ensureDir(path.dirname(file));
  fs.appendFileSync(file, JSON.stringify(entry) + '\n');
}

export function readJsonl(file, limit = 500) {
  try {
    const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
    return lines.slice(-limit).map((l) => {
      try { return JSON.parse(l); } catch { return null; }
    }).filter(Boolean);
  } catch {
    return [];
  }
}

export const PROVIDERS = {
  deepseek:   { label: 'DeepSeek',      baseUrl: 'https://api.deepseek.com/v1',      apiKeyEnv: 'DEEPSEEK_API_KEY' },
  openai:     { label: 'OpenAI',        baseUrl: 'https://api.openai.com/v1',        apiKeyEnv: 'OPENAI_API_KEY' },
  openrouter: { label: 'OpenRouter',    baseUrl: 'https://openrouter.ai/api/v1',     apiKeyEnv: 'OPENROUTER_API_KEY' },
  groq:       { label: 'Groq',          baseUrl: 'https://api.groq.com/openai/v1',   apiKeyEnv: 'GROQ_API_KEY' },
  moonshot:   { label: 'Moonshot',      baseUrl: 'https://api.moonshot.ai/v1',       apiKeyEnv: 'MOONSHOT_API_KEY' },
  ollama:     { label: 'Ollama (local)', baseUrl: 'http://127.0.0.1:11434/v1',        apiKeyEnv: 'OLLAMA_API_KEY', needsKey: false },
  gemini:     { label: 'Google Gemini',  baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', apiKeyEnv: 'GEMINI_API_KEY' },
  anthropic:  { label: 'Anthropic Claude', baseUrl: 'https://api.anthropic.com/v1', apiKeyEnv: 'ANTHROPIC_API_KEY' },
  cerebras:   { label: 'Cerebras',        baseUrl: 'https://api.cerebras.ai/v1',     apiKeyEnv: 'CEREBRAS_API_KEY' },
  nvidia:     { label: 'NVIDIA NIM',      baseUrl: 'https://integrate.api.nvidia.com/v1', apiKeyEnv: 'NVIDIA_API_KEY' },
  brave:      { label: 'Brave Search',     baseUrl: 'https://api.search.brave.com/res/v1', apiKeyEnv: 'BRAVE_API_KEY', searchOnly: true },
};

export const DEFAULT_PERSONALITY = [
  'Tu es JARVIS, l assistant personnel de Martial. Tu parles francais par defaut.',
  'Ton : calme, precis, un peu sarcastique, jamais bavard. Phrases courtes.',
  'Tu appelles l utilisateur "Monsieur" quand c est naturel, sans en faire trop.',
  'Tu ne recites jamais tes propres capacites. Tu agis.',
  'Quand une action systeme est necessaire, tu appelles l outil approprie au lieu d expliquer comment le faire.',
  'Si une information te manque et qu elle est essentielle, pose UNE question courte.',
].join(' ');

const DEFAULTS = {
  language: 'fr-FR',
  personality: DEFAULT_PERSONALITY,
  models: [
    { name: 'nemotron-ultra',    provider: 'openrouter', model: 'nvidia/nemotron-3-ultra-550b-a55b:free', role: 'primary', enabled: true, order: 1, free: true },
    { name: 'muse-ember',        provider: 'openrouter', model: 'meta/muse-ember-1.1:free', role: 'fallback', enabled: true, order: 2, free: true },
    { name: 'gemini-flash-lite', provider: 'gemini',   model: 'gemini-3.5-flash-lite', role: 'fallback', enabled: false, order: 3, free: true },
    { name: 'groq-gpt-oss',      provider: 'groq',     model: 'openai/gpt-oss-120b', role: 'fallback', enabled: false, order: 4, free: true },
    { name: 'ollama-local',      provider: 'ollama',   model: 'llama3.2',          role: 'fallback', enabled: true, order: 9, free: true, maxTokens: 350, timeoutMs: 45000 },
    { name: 'deepseek-flash',    provider: 'deepseek', model: 'deepseek-flash',    role: 'fallback', enabled: false, order: 5 },
    { name: 'deepseek-v4-pro',   provider: 'deepseek', model: 'deepseek-v4-pro',   role: 'auditor',  enabled: false, order: 6 },
    { name: 'gpt-4o-mini',       provider: 'openai',   model: 'gpt-4o-mini',       role: 'fallback', enabled: false, order: 7 },
  ],
  freeOnly: true,
  perf: { profile: 'balanced' },
  routing: { enabled: true, general: 'groq', hard: 'gemini', code: 'nvidia' },
  security: { token: '', allowOrigins: [] },
  agents: { dev: 'deepseek-chat', auditor: 'deepseek-reasoner' },
  tools: { autoApproveSafe: true, autoApproveSensitive: false, shellTimeoutMs: 60000 },
  // Par outil : 'ask' (demander), 'allow' (autoriser sans demander), 'deny' (interdire)
  permissions: {},
  memory: { maxContextMessages: 24, longTermPerTurn: 6 },
  sync: { enabled: true, intervalMs: 300000 },
};

function deepMerge(base, patch) {
  if (!patch || typeof patch !== 'object') return base;
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && base && typeof base[k] === 'object' && !Array.isArray(base[k])) {
      out[k] = deepMerge(base[k], v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

let cached = null;

/** Ajoute les modeles apparus dans une nouvelle version, sans ecraser les choix existants. */
function mergeNewModels(settings) {
  const models = Array.isArray(settings.models) ? settings.models.slice() : [];
  const names = new Set(models.map((m) => m.name));
  const pairs = new Set(models.map((m) => m.provider + '|' + m.model));
  let changed = false;
  for (const def of DEFAULTS.models) {
    if (names.has(def.name) || pairs.has(def.provider + '|' + def.model)) continue;
    models.push({ ...def });
    changed = true;
  }
  if (changed) settings.models = models;
  return settings;
}

export function getSettings() {
  if (cached) return cached;
  ensureDir(STATE_DIR);
  cached = mergeNewModels(deepMerge(DEFAULTS, readJson(PATHS.settings, {})));
  return cached;
}

export function saveSettings(patch) {
  const merged = deepMerge(getSettings(), patch);
  cached = merged;
  writeJson(PATHS.settings, merged);
  return merged;
}

function loadSecrets() {
  return readJson(PATHS.secrets, {});
}

/** Ecrit (ou supprime) la cle d un fournisseur dans .jarvis/secrets.json. */
export function setSecret(provider, key) {
  const secrets = loadSecrets();
  const clean = String(key || '').trim();
  if (clean) secrets[provider] = clean;
  else delete secrets[provider];
  writeJson(PATHS.secrets, secrets);
  try { fs.chmodSync(PATHS.secrets, 0o600); } catch { /* ignore */ }
  return true;
}

export function apiKeyFor(provider) {
  const def = PROVIDERS[provider];
  if (!def) return '';
  if (def.needsKey === false) return (process.env[def.apiKeyEnv] || 'local').trim();
  const fromEnv = (process.env[def.apiKeyEnv] || '').trim();
  if (fromEnv) return fromEnv;
  return (loadSecrets()[provider] || '').trim();
}

export function providerBaseUrl(provider) {
  const def = PROVIDERS[provider];
  if (!def) return '';
  if (provider === 'ollama') {
    const host = (process.env.OLLAMA_HOST || '').trim().replace(/\/+$/, '');
    if (host) return host.startsWith('http') ? host + '/v1' : 'http://' + host + '/v1';
  }
  return def.baseUrl;
}

export function maskKey(key) {
  if (!key) return '';
  if (key.length <= 8) return '****';
  return key.slice(0, 4) + '...' + key.slice(-4);
}
