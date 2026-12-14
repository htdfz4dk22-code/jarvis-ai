import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { WORKSPACE, getSettings } from '../config.js';

const pexecFile = promisify(execFile);

function resolveInWorkspace(p) {
  const raw = String(p || '.').replace(/^~(?=\/|$)/, process.env.HOME || '');
  return path.resolve(WORKSPACE, raw);
}

function rel(abs) {
  return path.relative(WORKSPACE, abs) || '.';
}

/* --------------------------- recherche --------------------------- */

async function rgAvailable() {
  try {
    await pexecFile('rg', ['--version'], { timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

const SKIP = new Set(['node_modules', '.git', '.jarvis', 'dist', 'build']);

function walkFiles(dir, acc = [], limit = 4000) {
  if (acc.length >= limit) return acc;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return acc; }
  for (const e of entries) {
    if (SKIP.has(e.name) || e.name.startsWith('.')) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walkFiles(full, acc, limit);
    else acc.push(full);
  }
  return acc;
}

/** Cherche une chaine ou une regex dans le depot. */
export async function codeSearch({ pattern, path: sub = '.', glob, maxResults = 60 }) {
  const re = String(pattern || '');
  if (!re) throw new Error('pattern requis');
  const root = resolveInWorkspace(sub);
  const limit = Math.min(Number(maxResults) || 60, 200);

  if (await rgAvailable()) {
    const args = ['--line-number', '--no-heading', '--color', 'never', '--smart-case', '-e', re];
    if (glob) args.push('-g', glob);
    args.push(root);
    try {
      const { stdout } = await pexecFile('rg', args, { cwd: WORKSPACE, timeout: 20000, maxBuffer: 8 * 1024 * 1024 });
      const hits = stdout.split('\n').filter(Boolean).slice(0, limit).map((line) => {
        const m = /^(.*?):(\d+):(.*)$/.exec(line);
        return m ? { file: rel(path.resolve(m[1])), line: Number(m[2]), text: m[3].trim().slice(0, 200) } : { text: line.slice(0, 200) };
      });
      return { pattern: re, count: hits.length, hits };
    } catch (err) {
      if (err.code === 1) return { pattern: re, count: 0, hits: [] };
      throw new Error('recherche impossible : ' + String(err.stderr || err.message).slice(0, 200));
    }
  }

  // repli sans ripgrep
  let rx;
  try { rx = new RegExp(re, 'i'); } catch { rx = new RegExp(re.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); }
  const hits = [];
  for (const file of walkFiles(root)) {
    let content;
    try { content = fs.readFileSync(file, 'utf8'); } catch { continue; }
    const lines = content.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (rx.test(lines[i])) {
        hits.push({ file: rel(file), line: i + 1, text: lines[i].trim().slice(0, 200) });
        if (hits.length >= limit) return { pattern: re, count: hits.length, hits };
      }
    }
  }
  return { pattern: re, count: hits.length, hits };
}

/* --------------------------- structure --------------------------- */

const OUTLINE_RULES = [
  { kind: 'function', re: /^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z0-9_$]+)/ },
  { kind: 'class', re: /^(?:export\s+)?class\s+([A-Za-z0-9_$]+)/ },
  { kind: 'const', re: /^(?:export\s+)?const\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s*)?(?:\(|function)/ },
  { kind: 'variable', re: /^(?:export\s+)?(?:let|const)\s+([A-Z_][A-Z0-9_]*)\s*=/ },
  { kind: 'route', re: /^app\.(get|post|put|delete)\('([^']+)'/ },
  { kind: 'lua-function', re: /^(?:local\s+)?function\s+([A-Za-z0-9_.:]+)/ },
];

/** Donne la carte d un fichier : fonctions, classes, routes, avec numeros de ligne. */
export async function codeOutline({ path: target }) {
  const file = resolveInWorkspace(target);
  const content = fs.readFileSync(file, 'utf8');
  const lines = content.split('\n');
  const items = [];
  for (let i = 0; i < lines.length; i++) {
    for (const rule of OUTLINE_RULES) {
      const m = rule.re.exec(lines[i]);
      if (m) {
        items.push({ line: i + 1, kind: rule.kind, name: rule.kind === 'route' ? m[1].toUpperCase() + ' ' + m[2] : m[1] });
        break;
      }
    }
  }
  return { file: rel(file), lines: lines.length, bytes: content.length, symbols: items.slice(0, 200) };
}

