import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { WORKSPACE, getSettings } from '../config.js';

const pexecFile = promisify(execFile);

const GAMES_DIR = path.join(WORKSPACE, 'games');
export { GAMES_DIR };

function slug(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'jeu';
}

async function sh(cmd, { timeout = 60000, cwd = WORKSPACE } = {}) {
  try {
    const { stdout, stderr } = await pexecFile('/bin/bash', ['-lc', cmd], { timeout, maxBuffer: 16 * 1024 * 1024, cwd });
    return { ok: true, output: (stdout + stderr).trim() };
  } catch (err) {
    return { ok: false, output: String((err.stdout || '') + (err.stderr || err.message)).trim(), code: err.code };
  }
}

/* ------------------------------------------------------------------ */
/*  Gabarit de jeu web : un seul fichier, canvas plein écran           */
/* ------------------------------------------------------------------ */

const GAME_TEMPLATE = ({ title, width, height }) => `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title}</title>
<style>
  * { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; background: #0d1117; overflow: hidden; }
  body { display: flex; flex-direction: column; align-items: center; justify-content: center; font-family: system-ui, sans-serif; }
  canvas { background: #111; border: 1px solid #30363d; border-radius: 8px; box-shadow: 0 0 40px rgba(0,0,0,0.6); }
  #hud { color: #8b949e; font-size: 13px; margin-top: 10px; text-align: center; }
  #hud b { color: #e6edf3; }
</style>
</head>
<body>
<canvas id="game" width="${width}" height="${height}"></canvas>
<div id="hud"></div>
<script>
/* ==== JEU GENERE PAR JARVIS ==== */
// ÉCRIS TON JEU ICI. Les variables suivantes sont déjà prêtes :
//   ctx    : contexte 2D du canvas (${width}x${height})
//   keys   : ensemble des touches enfoncées (utilise keys.has('ArrowLeft'), etc.)
//   loop(fn) : appelle fn(dt) à chaque frame ; dt = secondes depuis la dernière frame
//   hud(text) : affiche le texte en bas du canvas
// Exemple minimal :
//   let x = ${Math.floor(width / 2)}, y = ${Math.floor(height / 2)};
//   loop((dt) => { x += (keys.has('ArrowRight') - keys.has('ArrowLeft')) * 200 * dt; ctx.fillStyle='#58a6ff'; ctx.fillRect(x,y,20,20); hud('x=' + Math.round(x)); });

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const keys = new Set();
window.addEventListener('keydown', (e) => { keys.add(e.key); e.preventDefault(); });
window.addEventListener('keyup', (e) => keys.delete(e.key));

let last = performance.now();
let running = true;
function loop(fn) {
  function frame(now) {
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (fn) fn(dt);
    if (running) requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
function hud(text) {
  const el = document.getElementById('hud');
  el.innerHTML = text;
}
</script>
</body>
</html>
`;

/* ------------------------------------------------------------------ */

function ensureGamesDir() {
  if (!fs.existsSync(GAMES_DIR)) fs.mkdirSync(GAMES_DIR, { recursive: true });
  return GAMES_DIR;
}

/** Cree un nouveau jeu a partir du gabarit : squelette pret a remplir. */
export async function gameCreate({ name, width = 640, height = 480 }) {
  const id = slug(name);
  const dir = path.join(ensureGamesDir(), id);
  if (fs.existsSync(dir)) return { error: 'un jeu nommé "' + id + '" existe déjà', existing: true };
  fs.mkdirSync(dir, { recursive: true });
  const html = GAME_TEMPLATE({ title: id.replace(/-/g, ' '), width: Number(width) || 640, height: Number(height) || 480 });
  fs.writeFileSync(path.join(dir, 'index.html'), html);
  fs.writeFileSync(path.join(dir, 'README.md'), '# ' + id + '\n\nGénéré par JARVIS.\n');
  return { name: id, path: dir, url: '/games/' + id + '/', files: ['index.html', 'README.md'] };
}

/** Ecrit le code du jeu (un fichier HTML auto-suffisant). */
export async function gameWrite({ name, code }) {
  const id = slug(name);
  const dir = path.join(ensureGamesDir(), id);
  if (!fs.existsSync(dir)) return { error: 'jeu inexistant, crée-le d abord (game_create)' };
  if (!String(code || '').trim()) return { error: 'code vide' };
  const content = String(code).trim();
  if (!content.includes('<canvas')) {
    return { error: 'le code doit être une page HTML complète contenant un <canvas>' };
  }
  fs.writeFileSync(path.join(dir, 'index.html'), content);
  return { name: id, written: content.length, url: '/games/' + id + '/' };
}

