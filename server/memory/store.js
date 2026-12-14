import fs from 'node:fs';
import path from 'node:path';
import { PATHS, appendJsonl, ensureDir, getSettings, readJson, readJsonl, writeJson } from '../config.js';
import { projectContext } from './project.js';
import { stripToolJson } from '../llm/tooljson.js';

const STOPWORDS = new Set(('le la les un une des du de d et ou a au aux en dans pour par sur avec sans ce cet cette ces il elle ils elles je tu nous vous on est sont etre avoir ai as a avons avez ont mon ma mes ton ta tes son sa ses que qui quoi dont y ne pas plus moins tres trop aussi mais donc or ni car si comme quand alors leur leurs notre votre se sa sauf sous vers chez entre depuis pendant avant apres tout tous toute toutes autre autres meme encore deja ici la-bas ' +
  'the a an and or of to in on for with without this that these those is are was were be been i you he she it we they my your his her its our their not no yes do does did so but if then than as at by from').split(/\s+/));

function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 2 && !STOPWORDS.has(t));
}

/* ---------------- court terme ---------------- */

export function historyPath(sessionId) {
  const safe = String(sessionId || 'main').replace(/[^a-zA-Z0-9_-]/g, '');
  return path.join(PATHS.sessions, (safe || 'main') + '.jsonl');
}

export function loadHistory(sessionId) {
  const max = getSettings().memory.maxContextMessages;
  return readJsonl(historyPath(sessionId), 2000)
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .slice(-max)
    .map((m) => ({ role: m.role, content: m.role === 'assistant' ? stripToolJson(m.content) : m.content }))
    .filter((m) => m.content && m.content.trim());
}

export function appendMessage(sessionId, message) {
  appendJsonl(historyPath(sessionId), { ...message, ts: Date.now() });
}

export function clearHistory(sessionId) {
  ensureDir(PATHS.sessions);
  const file = historyPath(sessionId);
  if (fs.existsSync(file)) fs.rmSync(file);
}

export function listSessions() {
  ensureDir(PATHS.sessions);
  return fs.readdirSync(PATHS.sessions)
    .filter((f) => f.endsWith('.jsonl'))
    .map((f) => {
      const id = f.replace(/\.jsonl$/, '');
      const msgs = readJsonl(path.join(PATHS.sessions, f), 5000);
      const firstUser = msgs.find((m) => m.role === 'user');
      const preview = firstUser ? String(firstUser.content).replace(/\s+/g, ' ').slice(0, 60) : id;
      return { id, count: msgs.length, last: msgs.at(-1)?.ts || 0, preview };
    })
    .sort((a, b) => b.last - a.last);
}

/* ---------------- long terme ---------------- */

function loadLongTerm() {
  return readJson(PATHS.longterm, { facts: [] });
}

export function rememberFact(text, tags = []) {
  const db = loadLongTerm();
  const clean = String(text || '').trim();
  if (!clean) return null;
  const existing = db.facts.find((f) => f.text.toLowerCase() === clean.toLowerCase());
  if (existing) {
    existing.hits = (existing.hits || 0) + 1;
    existing.updatedAt = Date.now();
    writeJson(PATHS.longterm, db);
    return existing;
  }
  const fact = {
    id: 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    text: clean,
    tags: Array.isArray(tags) ? tags.slice(0, 8) : [],
    hits: 1,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  db.facts.push(fact);
  writeJson(PATHS.longterm, db);
  return fact;
}

export function searchFacts(query, k = 6) {
  const db = loadLongTerm();
  const q = normalize(query);
  if (!q.length) return db.facts.slice(-k);
  const qSet = new Set(q);
  return db.facts
    .map((f) => {
      const tokens = normalize(f.text);
      let overlap = 0;
      for (const t of tokens) if (qSet.has(t)) overlap += 1;
      const tagBoost = (f.tags || []).some((tag) => qSet.has(String(tag).toLowerCase())) ? 2 : 0;
      const score = (overlap + tagBoost) / Math.sqrt(tokens.length + 1);
      return { fact: f, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, k)
    .map((x) => x.fact);
}

export function listFacts() {
  return loadLongTerm().facts;
}

/* ---------------- system prompt ---------------- */

export function buildSystemPrompt({ query = '', extra = '' } = {}) {
  const settings = getSettings();
  const profile = readJson(PATHS.profile, {});
  const parts = [settings.personality];

  const profileLines = [];
  if (profile.name) profileLines.push('Utilisateur : ' + profile.name);
  if (profile.timezone) profileLines.push('Fuseau : ' + profile.timezone);
  if (profile.notes) profileLines.push(profile.notes);
  if (profileLines.length) parts.push('CONTEXTE PROFIL : ' + profileLines.join(' | '));

  const facts = searchFacts(query, settings.memory.longTermPerTurn);
  if (facts.length) {
    parts.push('MEMOIRE LONG TERME :\n' + facts.map((f) => '- ' + f.text).join('\n'));
  }

  const LANGS = { 'fr-FR': 'français', 'en-US': 'anglais', 'en-GB': 'anglais', 'es-ES': 'espagnol', 'de-DE': 'allemand', 'it-IT': 'italien' };
  parts.push("Langue des réponses : " + (LANGS[settings.language] || 'français') + ' (réponds toujours dans cette langue).');
  parts.push('Date et heure : ' + new Date().toLocaleString('fr-FR') + ' (' + Intl.DateTimeFormat().resolvedOptions().timeZone + ')');
  parts.push('Systeme : ' + process.platform + ' / ' + process.arch);
  parts.push(projectContext());
  if (extra) parts.push(extra);

  return parts.join('\n\n');
}
