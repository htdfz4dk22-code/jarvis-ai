import { execFile, exec } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { PATHS, WORKSPACE, ensureDir, getSettings } from '../config.js';
import { rememberFact } from '../memory/store.js';

const pexec = promisify(exec);
const pexecFile = promisify(execFile);

const MAX_OUT = 6000;

function clip(text, max = MAX_OUT) {
  const s = String(text ?? '');
  return s.length > max ? s.slice(0, max) + '\n[... tronque, ' + s.length + ' caracteres]' : s;
}

function asStr(s) {
  return '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
}

/* ---------- shell ---------- */

const DENY = [
  /\brm\s+(-[a-zA-Z]*\s+)*\/(?:\s|$)/,
  /\bsudo\b/,
  /\bmkfs\b/,
  /\bdd\s+if=/,
  /:\s*\(\s*\)\s*\{/,
  /\b(shutdown|reboot|halt)\b/,
  /\bchmod\s+-R\s+777\s+\//,
  /\bcurl\b[^|]*\|\s*(ba)?sh/,
  /\bdiskutil\s+(erase|partition)/,
  /\.ssh\/id_/,
];

export async function shellRun({ command, cwd, timeoutMs }) {
  const cmd = String(command || '').trim();
  if (!cmd) throw new Error('Commande vide');
  const hit = DENY.find((re) => re.test(cmd));
  if (hit) throw new Error('Commande bloquee par la politique de securite : ' + cmd);
  const timeout = Math.min(Number(timeoutMs) || getSettings().tools.shellTimeoutMs, 300000);
  try {
    const { stdout, stderr } = await pexec(cmd, {
      cwd: cwd ? path.resolve(String(cwd).replace(/^~/, os.homedir())) : WORKSPACE,
      timeout,
      maxBuffer: 8 * 1024 * 1024,
      shell: '/bin/bash',
    });
    return { exitCode: 0, stdout: clip(stdout), stderr: clip(stderr) };
  } catch (err) {
    return { exitCode: err.code ?? 1, stdout: clip(err.stdout || ''), stderr: clip(err.stderr || err.message) };
  }
}

/* ---------- applications ---------- */

export async function appOpen({ target }) {
  const t = String(target || '').trim();
  if (!t) throw new Error('Cible manquante');
  if (/^https?:\/\//.test(t)) {
    await pexecFile('open', [t]);
    return { opened: t };
  }
  try {
    await pexecFile('open', ['-a', t]);
    return { opened: t, mode: 'app' };
  } catch {
    await pexecFile('open', [t.replace(/^~/, os.homedir())]);
    return { opened: t, mode: 'path' };
  }
}

export async function appQuit({ name }) {
  await pexecFile('osascript', ['-e', 'tell application ' + asStr(name) + ' to quit']);
  return { quit: name };
}

export async function listApps() {
  const { stdout } = await pexecFile('bash', ['-lc', 'ls /Applications | sed "s/.app$//"']);
  return { apps: stdout.split('\n').filter(Boolean).slice(0, 200) };
}

export async function runningApps() {
  const { stdout } = await pexecFile('osascript', ['-e', 'tell application "System Events" to get name of every process whose background only is false']);
  return { running: stdout.split(',').map((s) => s.trim()).filter(Boolean) };
}

/* ---------- fichiers ---------- */

function expand(p) {
  return path.resolve(String(p || '').replace(/^~(?=\/|$)/, os.homedir()));
}

export async function fileRead({ file, maxBytes }) {
  const abs = expand(file);
  const stat = fs.statSync(abs);
  if (stat.isDirectory()) return { error: 'C est un dossier, utilise file_list' };
  const limit = Math.min(Number(maxBytes) || 20000, 200000);
  const fd = fs.openSync(abs, 'r');
  const buf = Buffer.alloc(limit);
  const read = fs.readSync(fd, buf, 0, limit, 0);
  fs.closeSync(fd);
  return { file: abs, bytes: stat.size, content: buf.subarray(0, read).toString('utf8') };
}

export async function fileList({ dir, depth }) {
  const abs = expand(dir || os.homedir());
  const d = Math.min(Number(depth) || 1, 3);
  const out = [];
  const walk = (p, level) => {
    for (const entry of fs.readdirSync(p, { withFileTypes: true })) {
      if (entry.name.startsWith('.') && entry.name !== '.env') continue;
      const full = path.join(p, entry.name);
      out.push((entry.isDirectory() ? '[d] ' : '    ') + full);
      if (entry.isDirectory() && level < d) walk(full, level + 1);
      if (out.length > 400) return;
    }
  };
  walk(abs, 1);
  return { dir: abs, entries: out };
}

export async function fileWrite({ file, content, mode }) {
  const abs = expand(file);
  ensureDir(path.dirname(abs));
  if (mode === 'append') fs.appendFileSync(abs, String(content ?? ''));
  else fs.writeFileSync(abs, String(content ?? ''));
  return { file: abs, bytes: Buffer.byteLength(String(content ?? '')), mode: mode === 'append' ? 'append' : 'overwrite' };
}

export async function fileMove({ from, to }) {
  const a = expand(from);
  const b = expand(to);
  ensureDir(path.dirname(b));
  fs.renameSync(a, b);
  return { from: a, to: b };
}

export async function fileDelete({ file }) {
  const abs = expand(file);
  const trash = path.join(os.homedir(), '.Trash', path.basename(abs) + '-' + Date.now());
  ensureDir(path.dirname(trash));
  fs.renameSync(abs, trash);
  return { deleted: abs, movedTo: trash };
}

/* ---------- web ---------- */

function stripHtml(html) {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export async function webFetch({ url, maxChars }) {
  const res = await fetch(url, {
    headers: { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/126 Safari/537.36' },
    redirect: 'follow',
  });
  const raw = await res.text();
  const text = stripHtml(raw);
  return { url, status: res.status, content: clip(text, Math.min(Number(maxChars) || 6000, 30000)) };
}

export async function webSearch({ query, limit }) {
  const n = Math.min(Number(limit) || 6, 10);
  const res = await fetch('https://html.duckduckgo.com/html/', {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/126 Safari/537.36',
    },
    body: 'q=' + encodeURIComponent(query),
  });
  const html = await res.text();
  const results = [];
  const re = /<a[^>]+class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>([\s\S]{0,600}?)(?=<a[^>]+class="[^"]*result__a|$)/g;
  let m;
  while ((m = re.exec(html)) && results.length < n) {
    let href = m[1];
    const uddg = /uddg=([^&]+)/.exec(href);
    if (uddg) href = decodeURIComponent(uddg[1]);
    const snippet = /class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/.exec(m[3]);
    results.push({
      title: stripHtml(m[2]),
      url: href,
      snippet: snippet ? stripHtml(snippet[1]) : '',
    });
  }
  return { query, results };
}

/* ---------- systeme ---------- */

export async function notify({ title, message, sound }) {
  const script = 'display notification ' + asStr(message || '') + ' with title ' + asStr(title || 'JARVIS') +
    (sound ? ' sound name ' + asStr(sound) : '');
  await pexecFile('osascript', ['-e', script]);
  return { notified: true };
}

export async function clipboardRead() {
  const { stdout } = await pexecFile('pbpaste', []);
  return { clipboard: clip(stdout, 8000) };
}

export async function clipboardWrite({ text }) {
  const child = await new Promise((resolve, reject) => {
    const p = execFile('pbcopy', (err) => (err ? reject(err) : resolve(true)));
    p.stdin.end(String(text ?? ''));
  });
  return { copied: child === true, chars: String(text ?? '').length };
}

export async function volumeSet({ level }) {
  const v = Math.max(0, Math.min(100, Number(level) || 0));
  await pexecFile('osascript', ['-e', 'set volume output volume ' + v]);
  return { volume: v };
}

export async function mediaControl({ action }) {
  const map = { play: 16, pause: 16, next: 17, previous: 18 };
  const key = map[action] || 16;
  await pexecFile('osascript', ['-e', 'tell application "System Events" to key code ' + key]);
  return { action };
}

export async function screenshot({ file }) {
  const out = expand(file || path.join(PATHS.state, 'screenshot-' + Date.now() + '.png'));
  ensureDir(path.dirname(out));
  await pexecFile('screencapture', ['-x', out]);
  return { file: out };
}

export async function memorySave({ text, tags }) {
  const fact = rememberFact(text, tags);
  return { saved: fact };
}