/** Vérifie qu un jeu charge : le HTML est valide et contient un canvas + une boucle. */
export function listGames() {
  ensureGamesDir();
  return fs.readdirSync(GAMES_DIR, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => ({ name: e.name, url: '/games/' + e.name + '/' }));
}

export async function gameCheck({ name }) {
  const id = slug(name);
  const file = path.join(ensureGamesDir(), id, 'index.html');
  if (!fs.existsSync(file)) return { ok: false, error: 'jeu introuvable' };
  const html = fs.readFileSync(file, 'utf8');
  const problems = [];
  if (!/<canvas/i.test(html)) problems.push('pas de <canvas>');
  if (!/getContext\s*\(\s*['"]2d['"]\s*\)/.test(html)) problems.push('pas de contexte 2D');
  if (!/requestAnimationFrame|loop\s*\(/.test(html)) problems.push('pas de boucle de rendu');
  if (!/<\/html>/i.test(html)) problems.push('HTML incomplet (pas de </html>)');
  // balance des balises script
  const openScript = (html.match(/<script/g) || []).length;
  const closeScript = (html.match(/<\/script>/g) || []).length;
  if (openScript !== closeScript) problems.push('balises <script> déséquilibrées');
  return { ok: problems.length === 0, problems, name: id };
}

/** Ouvre le jeu dans le navigateur. */
export async function gamePlay({ name }) {
  const id = slug(name);
  const file = path.join(ensureGamesDir(), id, 'index.html');
  if (!fs.existsSync(file)) return { error: 'jeu introuvable' };
  await pexecFile('open', [file]);
  return { opened: file, url: '/games/' + id + '/' };
}

/** Analyse le code à la recherche d erreurs JS évidentes (sans navigateur). */
export async function gameLint({ name }) {
  const id = slug(name);
  const file = path.join(ensureGamesDir(), id, 'index.html');
  if (!fs.existsSync(file)) return { error: 'jeu introuvable' };
  const html = fs.readFileSync(file, 'utf8');
  const scripts = [];
  const re = /<script(?:[^>]*)>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) scripts.push(m[1]);

  const issues = [];
  for (let i = 0; i < scripts.length; i++) {
    const code = scripts[i];
    // parentheses/accolades déséquilibrées (heuristique)
    for (const [open, close, label] of [['(', ')', 'parenthèses'], ['{', '}', 'accolades'], ['[', ']', 'crochets']]) {
      const o = (code.match(new RegExp('\\' + open, 'g')) || []).length;
      const c = (code.match(new RegExp('\\' + close, 'g')) || []).length;
      if (o !== c) issues.push('script ' + i + ' : ' + label + ' déséquilibrées (' + o + ' vs ' + c + ')');
    }
  }
  return { ok: issues.length === 0, issues, scripts: scripts.length };
}

/* ------------------------------------------------------------------ */
/*  Boucle de création : génère, écrit, vérifie, corrige               */
/* ------------------------------------------------------------------ */

/**
 * Cree un jeu complet en un seul appel : genere le code via le modele,
 * l ecrit, le verifie, et boucle sur les erreurs jusqu a ce qu il soit jouable.
 * `generate` = fonction (name, prompt) -> Promise<string> (code HTML).
 */
export async function gameBuildLoop({ name, prompt, generate, emit = () => {}, maxAttempts = 4 }) {
  const created = await gameCreate({ name });
  if (created.error) return { ok: false, error: created.error };

  const id = created.name;
  emit?.({ stage: 'created', name: id });

  let code = null;
  let lastError = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    emit?.({ stage: 'generate', attempt });
    const instruction = attempt === 1
      ? prompt
      : 'Le code précédent a échoué la vérification. Corrige-le et renvoie UNIQUEMENT le HTML complet.\n\nErreurs : ' + JSON.stringify(lastError);

    try {
      code = await generate(id, instruction);
    } catch (err) {
      return { ok: false, error: 'génération impossible : ' + err.message, attempts: attempt };
    }

    // extraire le HTML si le modele l a enveloppé dans ```html
    const fence = /```html?\n([\s\S]*?)```/i.exec(code) || /```\n([\s\S]*?)```/i.exec(code);
    if (fence) code = fence[1];
    if (!/<!doctype|<html/i.test(code)) code = '<!doctype html>\n' + code;

    await gameWrite({ name: id, code });
    const lint = await gameLint({ name: id });
    const check = await gameCheck({ name: id });

    const problems = [...lint.issues, ...check.problems];
    if (!problems.length) {
      emit?.({ stage: 'done', name: id, attempts: attempt, url: created.url });
      return { ok: true, name: id, url: created.url, attempts: attempt, path: created.path };
    }
    lastError = problems;
    emit?.({ stage: 'retry', attempt, problems });
  }

  return { ok: false, name: id, error: 'verification toujours en echec apres ' + maxAttempts + ' essais', problems: lastError };
}
