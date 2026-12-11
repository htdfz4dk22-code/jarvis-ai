import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { WORKSPACE, readJson } from '../config.js';

const TASK_RE = /^- \[( |x|X)\]\s*(?:\(([^)]+)\)\s*)?(.+)$/;
const SKIP_DIRS = new Set(['node_modules', '.git', '.jarvis', 'dist', 'build', '.cache']);
const TREE_MAX = 60;

let cache = { at: 0, data: null };

function git(args) {
  try {
    return execFileSync('git', args, { cwd: WORKSPACE, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

function walk(dir, depth, acc, base = WORKSPACE) {
  if (depth > 2 || acc.length >= TREE_MAX) return acc;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return acc;
  }
  for (const entry of entries) {
    if (acc.length >= TREE_MAX) break;
    if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    const rel = path.relative(base, full);
    if (entry.isDirectory()) {
      acc.push(rel + '/');
      walk(full, depth + 1, acc, base);
    } else {
      acc.push(rel);
    }
  }
  return acc;
}

function openTasks() {
  const file = path.join(WORKSPACE, 'TASKS.md');
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').map((line) => {
    const m = TASK_RE.exec(line.trim());
    if (!m || m[1].toLowerCase() === 'x') return null;
    return { who: m[2] || '', text: m[3].trim() };
  }).filter(Boolean);
}

/** Etat du depot, mis en cache 30 s (les tools peuvent forcer un rafraichissement). */
export function projectDigest(fresh = false) {
  if (!fresh && cache.data && Date.now() - cache.at < 30000) return cache.data;

  const pkg = readJson(path.join(WORKSPACE, 'package.json'), {});
  const porcelain = git(['status', '--porcelain']);
  const changed = porcelain ? porcelain.split('\n').filter(Boolean) : [];
  const tasks = openTasks();

  const data = {
    name: pkg.name || path.basename(WORKSPACE),
    root: WORKSPACE,
    version: pkg.version || '?',
    branch: git(['rev-parse', '--abbrev-ref', 'HEAD']) || 'hors depot',
    remote: git(['remote', 'get-url', 'origin']) || 'aucun',
    head: git(['log', '--oneline', '-1']) || 'aucun commit',
    dirty: changed.slice(0, 20),
    dirtyCount: changed.length,
    tree: walk(WORKSPACE, 0, []),
    tasks: tasks.slice(0, 12),
    taskCount: tasks.length,
    scripts: pkg.scripts || {},
  };

  cache = { at: Date.now(), data };
  return data;
}

/** Bloc compact injecte dans le prompt systeme a chaque tour. */
export function projectContext() {
  const d = projectDigest();
  const lines = [
    'DEPOT COURANT : ' + d.name + ' v' + d.version + ' a ' + d.root,
    'Branche : ' + d.branch + ' | dernier commit : ' + d.head,
  ];
  if (d.remote && d.remote !== 'aucun') lines.push('Remote : ' + d.remote);
  lines.push(d.dirtyCount
    ? 'Fichiers modifies non commites (' + d.dirtyCount + ') : ' + d.dirty.slice(0, 8).join(', ')
    : 'Arbre de travail propre');
  if (d.taskCount) {
    lines.push('Taches ouvertes (' + d.taskCount + ') : ' + d.tasks.slice(0, 6).map((t) => '(' + t.who + ') ' + t.text).join(' ; '));
  } else {
    lines.push('Aucune tache ouverte dans TASKS.md');
  }
  lines.push('Scripts : ' + Object.keys(d.scripts).join(', '));
  lines.push('Arborescence : ' + d.tree.slice(0, 40).join(' '));
  return lines.join('\n');
}
