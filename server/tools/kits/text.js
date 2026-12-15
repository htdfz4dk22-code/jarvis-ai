import crypto from 'node:crypto';
import { tool, S, N } from './helpers.js';

const b64 = (enc) => (s) => Buffer.from(String(s), 'utf8').toString(enc);
const deb64 = (enc) => (s) => Buffer.from(String(s), enc).toString('utf8');

/** Traitement de texte, conversions, encodage, données. */
export const TEXT_TOOLS = [
  tool('text_base64_encode', 'Encode un texte en base64.', { text: S('Texte') }, async ({ text }) => ({ result: b64('base64')(text) }), { required: ['text'] }),
  tool('text_base64_decode', 'Décode du base64.', { text: S('Base64') }, async ({ text }) => ({ result: deb64('base64')(text) }), { required: ['text'] }),
  tool('text_hex_encode', 'Encode en hexadécimal.', { text: S('Texte') }, async ({ text }) => ({ result: b64('hex')(text) }), { required: ['text'] }),
  tool('text_hex_decode', 'Décode de l hexadécimal.', { text: S('Hex') }, async ({ text }) => ({ result: deb64('hex')(text) }), { required: ['text'] }),
  tool('text_url_encode', 'Encode pour une URL.', { text: S('Texte') }, async ({ text }) => ({ result: encodeURIComponent(String(text)) }), { required: ['text'] }),
  tool('text_url_decode', 'Décode une URL.', { text: S('Texte encodé') }, async ({ text }) => ({ result: decodeURIComponent(String(text)) }), { required: ['text'] }),
  tool('text_hash', 'Empreinte d un texte : md5, sha1, sha256 ou sha512.', { text: S('Texte'), algo: S('md5|sha1|sha256|sha512') }, async ({ text, algo }) => {
    const a = ['md5', 'sha1', 'sha256', 'sha512'].includes(String(algo).toLowerCase()) ? String(algo).toLowerCase() : 'sha256';
    return { algo: a, hash: crypto.createHash(a).update(String(text)).digest('hex') };
  }, { required: ['text'] }),
  tool('uuid_generate', 'Génère un identifiant unique UUID v4.', { count: N('Nombre (défaut 1)') }, async ({ count }) => {
    const n = Math.min(Number(count) || 1, 20);
    return { uuids: Array.from({ length: n }, () => crypto.randomUUID()) };
  }),
  tool('password_generate', 'Génère un mot de passe aléatoire fort.', { length: N('Longueur (défaut 20)'), symbols: S('oui ou non') }, async ({ length, symbols }) => {
    const len = Math.min(Math.max(Number(length) || 20, 8), 128);
    const pool = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789' + (String(symbols).toLowerCase() === 'non' ? '' : '!@#$%^&*()-_=+[]{}');
    let out = '';
    for (let i = 0; i < len; i++) out += pool[crypto.randomInt(pool.length)];
    return { password: out, length: len };
  }),
  tool('number_random', 'Nombre aléatoire entre deux bornes.', { min: N('Minimum'), max: N('Maximum') }, async ({ min, max }) => {
    const a = Math.ceil(Number(min) || 0);
    const b = Math.floor(Number(max) || 100);
    return { value: a + crypto.randomInt(Math.max(1, b - a + 1)) };
  }, { required: ['min', 'max'] }),
  tool('text_slugify', 'Transforme un texte en identifiant URL.', { text: S('Texte') }, async ({ text }) => ({
    result: String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
  }), { required: ['text'] }),
  tool('text_case', 'Change la casse : upper, lower, title, snake, camel, kebab.', { text: S('Texte'), mode: S('upper|lower|title|snake|camel|kebab') }, async ({ text, mode }) => {
    const s = String(text);
    const map = {
      upper: () => s.toUpperCase(),
      lower: () => s.toLowerCase(),
      title: () => s.replace(/\w\S*/g, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase()),
      snake: () => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[\s-]+/g, '_').toLowerCase(),
      kebab: () => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/[\s_]+/g, '-').toLowerCase(),
      camel: () => s.toLowerCase().replace(/[^a-z0-9]+(.)/g, (_, c) => c.toUpperCase()),
    };
    const fn = map[String(mode).toLowerCase()] || map.lower;
    return { result: fn() };
  }, { required: ['text', 'mode'] }),
  tool('text_count', 'Compte mots, caractères, lignes et phrases.', { text: S('Texte') }, async ({ text }) => {
    const s = String(text);
    return {
      characters: s.length,
      words: s.trim() ? s.trim().split(/\s+/).length : 0,
      lines: s.split('\n').length,
      sentences: (s.match(/[.!?]+/g) || []).length,
    };
  }, { required: ['text'] }),
  tool('text_reverse', 'Inverse un texte.', { text: S('Texte') }, async ({ text }) => ({ result: [...String(text)].reverse().join('') }), { required: ['text'] }),
  tool('text_sort_lines', 'Trie les lignes d un texte.', { text: S('Lignes'), reverse: S('oui pour inverser'), numeric: S('oui pour tri numérique') }, async ({ text, reverse, numeric }) => {
    let lines = String(text).split('\n');
    if (String(numeric).toLowerCase() === 'oui') lines = lines.sort((a, b) => Number(a) - Number(b));
    else lines = lines.sort((a, b) => a.localeCompare(b));
    if (String(reverse).toLowerCase() === 'oui') lines.reverse();
    return { result: lines.join('\n') };
  }, { required: ['text'] }),
  tool('text_dedupe_lines', 'Supprime les lignes en double.', { text: S('Lignes') }, async ({ text }) => {
    const seen = new Set();
    const out = String(text).split('\n').filter((l) => (seen.has(l.trim()) ? false : (seen.add(l.trim()), true)));
    return { result: out.join('\n'), kept: out.length };
  }, { required: ['text'] }),
  tool('text_trim', 'Nettoie espaces, lignes vides et tabulations.', { text: S('Texte') }, async ({ text }) => ({
    result: String(text).split('\n').map((l) => l.replace(/[ \t]+$/g, '').replace(/^[ \t]+/g, '')).filter((l) => l.trim()).join('\n'),
  }), { required: ['text'] }),
  tool('regex_test', 'Teste une expression régulière sur un texte.', { pattern: S('Regex'), text: S('Texte') }, async ({ pattern, text }) => {
    const re = new RegExp(String(pattern), 'g');
    const matches = [...String(text).matchAll(re)].slice(0, 50).map((m) => m[0]);
    return { found: matches.length > 0, matches };
  }, { required: ['pattern', 'text'] }),
  tool('regex_replace', 'Remplace par expression régulière.', { pattern: S('Regex'), replacement: S('Remplacement'), text: S('Texte') }, async ({ pattern, replacement, text }) => ({
    result: String(text).replace(new RegExp(String(pattern), 'g'), String(replacement)),
  }), { required: ['pattern', 'replacement', 'text'] }),
  tool('json_validate', 'Valide un JSON et dit où est l erreur.', { text: S('JSON') }, async ({ text }) => {
    try {
      const value = JSON.parse(String(text));
      return { valid: true, type: Array.isArray(value) ? 'array' : typeof value, entries: Array.isArray(value) ? value.length : Object.keys(value).length };
    } catch (err) {
      return { valid: false, error: err.message };
    }
  }, { required: ['text'] }),
  tool('json_format', 'Indente ou compacte un JSON.', { text: S('JSON'), compact: S('oui pour compacter') }, async ({ text, compact }) => {
    const value = JSON.parse(String(text));
    return { result: String(compact).toLowerCase() === 'oui' ? JSON.stringify(value) : JSON.stringify(value, null, 2) };
  }, { required: ['text'] }),
  tool('csv_to_json', 'Convertit un CSV en JSON.', { text: S('CSV'), separator: S('Séparateur (défaut ,)') }, async ({ text, separator }) => {
    const sep = separator || ',';
    const rows = String(text).split('\n').map((l) => l.split(sep));
    const head = rows.shift() || [];
    return { rows: rows.filter((r) => r.length === head.length).map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), r[i]]))) };
  }, { required: ['text'] }),
  tool('markdown_table', 'Construit un tableau markdown depuis des lignes CSV.', { text: S('CSV') }, async ({ text }) => {
    const rows = String(text).split('\n').map((l) => l.split(',').map((c) => c.trim()));
    if (!rows.length) return { table: '' };
    const head = '| ' + rows[0].join(' | ') + ' |';
    const sep = '|' + rows[0].map(() => '---').join('|') + '|';
    return { table: [head, sep, ...rows.slice(1).map((r) => '| ' + r.join(' | ') + ' |')].join('\n') };
  }, { required: ['text'] }),
  tool('text_diff', 'Compare deux textes ligne à ligne.', { a: S('Premier texte'), b: S('Second texte') }, async ({ a, b }) => {
    const la = String(a).split('\n');
    const lb = String(b).split('\n');
    const out = [];
    for (let i = 0; i < Math.max(la.length, lb.length); i++) {
      if (la[i] !== lb[i]) {
        if (la[i] !== undefined) out.push('- ' + la[i]);
        if (lb[i] !== undefined) out.push('+ ' + lb[i]);
      }
    }
    return { different: out.length > 0, diff: out.slice(0, 200).join('\n') };
  }, { required: ['a', 'b'] }),
  tool('lorem_ipsum', 'Génère du faux texte latin.', { paragraphs: N('Nombre de paragraphes') }, async ({ paragraphs }) => {
    const base = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.';
    const n = Math.min(Number(paragraphs) || 1, 10);
    return { text: Array.from({ length: n }, () => base).join('\n\n') };
  }),
  tool('text_summary_stats', 'Statistiques de lecture : temps estimé, mots par phrase.', { text: S('Texte') }, async ({ text }) => {
    const s = String(text);
    const words = s.trim().split(/\s+/).filter(Boolean).length;
    const sentences = (s.match(/[.!?]+/g) || []).length || 1;
    return { words, sentences, readingSeconds: Math.round((words / 200) * 60), wordsPerSentence: Math.round(words / sentences) };
  }, { required: ['text'] }),
  tool('text_extract_emails', 'Extrait les adresses email d un texte.', { text: S('Texte') }, async ({ text }) => ({
    emails: [...new Set(String(text).match(/[\w.+-]+@[\w-]+\.[\w.]+/g) || [])],
  }), { required: ['text'] }),
  tool('text_extract_urls', 'Extrait les liens d un texte.', { text: S('Texte') }, async ({ text }) => ({
    urls: [...new Set(String(text).match(/https?:\/\/[^\s"'<>]+/g) || [])],
  }), { required: ['text'] }),
  tool('text_extract_numbers', 'Extrait tous les nombres d un texte.', { text: S('Texte') }, async ({ text }) => ({
    numbers: (String(text).match(/-?\d+(?:[.,]\d+)?/g) || []).map((v) => Number(v.replace(',', '.'))),
  }), { required: ['text'] }),
  tool('text_word_frequency', 'Mots les plus fréquents avec leur nombre d occurrences.', { text: S('Texte'), top: N('Nombre de mots') }, async ({ text, top }) => {
    const counts = new Map();
    for (const w of String(text).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[a-z0-9']{3,}/g) || []) {
      counts.set(w, (counts.get(w) || 0) + 1);
    }
    const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, Math.min(Number(top) || 10, 50));
    return { words: sorted.map(([word, count]) => ({ word, count })) };
  }, { required: ['text'] }),
  tool('text_translate_map', 'Remplace plusieurs expressions d un coup : liste "avant=après" par ligne.', { text: S('Texte'), pairs: S('Lignes avant=après') }, async ({ text, pairs }) => {
    let out = String(text);
    const applied = [];
    for (const line of String(pairs).split('\n')) {
      const [from, ...rest] = line.split('=');
      if (!from || !rest.length) continue;
      const to = rest.join('=');
      if (out.includes(from)) { out = out.split(from).join(to); applied.push(from); }
    }
    return { result: out, replaced: applied };
  }, { required: ['text', 'pairs'] }),
  tool('cron_explain', 'Explique une expression cron en français.', { expression: S('Ex: 0 9 * * 1') }, async ({ expression }) => {
    const parts = String(expression).trim().split(/\s+/);
    if (parts.length !== 5) return { error: 'une expression cron a 5 champs' };
    const [minute, hour, dom, month, dow] = parts;
    const days = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
    const dayText = dow === '*' ? 'chaque jour' : (dow.split(',').map((d) => days[Number(d) % 7] || d).join(', '));
    return { summary: 'à ' + (hour === '*' ? 'chaque heure' : hour + ' h') + ' minute ' + minute + ', ' + dayText + (dom !== '*' ? ' le ' + dom + ' du mois' : '') };
  }, { required: ['expression'] }),
];
