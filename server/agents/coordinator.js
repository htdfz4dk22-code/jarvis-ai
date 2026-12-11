import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PATHS, appendJsonl, ensureDir, readJson, readJsonl } from '../config.js';

const LOCK_TTL_MS = 5 * 60 * 1000;

function lockPath(file) {
  const key = crypto.createHash('sha1').update(path.resolve(file)).digest('hex').slice(0, 16);
  return path.join(PATHS.locks, key + '.json');
}

function isStale(lock) {
  return !lock || Date.now() - (lock.at || 0) > LOCK_TTL_MS;
}

export function readLocks() {
  ensureDir(PATHS.locks);
  return fs.readdirSync(PATHS.locks)
    .filter((f) => f.endsWith('.json'))
    .map((f) => readJson(path.join(PATHS.locks, f), null))
    .filter(Boolean)
    .filter((l) => !isStale(l));
}

export function lockOwner(file) {
  const lock = readJson(lockPath(file), null);
  if (!lock || isStale(lock)) return null;
  return lock;
}

/** Reserve un fichier pour un agent. Retourne {ok, owner?}. */
export function lockFile(file, agent, note = '') {
  ensureDir(PATHS.locks);
  const abs = path.resolve(file);
  const current = readJson(lockPath(abs), null);
  if (current && !isStale(current) && current.agent !== agent) {
    return { ok: false, owner: current };
  }
  const lock = { file: abs, agent, note, at: Date.now() };
  fs.writeFileSync(lockPath(abs), JSON.stringify(lock, null, 2));
  logChange({ agent, action: 'lock', file: abs, summary: note });
  return { ok: true, lock };
}

export function unlockFile(file, agent) {
  const abs = path.resolve(file);
  const current = readJson(lockPath(abs), null);
  if (current && current.agent !== agent) {
    return { ok: false, owner: current };
  }
  try { fs.rmSync(lockPath(abs)); } catch { /* deja libere */ }
  logChange({ agent, action: 'unlock', file: abs });
  return { ok: true };
}

/** Empeche un agent de modifier un fichier verrouille par l autre. */
export function assertWritable(file, agent) {
  const owner = lockOwner(file);
  if (owner && owner.agent !== agent) {
    return { ok: false, reason: 'Fichier verrouille par ' + owner.agent + ' : ' + path.basename(file) };
  }
  return { ok: true };
}

export function logChange(entry) {
  const by = (process.env.JARVIS_USER || process.env.USER || 'local').trim();
  appendJsonl(PATHS.changelog, { ts: Date.now(), by, ...entry });
  return true;
}

export function readChangelog(limit = 100) {
  return readJsonl(PATHS.changelog, limit);
}

export function sendMessage({ from, to, body, topic = 'general' }) {
  const msg = {
    id: crypto.randomUUID(),
    ts: Date.now(),
    from: from || 'agentA',
    to: to || 'agentB',
    topic,
    body: String(body || ''),
    read: false,
  };
  appendJsonl(PATHS.mailbox, msg);
  return msg;
}

export function inbox(agent, { unreadOnly = false, limit = 50 } = {}) {
  return readJsonl(PATHS.mailbox, 2000)
    .filter((m) => m.to === agent || m.to === 'all')
    .filter((m) => !unreadOnly || !m.read)
    .slice(-limit);
}

export function status() {
  const cl = readJsonl(PATHS.changelog, 300);
  return {
    locks: readLocks(),
    changelog: cl.slice(-30),
    mailbox: readJsonl(PATHS.mailbox, 60).slice(-20),
    stats: {
      changes: cl.length,
      byAgent: cl.reduce((acc, e) => {
        acc[e.agent || 'unknown'] = (acc[e.agent || 'unknown'] || 0) + 1;
        return acc;
      }, {}),
    },
  };
}
