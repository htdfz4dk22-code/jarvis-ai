import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { WORKSPACE } from '../config.js';
import { authArgs } from './setup.js';

const pexecFile = promisify(execFile);
const TASKS = path.join(WORKSPACE, 'TASKS.md');

export function whoami() {
  return (process.env.JARVIS_USER || process.env.USER || 'local').trim();
}

async function git(args, timeout = 60000) {
  try {
    const { stdout, stderr } = await pexecFile('git', [...authArgs(), ...args], { cwd: WORKSPACE, timeout, maxBuffer: 8 * 1024 * 1024 });
    return { ok: true, stdout: stdout.trim(), stderr: stderr.trim() };
  } catch (err) {
    return { ok: false, error: String(err.stderr || err.message).trim().slice(0, 2000) };
  }
}

/* ------------------------- git ------------------------- */

export async function gitStatus() {
  const branch = await git(['rev-parse', '--abbrev-ref', 'HEAD']);
  const st = await git(['status', '--porcelain=v1', '--branch']);
  const log = await git(['log', '--oneline', '-8']);
  const ahead = await git(['rev-list', '--count', '@{u}..HEAD']).catch(() => null);
  return {
    repo: WORKSPACE,
    branch: branch.ok ? branch.stdout : 'hors depot',
    status: st.ok ? st.stdout : st.error,
    recent: log.ok ? log.stdout.split('\n') : [],
    aheadOfRemote: ahead && ahead.ok ? Number(ahead.stdout) : null,
    user: whoami(),
  };
}

export async function gitDiff({ file, staged } = {}) {
  const args = ['diff', '--stat', '--no-color'];
  if (staged) args.push('--cached');
  const stat = await git(args);
  const args2 = ['diff', '--no-color', '-U3'];
  if (staged) args2.push('--cached');
  if (file) args2.push('--', String(file));
  const diff = await git(args2);
  return {
    stat: stat.ok ? stat.stdout : stat.error,
    diff: diff.ok ? diff.stdout.slice(0, 20000) : diff.error,
  };
}

export async function gitCommit({ message, addAll = true }) {
  const msg = String(message || '').trim();
  if (!msg) throw new Error('message de commit requis');
  if (addAll) await git(['add', '-A']);
  const res = await git(['commit', '-m', msg]);
  if (!res.ok && !/nothing to commit/i.test(res.error)) throw new Error(res.error);
  const head = await git(['log', '--oneline', '-1']);
  return { committed: res.ok, head: head.ok ? head.stdout : '', message: msg, by: whoami() };
}

export async function gitSync({ push = true } = {}) {
  const pull = await git(['pull', '--rebase', '--autostash'], 120000);
  if (!pull.ok) {
    await git(['rebase', '--abort']);
    throw new Error('pull/rebase impossible, conflit a resoudre a la main : ' + pull.error);
  }
  const out = { pull: pull.stdout || 'a jour' };
  if (push) {
    const p = await git(['push'], 120000);
    out.push = p.ok ? (p.stdout || 'envoye') : p.error;
    out.pushed = p.ok;
  }
  return out;
}

/* ------------------------- taches ------------------------- */

const TASK_RE = /^- \[( |x|X)\]\s*(?:\(([^)]+)\)\s*)?(.+)$/;

function readTasks() {
  if (!fs.existsSync(TASKS)) return [];
  return fs.readFileSync(TASKS, 'utf8').split('\n').map((line, i) => {
    const m = TASK_RE.exec(line.trim());
    if (!m) return null;
    return {
      line: i + 1,
      done: m[1].toLowerCase() === 'x',
      who: m[2] || '',
      text: m[3].trim(),
    };
  }).filter(Boolean);
}

export async function taskList({ all = false } = {}) {
  const tasks = readTasks();
  const open = tasks.filter((t) => !t.done);
  return {
    file: TASKS,
    counts: { open: open.length, done: tasks.length - open.length },
    tasks: all ? tasks : open,
  };
}

export async function taskAdd({ text, who, priority }) {
  const clean = String(text || '').trim();
  if (!clean) throw new Error('texte de tache requis');
  const owner = (who || whoami()).trim();
  const prefix = priority === 'haute' ? '!! ' : '';
  const line = '- [ ] (' + owner + ') ' + prefix + clean;
  if (!fs.existsSync(TASKS)) fs.writeFileSync(TASKS, '# Taches partagees\n\n');
  const content = fs.readFileSync(TASKS, 'utf8');
  fs.writeFileSync(TASKS, content.replace(/\n*$/, '\n') + line + '\n');
  return { added: line, by: owner };
}

export async function taskDone({ match }) {
  const needle = String(match || '').toLowerCase().trim();
  if (!needle) throw new Error('mot-cle de la tache requis');
  const lines = fs.readFileSync(TASKS, 'utf8').split('\n');
  const hits = [];
  for (let i = 0; i < lines.length; i++) {
    const m = TASK_RE.exec(lines[i].trim());
    if (!m || m[1].toLowerCase() === 'x') continue;
    if (m[3].toLowerCase().includes(needle)) {
      lines[i] = lines[i].replace('- [ ]', '- [x]');
      hits.push(m[3].trim());
    }
  }
  if (!hits.length) return { closed: [], note: 'aucune tache ouverte ne correspond' };
  fs.writeFileSync(TASKS, lines.join('\n'));
  return { closed: hits, by: whoami() };
}
