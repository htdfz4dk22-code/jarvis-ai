import { getSettings } from '../config.js';
import * as S from './system.js';
import { lockFile, unlockFile, assertWritable, logChange, readChangelog, sendMessage, inbox, readLocks } from '../agents/coordinator.js';
import { listFacts } from '../memory/store.js';
import * as collab from './collab.js';
import { projectDigest } from '../memory/project.js';
import { envCheck } from './setup.js';
import * as code from './code.js';
import { SYSTEM_TOOLS } from './kits/systems.js';
import { MACOS_TOOLS } from './kits/macos.js';
import { TEXT_TOOLS } from './kits/text.js';
import { NET_TOOLS } from './kits/net.js';
import { TIME_TOOLS } from './kits/time.js';
import { DEV_TOOLS } from './kits/dev.js';
import { BLENDER_TOOLS, UNITY_TOOLS, UNREAL_TOOLS } from './kits/gamedev.js';
import { LANGUAGE_TOOLS } from './kits/languages.js';
import { GAME_TOOLS } from './kits/gamebuild.js';
import * as games from './games.js';
import { imageGenerate, videoGenerate, listImages } from './media.js';
import { syncOnce, syncState } from '../sync.js';
import { listOllamaModels } from '../llm/ollama.js';
import { listFreeModels } from '../llm/openrouter.js';

const str = (description, extra = {}) => ({ type: 'string', description, ...extra });
const num = (description) => ({ type: 'number', description });

/**
 * Chaque outil : name, description, parameters (JSON Schema), sensitive, handler(args, ctx).
 */