/* --------------------------- patch --------------------------- */

/**
 * Applique une liste de remplacements exacts dans un fichier.
 * Rien n est ecrit si l un des blocs est introuvable ou ambigu.
 */
export async function filePatch({ file, edits }) {
  const abs = resolveInWorkspace(file);
  const list = Array.isArray(edits) ? edits : [];
  if (!list.length) throw new Error('edits requis : [{ oldText, newText }]');
  const before = fs.readFileSync(abs, 'utf8');
  let content = before;
  const applied = [];

  for (let i = 0; i < list.length; i++) {
    const oldText = String(list[i].oldText ?? '');
    const newText = String(list[i].newText ?? '');
    if (!oldText) throw new Error('edit ' + (i + 1) + ' : oldText vide');
    const count = content.split(oldText).length - 1;
    if (count === 0) throw new Error('edit ' + (i + 1) + ' : bloc introuvable dans ' + rel(abs));
    if (count > 1) throw new Error('edit ' + (i + 1) + ' : bloc ambigu (' + count + ' occurrences), ajoute du contexte');
    content = content.replace(oldText, newText);
    applied.push({ edit: i + 1, removed: oldText.split('\n').length, added: newText.split('\n').length });
  }

  fs.writeFileSync(abs, content);
  return {
    file: rel(abs),
    bytesBefore: before.length,
    bytesAfter: content.length,
    linesBefore: before.split('\n').length,
    linesAfter: content.split('\n').length,
    edits: applied,
  };
}

/* --------------------------- test et retour arriere --------------------------- */

/** Lance la verification du depot (smoke par defaut) et renvoie la sortie. */
export async function codeTest({ command, timeoutMs } = {}) {
  const cmd = String(command || '').trim() || (getSettings().code?.testCommand || 'npm run smoke --silent');
  const timeout = Math.min(Number(timeoutMs) || 180000, 300000);
  try {
    const { stdout, stderr } = await pexecFile('/bin/bash', ['-lc', cmd], { cwd: WORKSPACE, timeout, maxBuffer: 8 * 1024 * 1024 });
    return { ok: true, command: cmd, exitCode: 0, output: (stdout + stderr).slice(-3000) };
  } catch (err) {
    return {
      ok: false,
      command: cmd,
      exitCode: err.code ?? 1,
      output: String((err.stdout || '') + (err.stderr || err.message)).slice(-3000),
    };
  }
}

/** Cree une branche de travail et commite l etat courant : point de retour avant modification. */
export async function codeCheckpoint({ message } = {}) {
  const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 12);
  const branch = 'jarvis/' + stamp;
  const git = async (args) => {
    try {
      const { stdout } = await pexecFile('git', args, { cwd: WORKSPACE, timeout: 60000 });
      return stdout.trim();
    } catch (err) {
      return '';
    }
  };

  const dirty = (await git(['status', '--porcelain'])).length > 0;
  if (dirty) {
    await git(['checkout', '-b', branch]);
    await git(['add', '-A']);
    await git(['commit', '-m', message || ('checkpoint ' + stamp)]);
    return { branch, committed: true, head: await git(['rev-parse', '--short', 'HEAD']) };
  }
  const current = await git(['rev-parse', '--abbrev-ref', 'HEAD']);
  return { branch: current || 'inconnue', committed: false, head: await git(['rev-parse', '--short', 'HEAD']) };
}

/** Annule les modifications non commitees (retour au dernier commit). */
export async function codeRollback() {
  const git = async (args) => {
    try {
      const { stdout } = await pexecFile('git', args, { cwd: WORKSPACE, timeout: 60000 });
      return stdout.trim();
    } catch (err) {
      return 'echec : ' + String(err.stderr || err.message).slice(0, 200);
    }
  };
  const before = await git(['status', '--porcelain']);
  await git(['checkout', '--', '.']);
  const after = await git(['status', '--porcelain']);
  return { restored: before !== after, head: await git(['rev-parse', '--short', 'HEAD']), clean: after.length === 0 };
}
