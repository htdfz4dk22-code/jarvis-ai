import fs from 'node:fs';
import path from 'node:path';
import { tool, sh, S, N } from './helpers.js';
import { WORKSPACE } from '../../config.js';

const resolve = (p) => path.resolve(WORKSPACE, String(p || '.').replace(/^~(?=\/|$)/, process.env.HOME || ''));

/** Développement : git, npm, fichiers, métriques de code. */
export const DEV_TOOLS = [
  tool('git_log', 'Derniers commits du dépôt.', { count: N('Nombre (défaut 10)') }, async ({ count }) => {
    const r = await sh('git log --oneline -' + Math.min(Number(count) || 10, 50), { cwd: WORKSPACE });
    return { commits: r.output.split('\n') };
  }),
  tool('git_branches', 'Branches locales et distantes.', {}, async () => {
    const r = await sh('git branch -a --format="%(refname:short) %(committerdate:relative)"', { cwd: WORKSPACE });
    return { branches: r.output.split('\n') };
  }),
  tool('git_show_file', 'Contenu d un fichier dans un commit donné.', { file: S('Chemin'), rev: S('Révision, défaut HEAD') }, async ({ file, rev }) => {
    const r = await sh('git show ' + JSON.stringify((rev || 'HEAD') + ':' + String(file)), { cwd: WORKSPACE });
    return { content: r.output.slice(0, 20000), ok: r.ok };
  }),
  tool('git_blame', 'Qui a écrit chaque ligne d un fichier.', { file: S('Chemin') }, async ({ file }) => {
    const r = await sh('git blame -L 1,80 ' + JSON.stringify(String(file)), { cwd: WORKSPACE, timeout: 20000 });
    return { blame: r.output.slice(0, 8000) };
  }),
  tool('git_stash_list', 'Liste les modifications mises de côté.', {}, async () => ({ stashes: (await sh('git stash list', { cwd: WORKSPACE })).output })),
  tool('git_stash_push', 'Met de côté les modifications en cours.', { message: S('Message') }, async ({ message }) => {
    const r = await sh('git stash push -u -m ' + JSON.stringify(String(message || 'jarvis')) , { cwd: WORKSPACE });
    return { stashed: r.ok, output: r.output };
  }),
  tool('git_stash_pop', 'Récupère les modifications mises de côté.', {}, async () => {
    const r = await sh('git stash pop', { cwd: WORKSPACE });
    return { restored: r.ok, output: r.output };
  }),
  tool('npm_outdated', 'Paquets npm dépassés.', {}, async () => {
    const r = await sh('npm outdated --json 2>/dev/null || true', { cwd: WORKSPACE, timeout: 60000 });
    try {
      const data = JSON.parse(r.output || '{}');
      return { outdated: Object.entries(data).map(([name, info]) => ({ name, current: info.current, latest: info.latest })) };
    } catch {
      return { outdated: [] };
    }
  }),
  tool('npm_run_script', 'Lance un script npm du projet.', { script: S('Nom du script') }, async ({ script }) => {
    const name = String(script).replace(/[^\w:-]/g, '');
    const r = await sh('npm run ' + name + ' --silent', { cwd: WORKSPACE, timeout: 180000 });
    return { script: name, ok: r.ok, output: r.output.slice(-3000) };
  }, { sensitive: true, required: ['script'] }),
  tool('file_exists', 'Dit si un fichier ou dossier existe.', { path: S('Chemin') }, async ({ path: p }) => ({ exists: fs.existsSync(resolve(p)), path: p }), { required: ['path'] }),
  tool('file_stat', 'Taille, dates et type d un fichier.', { path: S('Chemin') }, async ({ path: p }) => {
    try {
      const st = fs.statSync(resolve(p));
      return { path: p, size: st.size, directory: st.isDirectory(), modified: st.mtime.toISOString(), created: st.birthtime.toISOString() };
    } catch (err) {
      return { error: err.message };
    }
  }, { required: ['path'] }),
  tool('file_tree', 'Arborescence d un dossier jusqu à une profondeur donnée.', { dir: S('Dossier, défaut racine'), depth: N('Profondeur (défaut 2)') }, async ({ dir, depth }) => {
    const r = await sh('find ' + JSON.stringify(String(dir || '.')) + ' -maxdepth ' + Math.min(Number(depth) || 2, 4) + ' -not -path "*/node_modules/*" -not -path "*/.git/*" | head -120', { cwd: WORKSPACE });
    return { tree: r.output };
  }),
  tool('file_line_count', 'Nombre de lignes par fichier d un dossier.', { dir: S('Dossier, défaut racine') }, async ({ dir }) => {
    const r = await sh('find ' + JSON.stringify(String(dir || '.')) + ' -type f \\( -name "*.js" -o -name "*.ts" -o -name "*.lua" -o -name "*.py" -o -name "*.swift" \\) -not -path "*/node_modules/*" -exec wc -l {} + | sort -rn | head -25', { cwd: WORKSPACE });
    return { files: r.output };
  }),
  tool('code_todo_list', 'Liste les TODO et FIXME du dépôt.', {}, async () => {
    const r = await sh('grep -rn --exclude-dir=node_modules --exclude-dir=.git -E "TODO|FIXME|HACK" . | head -40', { cwd: WORKSPACE });
    return { todos: r.output || 'aucun' };
  }),
  tool('code_complexity_scan', 'Fichiers les plus longs du dépôt (suspects de complexité).', {}, async () => {
    const r = await sh('find . -type f \\( -name "*.js" -o -name "*.ts" \\) -not -path "*/node_modules/*" -exec wc -l {} + | sort -rn | sed -n "2,12p"', { cwd: WORKSPACE });
    return { longest: r.output };
  }),
  tool('workspace_files', 'Liste les fichiers du dossier de travail.', { dir: S('Sous-dossier'), limit: N('Limite') }, async ({ dir, limit }) => {
    const target = resolve(dir || '.');
    const files = fs.readdirSync(target).slice(0, Math.min(Number(limit) || 60, 200));
    return { dir: target, files };
  }),
];
