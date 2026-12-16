import express from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { WebSocketServer } from 'ws';

import { ROOT, PATHS, ensureDir, getSettings, saveSettings, apiKeyFor, maskKey, PROVIDERS, setSecret } from './config.js';
import { CATALOG } from './providers.js';
import { execFileSync } from 'node:child_process';
import { listModels, buildChain } from './llm/registry.js';
import { getSettings as _gs } from './config.js';
import {
  loadHistory, clearHistory, listSessions, listFacts, rememberFact,
} from './memory/store.js';
import { runAgent } from './agents/agent.js';
import { runPair } from './agents/pair.js';
import { requestApproval, resolveApproval } from './agents/approvals.js';
import { status as coordStatus, readChangelog } from './agents/coordinator.js';
import { startAutoSync, syncOnce, syncState } from './sync.js';
import { listOllamaModels } from './llm/ollama.js';
import { listFreeModels } from './llm/openrouter.js';
import { TOOLS } from './tools/index.js';
import { loadMcp, status as mcpStatus, mcpConfig, saveMcpConfig, stopAll as stopMcp } from './mcp/manager.js';
import * as games from './tools/games.js';


/** Identite du code en cours d execution : permet de reperer un clone ou un process en retard. */
const BUILD = (() => {
  let commit = 'inconnu';
  try {
    commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: appDir(), encoding: 'utf8' }).trim();
  } catch { /* pas un depot */ }
  return { commit, tools: TOOLS.length, startedAt: new Date().toISOString() };
})();

function appDir() {
  return path.resolve(import.meta.dirname, '..');
}
const app = express();
const server = http.createServer(app);
const basePort = Number(process.env.PORT) || 7788;

for (const d of [PATHS.state, PATHS.sessions, PATHS.locks, PATHS.reviews, path.join(PATHS.state, 'tts')]) ensureDir(d);

app.use(express.json({ limit: '4mb' }));

/* --- acces depuis une autre origine (coque Base 44, page distante) --- */
function localOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const u = new URL(origin);
    return u.host === req.headers.host || u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  } catch { return false; }
}

function currentToken() {
  const settings = getSettings();
  if (!settings.security) settings.security = { token: '', allowOrigins: [] };
  if (!settings.security.token) {
    settings.security.token = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
    saveSettings({ security: settings.security });
  }
  return settings.security.token;
}

app.use((req, res, next) => {
  const origin = req.headers.origin;
  const allowed = getSettings().security?.allowOrigins || [];
  const originOk = origin && (allowed.includes('*') || allowed.includes(origin));
  if (originOk) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'content-type, x-jarvis-token');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);

  if (localOrigin(req)) return next();
  // hors origine locale : jeton obligatoire
  const token = currentToken();
  const given = req.headers['x-jarvis-token'] || req.query.token;
  if (given !== token) return res.status(401).json({ error: 'jeton requis (x-jarvis-token)' });
  if (!originOk) return res.status(403).json({ error: 'origine non autorisee : ' + (origin || '?') + ' — ajoute-la dans security.allowOrigins' });
  return next();
});
app.use(express.static(path.join(ROOT, 'web')));
app.use('/tts', express.static(path.join(PATHS.state, 'tts')));
app.use('/games', express.static(games.GAMES_DIR));
app.use('/media', express.static(path.join(PATHS.state, 'media')));

/* ---------------------- REST ---------------------- */

app.get('/api/health', (_req, res) => {
  const models = listModels();
  res.json({
    ok: true,
    version: '0.1.0',
    build: BUILD,
    platform: process.platform,
    models,
    ready: models.some((m) => m.enabled && m.hasKey),
    providers: Object.entries(PROVIDERS).map(([id, def]) => ({
      id, label: def.label, hasKey: !!apiKeyFor(id), key: maskKey(apiKeyFor(id)),
    })),
    tools: TOOLS.map((t) => ({ name: t.name, sensitive: !!t.sensitive })),
  });
});

app.get('/api/settings', (_req, res) => {
  const s = getSettings();
  res.json({ ...s, providers: Object.entries(PROVIDERS).map(([id, d]) => ({ id, label: d.label, hasKey: !!apiKeyFor(id), key: maskKey(apiKeyFor(id)) })) });
});