export const TOOLS = [
  {
    name: 'shell_run',
    description: 'Execute une commande bash sur macOS et retourne stdout/stderr. Toujours soumis a confirmation.',
    sensitive: true,
    parameters: {
      type: 'object',
      properties: {
        command: str('Commande bash complete'),
        cwd: str('Dossier de travail (defaut : home)'),
        timeoutMs: num('Timeout en ms'),
      },
      required: ['command'],
    },
    handler: S.shellRun,
  },
  {
    name: 'app_open',
    description: 'Ouvre une application macOS, un fichier ou une URL.',
    sensitive: true,
    parameters: { type: 'object', properties: { target: str('Nom de l app, chemin ou URL') }, required: ['target'] },
    handler: S.appOpen,
  },
  {
    name: 'app_quit',
    description: 'Ferme une application macOS par son nom.',
    sensitive: true,
    parameters: { type: 'object', properties: { name: str('Nom exact de l app') }, required: ['name'] },
    handler: S.appQuit,
  },
  {
    name: 'app_list',
    description: 'Liste les applications installees dans /Applications.',
    sensitive: false,
    parameters: { type: 'object', properties: {} },
    handler: S.listApps,
  },
  {
    name: 'app_running',
    description: 'Liste les applications actuellement ouvertes.',
    sensitive: false,
    parameters: { type: 'object', properties: {} },
    handler: S.runningApps,
  },
  {
    name: 'file_read',
    description: 'Lit un fichier texte.',
    sensitive: false,
    parameters: { type: 'object', properties: { file: str('Chemin du fichier'), maxBytes: num('Limite d octets') }, required: ['file'] },
    handler: S.fileRead,
  },
  {
    name: 'file_list',
    description: 'Liste le contenu d un dossier.',
    sensitive: false,
    parameters: { type: 'object', properties: { dir: str('Dossier'), depth: num('Profondeur max') }, required: ['dir'] },
    handler: S.fileList,
  },
  {
    name: 'file_write',
    description: 'Ecrit ou remplace un fichier texte. Necessite un verrou de coordination si un autre agent travaille dessus.',
    sensitive: true,
    parameters: {
      type: 'object',
      properties: { file: str('Chemin'), content: str('Contenu complet'), mode: str('overwrite ou append') },
      required: ['file', 'content'],
    },
    handler: async (args, ctx) => {
      const check = assertWritable(args.file, ctx.agent);
      if (!check.ok) throw new Error(check.reason);
      const res = await S.fileWrite(args);
      logChange({ agent: ctx.agent, action: 'write', file: res.file, summary: res.bytes + ' octets' });
      return res;
    },
  },
  {
    name: 'file_move',
    description: 'Deplace ou renomme un fichier.',
    sensitive: true,
    parameters: { type: 'object', properties: { from: str('Source'), to: str('Destination') }, required: ['from', 'to'] },
    handler: async (args, ctx) => {
      const check = assertWritable(args.from, ctx.agent);
      if (!check.ok) throw new Error(check.reason);
      const res = await S.fileMove(args);
      logChange({ agent: ctx.agent, action: 'move', file: res.to, summary: res.from + ' -> ' + res.to });
      return res;
    },
  },
  {
    name: 'file_delete',
    description: 'Met un fichier a la corbeille macOS.',
    sensitive: true,
    parameters: { type: 'object', properties: { file: str('Chemin') }, required: ['file'] },
    handler: async (args, ctx) => {
      const res = await S.fileDelete(args);
      logChange({ agent: ctx.agent, action: 'delete', file: res.deleted });
      return res;
    },
  },
  {
    name: 'web_search',
    description: 'Recherche sur le web (Brave si clé, sinon DuckDuckGo Instant Answer + Wikipédia) et retourne titres, URLs et extraits.',
    sensitive: false,
    parameters: { type: 'object', properties: { query: str('Requete'), limit: num('Nombre de resultats') }, required: ['query'] },
    handler: S.webSearch,
  },
  {
    name: 'web_fetch',
    description: 'Telecharge une page web et en extrait le texte.',
    sensitive: false,
    parameters: { type: 'object', properties: { url: str('URL'), maxChars: num('Limite') }, required: ['url'] },
    handler: S.webFetch,
  },
  {
    name: 'notify',
    description: 'Affiche une notification macOS.',
    sensitive: false,
    parameters: { type: 'object', properties: { title: str('Titre'), message: str('Message'), sound: str('Son optionnel') }, required: ['message'] },
    handler: S.notify,
  },
  {
    name: 'clipboard_read',
    description: 'Lit le presse-papiers.',
    sensitive: false,
    parameters: { type: 'object', properties: {} },
    handler: S.clipboardRead,
  },
  {
    name: 'clipboard_write',
    description: 'Ecrit dans le presse-papiers.',
    sensitive: false,
    parameters: { type: 'object', properties: { text: str('Texte') }, required: ['text'] },
    handler: S.clipboardWrite,
  },
  {
    name: 'volume_set',
    description: 'Regle le volume systeme (0-100).',
    sensitive: false,
    parameters: { type: 'object', properties: { level: num('Volume') }, required: ['level'] },
    handler: S.volumeSet,
  },
  {
    name: 'media_control',
    description: 'Controle la lecture multimedia : play, pause, next, previous.',
    sensitive: false,
    parameters: { type: 'object', properties: { action: str('play|pause|next|previous') }, required: ['action'] },
    handler: S.mediaControl,
  },
  {
    name: 'screenshot',
    description: 'Capture l ecran dans un fichier PNG.',
    sensitive: false,
    parameters: { type: 'object', properties: { file: str('Chemin de sortie') } },
    handler: S.screenshot,
  },
  {
    name: 'memory_save',
    description: 'Enregistre un fait durable sur l utilisateur ou le projet en memoire long terme.',
    sensitive: false,
    parameters: { type: 'object', properties: { text: str('Le fait, en une phrase'), tags: { type: 'array', items: { type: 'string' } } }, required: ['text'] },
    handler: S.memorySave,
  },
  {
    name: 'coord_status',
    description: 'Etat de la coordination : verrous actifs, derniers changements, messages.',
    sensitive: false,
    parameters: { type: 'object', properties: {} },
    handler: async () => ({ locks: readLocks(), changelog: readChangelog(20) }),
  },
  {
    name: 'coord_lock',
    description: 'Verrouille un fichier avant modification. A appeler avant tout file_write sur un fichier partage.',
    sensitive: false,
    parameters: { type: 'object', properties: { file: str('Chemin'), note: str('Raison') }, required: ['file'] },
    handler: async (args, ctx) => lockFile(args.file, ctx.agent, args.note || ''),
  },
  {
    name: 'coord_unlock',
    description: 'Libere un verrou de fichier.',
    sensitive: false,
    parameters: { type: 'object', properties: { file: str('Chemin') }, required: ['file'] },
    handler: async (args, ctx) => unlockFile(args.file, ctx.agent),
  },
  {
    name: 'coord_log',
    description: 'Journalise une decision ou modification dans le changelog partage.',
    sensitive: false,
    parameters: { type: 'object', properties: { action: str('Type d action'), file: str('Fichier concerne'), summary: str('Resume') }, required: ['action', 'summary'] },
    handler: async (args, ctx) => {
      logChange({ agent: ctx.agent, action: args.action, file: args.file, summary: args.summary });
      return { logged: true };
    },
  },
  {
    name: 'coord_send',
    description: 'Envoie un message a l autre agent (agentA ou agentB).',
    sensitive: false,
    parameters: { type: 'object', properties: { to: str('agentA ou agentB'), body: str('Message'), topic: str('Sujet') }, required: ['to', 'body'] },
    handler: async (args, ctx) => sendMessage({ from: ctx.agent, to: args.to, body: args.body, topic: args.topic }),
  },
  {
    name: 'coord_inbox',
    description: 'Lit les messages recus des autres agents.',
    sensitive: false,
    parameters: { type: 'object', properties: { unreadOnly: { type: 'boolean', description: 'Non lus seulement' } } },
    handler: async (args, ctx) => ({ messages: inbox(ctx.agent, { unreadOnly: !!args.unreadOnly }) }),
  },
  {
    name: 'memory_recall',
    description: 'Liste tous les faits memorises a long terme.',
    sensitive: false,
    parameters: { type: 'object', properties: {} },
    handler: async () => ({ facts: listFacts() }),
  },
  {
    name: 'self_restart',
    description: 'Redemarre le serveur JARVIS pour appliquer les modifications de son propre code.',
    sensitive: true,
    parameters: { type: 'object', properties: {} },
    handler: async () => {
      const { spawn } = await import('node:child_process');
      const { ROOT } = await import('../config.js');
      spawn('/bin/sh', ['-c', 'sleep 1.2; exec node server/index.js'], { cwd: ROOT, detached: true, stdio: 'ignore' }).unref();
      setTimeout(() => process.exit(0), 300);
      return { restarted: true, note: 'Le serveur redemarre dans une seconde. Recharge la page.' };
    },
  },
  {
    name: 'code_search',
    description: 'Cherche une chaine ou une expression reguliere dans tout le depot et renvoie fichier, ligne et extrait.',
    sensitive: false,
    parameters: {
      type: 'object',
      properties: { pattern: str('Texte ou regex'), path: str('Sous-dossier (defaut : racine)'), glob: str('Filtre de fichiers, ex *.js'), maxResults: num('Limite') },
      required: ['pattern'],
    },
    handler: code.codeSearch,
  },
  {
    name: 'code_outline',
    description: 'Carte d un fichier : fonctions, classes, routes et leurs numeros de ligne.',
    sensitive: false,
    parameters: { type: 'object', properties: { path: str('Fichier') }, required: ['path'] },
    handler: code.codeOutline,
  },
  {
    name: 'file_patch',
    description: 'Modifie un fichier par remplacements exacts : edits=[{oldText,newText}]. Rien n est ecrit si un bloc est introuvable ou ambigu. A preferer a file_write.',
    sensitive: true,
    parameters: {
      type: 'object',
      properties: {
        file: str('Chemin du fichier'),
        edits: { type: 'array', description: 'Remplacements exacts', items: { type: 'object', properties: { oldText: { type: 'string' }, newText: { type: 'string' } }, required: ['oldText', 'newText'] } },
      },
      required: ['file', 'edits'],
    },
    handler: code.filePatch,
  },
  {
    name: 'code_test',
    description: 'Lance la verification du depot (npm run smoke par defaut) et renvoie la sortie. A appeler apres chaque modification.',
    sensitive: false,
    parameters: { type: 'object', properties: { command: str('Commande personnalisee'), timeoutMs: num('Delai') } },
    handler: code.codeTest,
  },
  {
    name: 'code_checkpoint',
    description: 'Cree une branche jarvis/... et commite l etat courant : point de retour avant de modifier le code.',
    sensitive: false,
    parameters: { type: 'object', properties: { message: str('Message de commit') } },
    handler: code.codeCheckpoint,
  },
  {
    name: 'code_rollback',
    description: 'Annule toutes les modifications non commitees et revient au dernier commit.',
    sensitive: true,
    parameters: { type: 'object', properties: {} },
    handler: code.codeRollback,
  },
  {
    name: 'game_create',
    description: 'Cree un nouveau jeu web : un dossier avec un squelette HTML/canvas pret a remplir.',
    sensitive: false,
    parameters: { type: 'object', properties: { name: str('Nom du jeu'), width: num('Largeur du canvas'), height: num('Hauteur du canvas') }, required: ['name'] },
    handler: games.gameCreate,
  },
  {
    name: 'game_write',
    description: 'Ecrit le code du jeu (une page HTML complete avec un <canvas>).',
    sensitive: true,
    parameters: { type: 'object', properties: { name: str('Nom du jeu'), code: str('HTML complet') }, required: ['name', 'code'] },
    handler: games.gameWrite,
  },
  {
    name: 'game_check',
    description: 'Verifie qu un jeu charge : canvas, contexte 2D, boucle de rendu, HTML complet.',
    sensitive: false,
    parameters: { type: 'object', properties: { name: str('Nom du jeu') }, required: ['name'] },
    handler: games.gameCheck,
  },
  {
    name: 'game_lint',
    description: 'Analyse le code du jeu : parentheses, accolades et crochets desequilibres.',
    sensitive: false,
    parameters: { type: 'object', properties: { name: str('Nom du jeu') }, required: ['name'] },
    handler: games.gameLint,
  },
  {
    name: 'game_play',
    description: 'Ouvre le jeu dans le navigateur.',
    sensitive: false,
    parameters: { type: 'object', properties: { name: str('Nom du jeu') }, required: ['name'] },
    handler: games.gamePlay,
  },
  {
    name: 'game_list',
    description: 'Liste les jeux crees.',
    sensitive: false,
    parameters: { type: 'object', properties: {} },
    handler: async () => ({ games: games.listGames() }),
  },
  {
    name: 'image_generate',
    description: 'Genere une image a partir d une description en francais et la sauvegarde dans .jarvis/media/.',
    sensitive: true,
    parameters: {
      type: 'object',
      properties: {
        prompt: str('Description de l image'),
        model: str('Modele image (defaut gemini-3.1-flash-image)'),
        aspectRatio: str('1:1, 16:9, 9:16, 4:3 ou 3:4'),
        output: str('Chemin de sortie (optionnel)'),
      },
      required: ['prompt'],
    },
    handler: imageGenerate,
  },
  {
    name: 'video_generate',
    description: 'Genere une video : anime une image generee (effet Ken Burns) via ffmpeg. Pour une vraie generation video, il faut une cle Veo ou Replicate.',
    sensitive: true,
    parameters: {
      type: 'object',
      properties: { prompt: str('Description de la scene'), seconds: num('Duree (defaut 4, max 10)'), output: str('Chemin de sortie') },
      required: ['prompt'],
    },
    handler: videoGenerate,
  },
  {
    name: 'image_list',
    description: 'Liste les images et videos generees par JARVIS.',
    sensitive: false,
    parameters: { type: 'object', properties: {} },
    handler: async () => ({ media: listImages() }),
  },
  {
    name: 'project_digest',
    description: 'Etat complet du depot : branche, fichiers modifies, commits, arborescence, taches ouvertes. A appeler avant toute modification du code.',
    sensitive: false,
    parameters: { type: 'object', properties: { fresh: { type: 'boolean', description: 'Ignorer le cache de 30 s' } } },
    handler: async (args) => projectDigest(!!args.fresh),
  },
  {
    name: 'env_check',
    description: 'Diagnostique les acces : cle API du modele (ping reel), authentification GitHub, remote, branche, JARVIS_USER.',
    sensitive: false,
    parameters: { type: 'object', properties: { ping: { type: 'boolean', description: 'Tester la cle API (defaut true)' } } },
    handler: (args) => envCheck({ ping: args.ping !== false }),
  },
  {
    name: 'task_list',
    description: 'Liste les taches partagees du projet (TASKS.md), ouvertes par defaut.',
    sensitive: false,
    parameters: { type: 'object', properties: { all: { type: 'boolean', description: 'Inclure les taches terminees' } } },
    handler: collab.taskList,
  },
  {
    name: 'task_add',
    description: 'Ajoute une tache au tableau partage TASKS.md, attribuee a un developpeur.',
    sensitive: false,
    parameters: {
      type: 'object',
      properties: { text: str('Description de la tache'), who: str('Developpeur (defaut : toi)'), priority: str('haute ou normale') },
      required: ['text'],
    },
    handler: collab.taskAdd,
  },
  {
    name: 'task_done',
    description: 'Marque comme terminee la tache ouverte dont la description contient le mot-cle donne.',
    sensitive: false,
    parameters: { type: 'object', properties: { match: str('Mot-cle de la tache') }, required: ['match'] },
    handler: collab.taskDone,
  },
  {
    name: 'git_status',
    description: 'Etat du depot : branche, fichiers modifies, derniers commits, avance sur le remote.',
    sensitive: false,
    parameters: { type: 'object', properties: {} },
    handler: collab.gitStatus,
  },
  {
    name: 'git_diff',
    description: 'Diff des modifications en cours (stat + patch).',
    sensitive: false,
    parameters: { type: 'object', properties: { file: str('Fichier precis'), staged: { type: 'boolean', description: 'Index seulement' } } },
    handler: collab.gitDiff,
  },
  {
    name: 'git_commit',
    description: 'Commit toutes les modifications avec un message. Toujours soumis a confirmation.',
    sensitive: true,
    parameters: {
      type: 'object',
      properties: { message: str('Message de commit'), addAll: { type: 'boolean', description: 'git add -A avant le commit' } },
      required: ['message'],
    },
    handler: async (args, ctx) => {
      const res = await collab.gitCommit(args);
      logChange({ agent: ctx.agent, action: 'commit', summary: res.head || res.message });
      return res;
    },
  },
  {
    name: 'free_models',
    description: 'Liste les modeles cloud reellement gratuits (prix 0) capables d appels d outils, tries par contexte.',
    sensitive: false,
    parameters: { type: 'object', properties: {} },
    handler: async () => listFreeModels(),
  },
  {
    name: 'ollama_models',
    description: 'Liste les modeles installes sur l instance Ollama locale (127.0.0.1:11434).',
    sensitive: false,
    parameters: { type: 'object', properties: {} },
    handler: async () => listOllamaModels(),
  },
  {
    name: 'sync_now',
    description: 'Synchronise immediatement avec GitHub (pull --rebase puis push). Sans conflit, sans risque. A utiliser avant de commencer a travailler.',
    sensitive: false,
    parameters: { type: 'object', properties: { push: { type: 'boolean', description: 'Pousser apres le pull (defaut true)' } } },
    handler: async (args) => syncOnce({ push: args.push !== false, reason: 'tool' }),
  },
  {
    name: 'sync_state',
    description: 'Etat de la synchronisation : dernier passage, commits d avance ou de retard, derniere erreur.',
    sensitive: false,
    parameters: { type: 'object', properties: {} },
    handler: async () => syncState(),
  },
  {
    name: 'git_sync',
    description: 'Recupere les commits du remote (pull --rebase) puis pousse les siens. Toujours soumis a confirmation.',
    sensitive: true,
    parameters: { type: 'object', properties: { push: { type: 'boolean', description: 'Pousser apres le pull' } } },
    handler: async (args, ctx) => {
      const res = await collab.gitSync(args);
      logChange({ agent: ctx.agent, action: 'sync', summary: 'pull' + (args.push === false ? '' : '+push') });
      return res;
    },
  },
];


