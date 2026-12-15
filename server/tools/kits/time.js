import { tool, S, N } from './helpers.js';

const fmt = (d, locale = 'fr-FR') => new Intl.DateTimeFormat(locale, {
  weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
  hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris',
}).format(d);

/** Dates, heures, fuseaux, calculs. */
export const TIME_TOOLS = [
  tool('time_now', 'Heure et date actuelles, locales et à Paris/UTC.', {}, async () => {
    const now = new Date();
    return {
      local: now.toString(),
      utc: now.toISOString(),
      paris: fmt(now),
      timestamp: Math.floor(now.getTime() / 1000),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    };
  }),
  tool('time_in_timezone', 'Heure actuelle dans un fuseau donné.', { timezone: S('Ex: Asia/Tokyo, America/New_York') }, async ({ timezone }) => {
    try {
      return { timezone, time: new Intl.DateTimeFormat('fr-FR', { dateStyle: 'full', timeStyle: 'short', timeZone: timezone }).format(new Date()) };
    } catch {
      return { error: 'fuseau inconnu' };
    }
  }, { required: ['timezone'] }),
  tool('timezone_list', 'Liste de fuseaux horaires correspondant à un pays.', { country: S('Ex: France, Japon') }, async ({ country }) => {
    const all = Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : [];
    const q = String(country).toLowerCase();
    const hits = all.filter((z) => z.toLowerCase().includes(q));
    return { timezones: hits.slice(0, 40) };
  }, { required: ['country'] }),
  tool('date_add', 'Ajoute ou retire des jours à une date.', { date: S('Date (AAAA-MM-JJ), vide = aujourd hui'), days: N('Nombre de jours (négatif pour retirer)') }, async ({ date, days }) => {
    const d = date ? new Date(String(date)) : new Date();
    d.setDate(d.getDate() + Number(days || 0));
    return { date: d.toISOString().slice(0, 10), weekday: d.toLocaleDateString('fr-FR', { weekday: 'long' }) };
  }, { required: ['days'] }),
  tool('date_diff', 'Écart en jours entre deux dates.', { from: S('Date de départ AAAA-MM-JJ'), to: S('Date d arrivée AAAA-MM-JJ') }, async ({ from, to }) => {
    const a = new Date(String(from));
    const b = new Date(String(to));
    const days = Math.round((b - a) / 86400000);
    return { days, weeks: Math.round((days / 7) * 10) / 10, years: Math.round((days / 365.25) * 100) / 100 };
  }, { required: ['from', 'to'] }),
  tool('date_days_until', 'Nombre de jours avant une date.', { date: S('Aujourd hui. AAAA-MM-JJ') }, async ({ date }) => {
    const days = Math.ceil((new Date(String(date)) - new Date()) / 86400000);
    return { date, daysUntil: days };
  }, { required: ['date'] }),
  tool('date_age', 'Âge ou durée écoulée depuis une date de naissance.', { birth: S('AAAA-MM-JJ') }, async ({ birth }) => {
    const b = new Date(String(birth));
    const now = new Date();
    let age = now.getFullYear() - b.getFullYear();
    const m = now.getMonth() - b.getMonth();
    if (m < 0 || (m === 0 && now.getDate() < b.getDate())) age -= 1;
    return { birth, age, days: Math.floor((now - b) / 86400000) };
  }, { required: ['birth'] }),
  tool('date_week_number', 'Numéro de semaine ISO d une date.', { date: S('AAAA-MM-JJ, vide = aujourd hui') }, async ({ date }) => {
    const d = date ? new Date(String(date)) : new Date();
    const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
    const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
    return { week: Math.ceil(((t - yearStart) / 86400000 + 1) / 7), year: t.getUTCFullYear() };
  }),
  tool('date_is_weekend', 'Dit si une date tombe un week-end.', { date: S('AAAA-MM-JJ, vide = aujourd hui') }, async ({ date }) => {
    const d = date ? new Date(String(date)) : new Date();
    const day = d.getDay();
    return { date: d.toISOString().slice(0, 10), weekend: day === 0 || day === 6, weekday: d.toLocaleDateString('fr-FR', { weekday: 'long' }) };
  }),
  tool('date_next_weekday', 'Prochaine date correspondant à un jour de la semaine.', { weekday: S('lundi…dimanche') }, async ({ weekday }) => {
    const days = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
    const target = days.findIndex((d) => d === String(weekday).toLowerCase());
    if (target === -1) return { error: 'jour inconnu' };
    const d = new Date();
    const diff = (target - d.getDay() + 7) % 7 || 7;
    d.setDate(d.getDate() + diff);
    return { date: d.toISOString().slice(0, 10), weekday: days[target] };
  }, { required: ['weekday'] }),
  tool('date_list_days', 'Liste les jours d un mois.', { year: N('Année'), month: N('Mois 1-12') }, async ({ year, month }) => {
    const y = Number(year) || new Date().getFullYear();
    const m = Number(month) || new Date().getMonth() + 1;
    const count = new Date(y, m, 0).getDate();
    return { year: y, month: m, firstWeekday: new Date(y, m - 1, 1).toLocaleDateString('fr-FR', { weekday: 'long' }), days: count };
  }),
  tool('date_parse', 'Analyse une date écrite en français ou en anglais.', { text: S('Ex: 20 décembre 2026') }, async ({ text }) => {
    const d = new Date(String(text));
    if (Number.isNaN(d.getTime())) return { error: 'date illisible' };
    return { iso: d.toISOString(), local: d.toString() };
  }, { required: ['text'] }),
  tool('date_format_fr', 'Formate une date en français.', { date: S('AAAA-MM-JJ') }, async ({ date }) => {
    const d = new Date(String(date));
    if (Number.isNaN(d.getTime())) return { error: 'date illisible' };
    return {
      long: d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
      short: d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' }),
    };
  }, { required: ['date'] }),
  tool('calendar_days_in_month', 'Combien de jours dans un mois donné.', { year: N('Année'), month: N('Mois 1-12') }, async ({ year, month }) => ({
    days: new Date(Number(year) || new Date().getFullYear(), Number(month) || 1, 0).getDate(),
  })),
  tool('date_timestamp_to_iso', 'Convertit un timestamp UNIX en date ISO.', { timestamp: N('Secondes JSON') }, async ({ timestamp }) => ({
    iso: new Date(Number(timestamp) * 1000).toISOString(), local: new Date(Number(timestamp) * 1000).toString(),
  }), { required: ['timestamp'] }),
  tool('date_iso_to_timestamp', 'Convertit une date en timestamp UNIX.', { date: S('ISO 8601') }, async ({ date }) => ({
    timestamp: Math.floor(new Date(String(date)).getTime() / 1000),
  }), { required: ['date'] }),
];