app.post('/api/settings', (req, res) => {
  try {
    res.json(saveSettings(req.body || {}));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/history', (req, res) => {
  res.json({ messages: loadHistory(req.query.session || 'main') });
});

app.delete('/api/history', (req, res) => {
  clearHistory(req.query.session || 'main');
  res.json({ cleared: true });
});

app.delete('/api/sessions/:id', (req, res) => {
  clearHistory(req.params.id);
  res.json({ deleted: req.params.id });
});

app.get('/api/sessions', (_req, res) => res.json({ sessions: listSessions() }));

app.get('/api/memory', (_req, res) => res.json({ facts: listFacts() }));

app.post('/api/memory', (req, res) => {
  const { text, tags } = req.body || {};
  if (!text) return res.status(400).json({ error: 'text requis' });
  res.json({ fact: rememberFact(text, tags) });
});

function providerState() {
  const settings = getSettings();
  return CATALOG.map((entry) => {
    const models = settings.models.filter((m) => m.provider === entry.id);
    const active = models.find((m) => m.enabled);
    const key = apiKeyFor(entry.id);
    return {
      id: entry.id,
      label: entry.label,
      hint: entry.hint,
      keyLabel: entry.keyLabel,
      tier: entry.tier,
      models: entry.models,
      hasKey: !!key,
      key: maskKey(key),
      keyFromEnv: !!(process.env[PROVIDERS[entry.id]?.apiKeyEnv] || '').trim(),
      enabled: !!active,
      currentModel: active ? active.model : (models[0]?.model || entry.models[0]),
    };
  });
}

app.get('/api/security', (_req, res) => {
  const s = getSettings().security || {};
  res.json({ token: currentToken(), allowOrigins: s.allowOrigins || [] });
});

app.post('/api/security', (req, res) => {
  const { allowOrigins, token } = req.body || {};
  saveSettings({ security: {
    ...(getSettings().security || {}),
    ...(Array.isArray(allowOrigins) ? { allowOrigins } : {}),
    ...(token ? { token: String(token) } : {}),
  } });
  res.json(getSettings().security);
});

app.get('/api/mcp', (_req, res) => res.json(mcpStatus()));

app.post('/api/mcp/reload', async (_req, res) => {
  res.json(await loadMcp({ force: true }));
});

app.post('/api/mcp/server', async (req, res) => {
  const { name, enabled, command, args, autoApprove } = req.body || {};
  if (!name) return res.status(400).json({ error: 'nom requis' });
  const cfg = mcpConfig();
  cfg.servers[name] = {
    ...(cfg.servers[name] || {}),
    ...(enabled !== undefined ? { enabled: !!enabled } : {}),
    ...(command !== undefined ? { command } : {}),
    ...(args !== undefined ? { args } : {}),
    ...(autoApprove !== undefined ? { autoApprove: !!autoApprove } : {}),
  };
  saveMcpConfig(cfg);
  res.json(await loadMcp({ force: true }));
});

app.get('/api/routing', (_req, res) => res.json(getSettings().routing || {}));
app.post('/api/routing', (req, res) => res.json(saveSettings({ routing: req.body || {} }).routing));

app.get('/api/permissions', (_req, res) => {
  const table = getSettings().permissions || {};
  res.json({
    tools: TOOLS.map((t) => ({
      name: t.name,
      description: t.description,
      sensitive: !!t.sensitive,
      mode: table[t.name] || (t.sensitive ? 'ask' : 'allow'),
    })),
  });
});

app.get('/api/providers', async (_req, res) => {
  const list = providerState();
  const ollama = await listOllamaModels();
  list.push({
    id: 'ollama',
    label: 'Ollama (local, gratuit, illimite)',
    hint: 'ollama.com puis : ollama pull llama3.2',
    keyLabel: '',
    tier: 'gratuit',
    models: ollama.models.map((m) => m.name),
    hasKey: true,
    key: '',
    keyFromEnv: true,
    enabled: true,
    currentModel: (getSettings().models.find((m) => m.provider === 'ollama') || {}).model || '',
    up: ollama.up,
    error: ollama.error,
  });
  res.json({ providers: list });
});

app.post('/api/providers/:id/key', (req, res) => {
  const id = String(req.params.id);
  if (id === 'ollama') return res.status(400).json({ error: 'Ollama ne demande aucune cle' });
  if (!PROVIDERS[id]) return res.status(404).json({ error: 'fournisseur inconnu' });
  setSecret(id, (req.body || {}).key || '');
  res.json({ ok: true, providers: providerState() });
});

app.post('/api/providers/use', (req, res) => {
  const { provider, model } = req.body || {};
  if (!provider || !model) return res.status(400).json({ error: 'provider et model requis' });
  if (!PROVIDERS[provider]) return res.status(404).json({ error: 'fournisseur inconnu' });

  const settings = getSettings();
  const models = settings.models.map((m) => ({ ...m }));

  // un seul modele actif par fournisseur, celui qu on vient de choisir
  for (const m of models) {
    if (m.provider === provider) m.enabled = false;
  }
  let target = models.find((m) => m.provider === provider && m.model === model);
  if (!target) {
    target = {
      name: provider + '-' + String(model).replace(/[^a-z0-9]+/gi, '-').toLowerCase().slice(0, 28),
      provider,
      model,
      role: 'primary',
      enabled: true,
      order: 0,
      free: provider === 'ollama' || /:free$/.test(model),
    };
    models.push(target);
  }
  target.enabled = true;
  target.role = 'primary';
  target.order = 0;

  // le modele choisi passe devant : les autres perdent la priorite
  for (const m of models) {
    if (m !== target && m.role === 'primary') m.role = 'fallback';
  }

  saveSettings({ models });
  res.json({ ok: true, model: target.name, providers: providerState() });
});

app.get('/api/free-models', async (_req, res) => {
  res.json(await listFreeModels());
});

app.get('/api/ollama', async (_req, res) => {
  res.json(await listOllamaModels());
});

app.get('/api/sync', (_req, res) => res.json(syncState()));

app.post('/api/sync', async (_req, res) => {
  const result = await syncOnce({ reason: 'api' });
  res.json(result);
});

app.get('/api/coord', (_req, res) => res.json(coordStatus()));

app.get('/api/changelog', (req, res) => res.json({ entries: readChangelog(Number(req.query.limit) || 100) }));

app.get('/api/reviews', (_req, res) => {
  ensureDir(PATHS.reviews);
  const files = fs.readdirSync(PATHS.reviews).filter((f) => f.endsWith('.md')).sort().reverse().slice(0, 30);
  res.json({ reviews: files.map((f) => ({ file: f, content: fs.readFileSync(path.join(PATHS.reviews, f), 'utf8') })) });
});

/* ---------------------- WebSocket ---------------------- */

const wss = new WebSocketServer({ server, path: '/ws' });

function broadcast(payload) {
  wss.clients.forEach((client) => {
    if (client.readyState === 1) {
      try { client.send(JSON.stringify(payload)); } catch { /* ignore */ }
    }
  });
}
// ws relaie les erreurs du serveur HTTP : sans listener, le process meurt (EADDRINUSE).
wss.on('error', (err) => {
  if (err.code !== 'EADDRINUSE') console.error('  websocket :', err.message);
});
const active = new Map();

function send(ws, payload) {
  if (ws.readyState === 1) {
    try { ws.send(JSON.stringify(payload)); } catch { /* socket ferme */ }
  }
}

wss.on('connection', (ws, req) => {
  const origin = req.headers.origin;
  if (origin) {
    const allowed = getSettings().security?.allowOrigins || [];
    const sameHost = (() => { try { return new URL(origin).host === req.headers.host; } catch { return false; } })();
    const url = new URL(req.url, 'http://localhost');
    const token = url.searchParams.get('token');
    if (!sameHost) {
      if (token !== currentToken()) return ws.close(1008, 'jeton requis');
      if (!allowed.includes('*') && !allowed.includes(origin)) return ws.close(1008, 'origine non autorisee');
    }
  }
  ws.sessionId = 'main';
  ws.agent = 'agentA';
  send(ws, { type: 'ready', models: listModels() });
  send(ws, { type: 'history', messages: loadHistory(ws.sessionId) });

  ws.on('message', async (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return send(ws, { type: 'error', message: 'JSON invalide' }); }

    if (msg.sessionId) ws.sessionId = String(msg.sessionId).replace(/[^a-zA-Z0-9_-]/g, '') || 'main';
    if (msg.agent) ws.agent = msg.agent;

    if (msg.type === 'approval') {
      const ok = resolveApproval(msg.id, msg.approved);
      return send(ws, { type: 'approval_ack', id: msg.id, applied: ok });
    }

    if (msg.type === 'cancel') {
      const ctrl = active.get(ws);
      if (ctrl) ctrl.abort(new Error('annule par utilisateur'));
      active.delete(ws);
      return send(ws, { type: 'cancelled' });
    }

    if (msg.type === 'history') return send(ws, { type: 'history', messages: loadHistory(ws.sessionId) });

    if (msg.type === 'ping') return send(ws, { type: 'pong', ts: Date.now() });

    if (msg.type !== 'chat' && msg.type !== 'pair') return;

    if (active.has(ws)) return send(ws, { type: 'error', message: 'Une requete est deja en cours. Envoie cancel.' });

    const ctrl = new AbortController();
    active.set(ws, ctrl);
    const emit = (evt) => send(ws, evt);
    const agent = msg.agent === 'agentB' ? 'agentB' : 'agentA';
    const text = String(msg.text || '').trim();

    if (!text) {
      active.delete(ws);
      return send(ws, { type: 'error', message: 'Message vide' });
    }

    try {
      emit({ type: 'status', state: 'thinking' });
      emit({ type: 'user', text });

      const approve = (tool, args) => requestApproval({ tool, args, agent, emit });

      if (msg.type === 'pair') {
        await runPair({ task: text, sessionId: ws.sessionId, emit, signal: ctrl.signal, approve });
      } else {
        await runAgent({
          agent,
          sessionId: ws.sessionId,
          userText: text,
          emit,
          signal: ctrl.signal,
          approve,
          preferredModel: msg.model,
        });
      }
    } catch (err) {
      emit({ type: 'error', message: err.name === 'AbortError' ? 'Requete annulee' : err.message });
    } finally {
      active.delete(ws);
      emit({ type: 'status', state: 'idle' });
    }
  });

  ws.on('close', () => {
    const ctrl = active.get(ws);
    if (ctrl) ctrl.abort(new Error('socket ferme'));
    active.delete(ws);
  });
});