// --- recherche d outils : le modele peut decouvrir ce qui n a pas ete preselectionne ---
TOOLS.push({
  name: 'find_tools',
  description: 'Cherche parmi tous les outils disponibles ceux qui correspondent a une besoin decrit en francais.',
  sensitive: false,
  parameters: { type: 'object', properties: { need: str('Ce que tu veux faire') }, required: ['need'] },
  handler: async ({ need }) => {
    const stem = (w) => w.slice(0, 5);
    const words = new Set(tokens(need).map(stem));
    const hits = TOOL_INDEX.map((e) => {
      let score = 0;
      for (const w of e.words) if (words.has(w)) score += 1;
      return { name: e.name, description: e.tool.description, score };
    }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 12);
    return { matches: hits.map(({ name, description }) => ({ name, description })) };
  },
});

// --- kits d outils supplementaires, ajoutes aux outils coeur ---
{
  const seen = new Set(TOOLS.map((t) => t.name));
  for (const kit of [SYSTEM_TOOLS, MACOS_TOOLS, TEXT_TOOLS, NET_TOOLS, TIME_TOOLS, DEV_TOOLS, BLENDER_TOOLS, UNITY_TOOLS, UNREAL_TOOLS, LANGUAGE_TOOLS, GAME_TOOLS]) {
    for (const t of kit) {
      if (!seen.has(t.name)) { TOOLS.push(t); seen.add(t.name); }
    }
  }
}

