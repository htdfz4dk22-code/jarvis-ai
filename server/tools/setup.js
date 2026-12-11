import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { ROOT, WORKSPACE, apiKeyFor, getSettings } from '../config.js';

const pexecFile = promisify(execFile);

async function run(cmd, args, timeout = 15000, env) {
  try {
    const { stdout, stderr } = await pexecFile(cmd, args, { cwd: WORKSPACE, timeout, maxBuffer: 4 * 1024 * 1024, env: env ? { ...process.env, ...env } : process.env });
    return { ok: true, out: (stdout || '').trim(), err: (stderr || '').trim() };
  } catch (error) {
    return { ok: false, out: (error.stdout || '').trim(), err: String(error.stderr || error.message).trim() };
  }
}

export function authArgs() {
  const token = (process.env.GITHUB_TOKEN || '').trim();
  if (!token) return [];
  const basic = Buffer.from('x-access-token:' + token).toString('base64');
  return ['-c', 'http.extraheader=AUTHORIZATION: basic ' + basic];
}

async function checkGitAccess() {
  const remote = await run('git', ['remote', 'get-url', 'origin']);
  if (!remote.ok || !remote.out) {
    return { ok: false, reason: 'aucun remote origin', fix: 'git remote add origin https://github.com/<user>/<repo>.git' };
  }
  const ls = await run('git', [...authArgs(), 'ls-remote', '--exit-code', 'origin', 'HEAD'], 20000);
  if (ls.ok) return { ok: true, remote: remote.out };

  const gh = await run('gh', ['auth', 'status']);
  const hint = gh.ok
    ? 'gh est authentifie : verifie que ton compte est collaborateur du depot'
    : 'ajoute GITHUB_TOKEN=<personal access token repo> dans .env, ou lance : gh auth login';
  return { ok: false, remote: remote.out, reason: ls.err.slice(0, 300), fix: hint };
}

async function checkLLM() {
  const settings = getSettings();
  const active = settings.models.filter((m) => m.enabled);
  const withKey = active.filter((m) => apiKeyFor(m.provider));
  if (!withKey.length) {
    return {
      ok: false,
      reason: 'aucune cle API pour les modeles actives (' + (active.map((m) => m.provider).join(', ') || 'aucun modele actif') + ')',
      fix: 'mets DEEPSEEK_API_KEY=sk-... dans .env puis relance npm start',
    };
  }
  const primary = withKey[0];
  const def = { deepseek: 'https://api.deepseek.com/v1', openai: 'https://api.openai.com/v1', openrouter: 'https://openrouter.ai/api/v1', groq: 'https://api.groq.com/openai/v1', moonshot: 'https://api.moonshot.ai/v1' }[primary.provider];
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    const res = await fetch(def + '/models', {
      headers: { authorization: 'Bearer ' + apiKeyFor(primary.provider) },
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (res.ok) return { ok: true, model: primary.name, provider: primary.provider };
    const body = (await res.text()).slice(0, 200);
    return { ok: false, model: primary.name, reason: 'HTTP ' + res.status + ' ' + body, fix: 'cle invalide, expiree ou sans credit' };
  } catch (err) {
    return { ok: false, model: primary.name, reason: err.message, fix: 'reseau ou cle refusee' };
  }
}

/** Etat complet des acces, utilisable par le modele comme par la CLI. */
export async function envCheck({ ping = true } = {}) {
  const gitDir = fs.existsSync(path.join(WORKSPACE, '.git'));
  const branch = gitDir ? (await run('git', ['rev-parse', '--abbrev-ref', 'HEAD'])).out : '';
  const gitAccess = gitDir ? await checkGitAccess() : { ok: false, reason: 'pas un depot git', fix: 'git init' };
  const llm = ping ? await checkLLM() : { ok: null, skipped: true };
  const envFile = fs.existsSync(path.join(ROOT, '.env'));

  return {
    user: (process.env.JARVIS_USER || process.env.USER || 'local').trim(),
    node: process.version,
    envFile,
    repo: { isRepo: gitDir, branch, root: WORKSPACE },
    gitAccess,
    llm,
    githubToken: !!process.env.GITHUB_TOKEN,
    ready: !!llm.ok && !!gitAccess.ok,
    fixes: [(llm.ok ? null : llm.fix), (gitAccess.ok ? null : gitAccess.fix)].filter(Boolean),
  };
}