let attempt = 0;

function listen(port) {
  server.listen(port);
}

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE' && attempt < 6) {
    attempt += 1;
    const next = basePort + attempt;
    console.warn('  port ' + (basePort + attempt - 1) + ' occupe, essai sur ' + next);
    setTimeout(() => listen(next), 120);
    return;
  }
  console.error('  demarrage impossible :', err.message);
  process.exit(1);
});

server.on('listening', () => {
  const port = server.address().port;
  const models = listModels().filter((m) => m.enabled && m.hasKey);
  console.log('');
  console.log('  JARVIS  ->  http://localhost:' + port);
  console.log('  modeles actifs : ' + (models.map((m) => m.name).join(', ') || 'AUCUN (renseigne DEEPSEEK_API_KEY dans .env)'));
  console.log('  outils : ' + TOOLS.length);
  loadMcp().then((st) => {
    const up = st.servers.filter((x) => x.connected).length;
    if (up) console.log('  mcp : ' + up + ' serveur(s) connecte(s), ' + TOOLS.length + ' outils au total');
  }).catch((err) => console.error('  mcp :', err.message));

  const sync = startAutoSync({ emit: broadcast });
  console.log('  synchro : ' + (sync.enabled ? 'toutes les ' + Math.round(sync.intervalMs / 60000) + ' min' : 'desactivee'));
  console.log('');
});

listen(basePort);

process.on('SIGINT', () => {
  stopMcp();
  wss.clients.forEach((c) => c.close());
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500);
});