const STOPWORDS = new Set('le la les un une des du de et ou a au aux en dans pour par sur avec sans ce cet cette ces il elle ils elles je tu nous vous on est sont avoir mon ma mes ton ta tes son sa ses que qui quoi dont ne pas plus moins tres aussi mais donc car si comme quand alors leur leurs notre votre se sauf sous vers chez entre depuis pendant avant apres tout tous toute toutes autre autres meme encore deja ici the a an and or of to in on for with without this that is are was be i you he she it we they my your not no do does did so but if then than as at by from'.split(/\s+/));

function tokens(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9_]+/)
    .filter((t) => t.length > 2 && !STOPWORDS.has(t));
}

const CORE_TOOLS = ['notify', 'memory_save', 'project_digest', 'task_list', 'git_status'];

// racine grossiere a 5 lettres : "convertir" et "convertit" se rejoignent
const stem = (w) => w.slice(0, 5);

const TOOL_INDEX = TOOLS.map((t) => ({
  tool: t,
  words: new Set(tokens(t.name + ' ' + t.description + ' ' + Object.keys(t.parameters?.properties || {}).join(' ')).map(stem)),
  name: t.name,
}));

export function toolSchemas(list) {
  return (list || TOOLS).map((t) => ({
    type: 'function',
    function: { name: t.name, description: t.description, parameters: t.parameters },
  }));
}

