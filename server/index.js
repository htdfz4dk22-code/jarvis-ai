import express from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { WebSocketServer } from 'ws';

import { ROOT, PATHS, ensureDir, getSettings, saveSettings, apiKeyFor, maskKey, PROVIDERS } from './config.js';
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

const pexecFile = promisify(execFile);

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
app.use(express.static(path.join(ROOT, 'web')));
app.use('/tts', express.static(path.join(PATHS.state, 'tts')));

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

app.get('/api/sessions', (_req, res) => res.json({ sessions: listSessions() }));

app.get('/api/memory', (_req, res) => res.json({ facts: listFacts() }));

app.post('/api/memory', (req, res) => {
  const { text, tags } = req.body || {};
  if (!text) return res.status(400).json({ error: 'text requis' });
  res.json({ fact: rememberFact(text, tags) });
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

/* ---------------------- TTS macOS ---------------------- */

app.get('/api/voices', async (_req, res) => {
  try {
    const { stdout } = await pexecFile('say', ['-v', '?']);
    const voices = stdout.split('\n').filter(Boolean).map((line) => {
      const m = /^(.{1,40}?)\s{2,}([a-z]{2}_[A-Z]{2})\s+#\s*(.*)$/.exec(line);
      return m ? { name: m[1].trim(), locale: m[2], sample: m[3] } : null;
    }).filter(Boolean);
    res.json({ voices });
  } catch (err) {
    res.status(500).json({ error: err.message, voices: [] });
  }
});

app.post('/api/tts', async (req, res) => {
  const { text, voice, rate } = req.body || {};
  if (!text) return res.status(400).json({ error: 'text requis' });
  const id = crypto.createHash('sha1').update(String(text) + voice + rate).digest('hex').slice(0, 16);
  const aiff = path.join(PATHS.state, 'tts', id + '.aiff');
  const m4a = path.join(PATHS.state, 'tts', id + '.m4a');
  try {
    if (!fs.existsSync(m4a)) {
      const args = [];
      if (voice) args.push('-v', voice);
      if (rate) args.push('-r', String(Math.round(180 * Number(rate) || 180)));
      args.push('-o', aiff, String(text).slice(0, 4000));
      await pexecFile('say', args, { timeout: 60000 });
      await pexecFile('afconvert', ['-f', 'm4af', '-d', 'aac', aiff, m4a], { timeout: 60000 });
      try { fs.rmSync(aiff); } catch { /* ignore */ }
    }
    res.json({ url: '/tts/' + id + '.m4a' });
  } catch (err) {
    res.status(500).json({ error: 'TTS echoue : ' + err.message });
  }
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

wss.on('connection', (ws) => {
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
  const sync = startAutoSync({ emit: broadcast });
  console.log('  synchro : ' + (sync.enabled ? 'toutes les ' + Math.round(sync.intervalMs / 60000) + ' min' : 'desactivee'));
  console.log('');
});

listen(basePort);

process.on('SIGINT', () => {
  wss.clients.forEach((c) => c.close());
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500);
});
