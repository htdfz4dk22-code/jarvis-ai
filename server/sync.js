import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { WORKSPACE, getSettings } from './config.js';
import { authArgs } from './tools/setup.js';
import { gitSync } from './tools/collab.js';

const pexecFile = promisify(execFile);

let state = {
  at: 0,
  ok: null,
  head: '',
  ahead: 0,
  behind: 0,
  changed: false,
  error: null,
  running: false,
};

let timer = null;
let emitFn = null;
let lastError = null;

export function syncState() {
  return { ...state, intervalMs: getSettings().sync?.intervalMs || 300000 };
}

async function git(args) {
  try {
    const { stdout } = await pexecFile('git', [...authArgs(), ...args], { cwd: WORKSPACE, timeout: 60000, maxBuffer: 4 * 1024 * 1024 });
    return stdout.trim();
  } catch {
    return '';
  }
}

/**
 * Un cycle : pull --rebase --autostash, puis push si on est en avance.
 * Jamais de resolution automatique de conflit : on s arrete et on alerte.
 */
export async function syncOnce({ push = true, reason = 'manual' } = {}) {
  if (state.running) return syncState();
  state.running = true;

  const before = await git(['rev-parse', 'HEAD']);
  const dirtyBefore = (await git(['status', '--porcelain'])).length > 0;

  try {
    const res = await gitSync({ push });
    const head = await git(['rev-parse', '--short', 'HEAD']);
    const aheadRaw = await git(['rev-list', '--count', '@{u}..HEAD']);
    const behindRaw = await git(['rev-list', '--count', 'HEAD..@{u}']);
    const after = await git(['rev-parse', 'HEAD']);

    state = {
      at: Date.now(),
      ok: true,
      head,
      ahead: Number(aheadRaw) || 0,
      behind: Number(behindRaw) || 0,
      changed: !!before && before !== after,
      error: null,
      running: false,
      reason,
    };
    lastError = null;
    emitFn?.({ type: 'sync', ...syncState() });

    if (state.changed) {
      emitFn?.({
        type: 'sync_changed',
        message: 'Nouveaux commits recuperes (' + head + '). Recharge la page ; si le code serveur a change, relance npm start.',
      });
    }
    return { ...state, detail: res };
  } catch (err) {
    state = {
      ...state,
      at: Date.now(),
      ok: false,
      changed: false,
      error: err.message,
      running: false,
      reason,
      dirtyBefore,
    };
    // On n inonde pas l UI : un seul message par erreur distincte.
    if (lastError !== err.message) {
      lastError = err.message;
      emitFn?.({ type: 'sync_error', message: err.message });
    }
    return syncState();
  } finally {
    state.running = false;
  }
}

export function startAutoSync({ emit } = {}) {
  emitFn = emit || emitFn;
  const settings = getSettings();
  const cfg = settings.sync || {};
  stopAutoSync();
  if (cfg.enabled === false) return { enabled: false };

  const intervalMs = Math.max(60000, Number(cfg.intervalMs) || 300000);
  timer = setInterval(() => { syncOnce({ reason: 'auto' }); }, intervalMs);
  if (timer.unref) timer.unref();

  setTimeout(() => { syncOnce({ reason: 'startup' }); }, 4000);
  return { enabled: true, intervalMs };
}

export function stopAutoSync() {
  if (timer) clearInterval(timer);
  timer = null;
}