/** Outils toujours envoyes : peu couteux, utiles dans presque tous les cas. */
const FILLERS = ['file_read', 'shell_run', 'web_search', 'sync_now'];

/**
 * Envoie au modele uniquement les outils plausibles : moins de jetons,
 * donc premiere reponse plus rapide, sans perdre les outils essentiels.
 * Retourne aussi le detail du score pour le diagnostic.
 */
export function selectToolsDetailed(query, budget = 20) {
  const q = new Set(tokens(query).map(stem));
  const scored = TOOL_INDEX
    .map((entry) => {
      let score = 0;
      for (const w of entry.words) if (q.has(w)) score += 1;
      if (q.has(entry.name)) score += 5;
      return { name: entry.name, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

  const picked = new Set(CORE_TOOLS);
  const reasons = new Map([...CORE_TOOLS].map((n) => [n, 'essentiel']));

  for (const hit of scored) {
    if (picked.size >= budget) break;
    if (picked.has(hit.name)) continue;
    picked.add(hit.name);
    reasons.set(hit.name, 'score ' + hit.score);
  }
  for (const name of FILLERS) {
    if (picked.size >= budget) break;
    if (picked.has(name)) continue;
    picked.add(name);
    reasons.set(name, 'secours');
  }

  const list = TOOLS.filter((t) => picked.has(t.name));
  return { tools: list, reasons, scored: scored.slice(0, 8) };
}

export function selectTools(query, budget = 20) {
  return selectToolsDetailed(query, budget).tools;
}

const BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

/** Ajoute des outils a chaud (utilise par les serveurs MCP). */
export function registerTools(list) {
  let added = 0;
  for (const t of list || []) {
    if (!t || !t.name || BY_NAME.has(t.name)) continue;
    TOOLS.push(t);
    BY_NAME.set(t.name, t);
    TOOL_INDEX.push({
      tool: t,
      words: new Set(tokens(t.name + ' ' + (t.description || '')).map(stem)),
      name: t.name,
    });
    added += 1;
  }
  return added;
}


/**
 * Execute un outil. ctx = { agent, approve(tool, args) -> Promise<boolean> }
 * Retourne { ok, output } ou { ok:false, denied:true }.
 */
export async function executeTool(name, rawArgs, ctx = {}) {
  const tool = BY_NAME.get(name);
  if (!tool) return { ok: false, error: 'Outil inconnu : ' + name };

  let args = rawArgs;
  if (typeof args === 'string') {
    try { args = JSON.parse(args || '{}'); } catch { return { ok: false, error: 'Arguments JSON invalides' }; }
  }
  args = args || {};

  const missing = (tool.parameters.required || []).filter((k) => args[k] === undefined || args[k] === null || args[k] === '');
  if (missing.length) return { ok: false, error: 'Arguments manquants : ' + missing.join(', ') };

  const settings = getSettings();
  const table = settings.permissions || {};
  let mode = table[tool.name];
  if (!mode) mode = tool.sensitive ? 'ask' : 'allow';
  if (settings.tools.autoApproveSensitive) mode = 'allow';

  if (mode === 'deny') {
    return { ok: false, denied: true, error: 'Action interdite par les permissions de JARVIS' };
  }

  const needsApproval = mode === 'ask';
  if (needsApproval && typeof ctx.approve === 'function') {
    const approved = await ctx.approve(tool, args);
    if (!approved) {
      logChange({ agent: ctx.agent || 'agentA', action: 'denied', summary: name });
      return { ok: false, denied: true, error: 'Action refusee par l utilisateur' };
    }
  }

  try {
    const output = await tool.handler(args, { agent: ctx.agent || 'agentA', ...ctx });
    return { ok: true, output };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
}
