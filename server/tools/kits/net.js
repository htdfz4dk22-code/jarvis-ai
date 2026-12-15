import { tool, sh, S, N } from './helpers.js';

async function getJson(url, timeoutMs = 12000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { 'user-agent': 'JARVIS/1.0' } });
    if (!res.ok) return { ok: false, status: res.status };
    return { ok: true, data: await res.json() };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally {
    clearTimeout(timer);
  }
}

function stripHtml(html) {
  return String(html).replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Web et API publiques. */
export const NET_TOOLS = [
  tool('http_get', 'Requête HTTP GET : statut, type, extrait du corps.', { url: S('URL') }, async ({ url }) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
      const res = await fetch(String(url), { signal: ctrl.signal, headers: { 'user-agent': 'JARVIS/1.0' } });
      const type = res.headers.get('content-type') || '';
      const body = await res.text();
      clearTimeout(timer);
      return { status: res.status, type, body: (type.includes('html') ? stripHtml(body) : body).slice(0, 4000) };
    } catch (err) {
      clearTimeout(timer);
      return { error: err.message };
    }
  }, { required: ['url'] }),
  tool('http_post', 'Requête HTTP POST avec un corps JSON.', { url: S('URL'), body: S('JSON à envoyer'), headers: S('En-têtes JSON optionnels') }, async ({ url, body, headers }) => {
    try {
      const res = await fetch(String(url), {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(headers ? JSON.parse(headers) : {}) },
        body: String(body || '{}'),
      });
      return { status: res.status, body: (await res.text()).slice(0, 3000) };
    } catch (err) {
      return { error: err.message };
    }
  }, { required: ['url'] }),
  tool('weather', 'Météo actuelle et prévisions pour une ville.', { city: S('Ville') }, async ({ city }) => {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 12000);
      const res = await fetch('https://wttr.in/' + encodeURIComponent(String(city)) + '?format=j1', { signal: ctrl.signal });
      const d = await res.json();
      clearTimeout(timer);
      const c = d.current_condition[0];
      return {
        city,
        temperature: c.temp_C + ' °C',
        feels: c.FeelsLikeC + ' °C',
        humidity: c.humidity + '%',
        condition: c.weatherDesc[0].value,
        wind: c.windspeedKmph + ' km/h',
        tomorrow: d.weather[1] ? d.weather[1].maxtempC + '/' + d.weather[1].mintempC + ' °C' : null,
      };
    } catch (err) {
      return { error: 'météo indisponible : ' + err.message };
    }
  }, { required: ['city'] }),
  tool('wikipedia_summary', 'Résumé d un article Wikipédia.', { topic: S('Sujet'), lang: S('Langue, défaut fr') }, async ({ topic, lang }) => {
    const l = String(lang || 'fr').slice(0, 2);
    const r = await getJson('https://' + l + '.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(String(topic)));
    if (!r.ok) return { found: false };
    return { title: r.data.title, extract: r.data.extract, url: r.data.content_urls?.desktop?.page };
  }, { required: ['topic'] }),
  tool('wikipedia_search', 'Cherche des articles Wikipédia.', { query: S('Recherche'), lang: S('Langue, défaut fr') }, async ({ query, lang }) => {
    const l = String(lang || 'fr').slice(0, 2);
    const r = await getJson('https://' + l + '.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=6&srsearch=' + encodeURIComponent(String(query)));
    return { results: (r.data?.query?.search || []).map((x) => ({ title: x.title, snippet: stripHtml(x.snippet) })) };
  }, { required: ['query'] }),
  tool('currency_convert', 'Convertit un montant entre deux devises.', { amount: N('Montant'), from: S('Devise source, ex EUR'), to: S('Devise cible, ex USD') }, async ({ amount, from, to }) => {
    const r = await getJson('https://open.er-api.com/v6/latest/' + String(from).toUpperCase());
    if (!r.ok) return { error: 'taux indisponible' };
    const rate = r.data.rates?.[String(to).toUpperCase()];
    return rate ? { amount: Number(amount), from: String(from).toUpperCase(), to: String(to).toUpperCase(), rate, result: Math.round(Number(amount) * rate * 100) / 100 } : { error: 'devise inconnue' };
  }, { required: ['amount', 'from', 'to'] }),
  tool('rss_latest', 'Derniers articles d un flux RSS.', { url: S('URL du flux'), count: N('Nombre') }, async ({ url, count }) => {
    const r = await sh('curl -sL --max-time 12 ' + JSON.stringify(String(url)));
    const items = [...r.output.matchAll(/<item[\s\S]*?<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>[\s\S]*?<link>([\s\S]*?)<\/link>/g)]
      .slice(0, Math.min(Number(count) || 5, 20)).map((m) => ({ title: stripHtml(m[1]), link: m[2].trim() }));
    return { items };
  }, { required: ['url'] }),
  tool('hacker_news_top', 'Meilleures histoires du moment sur Hacker News.', { count: N('Nombre') }, async ({ count }) => {
    const top = await getJson('https://hacker-news.firebaseio.com/v0/topstories.json');
    if (!top.ok) return { error: 'indisponible' };
    const ids = top.data.slice(0, Math.min(Number(count) || 5, 10));
    const stories = await Promise.all(ids.map((id) => getJson('https://hacker-news.firebaseio.com/v0/item/' + id + '.json')));
    return { stories: stories.filter((s) => s.ok).map((s) => ({ title: s.data.title, url: s.data.url, score: s.data.score })) };
  }),
  tool('github_repo', 'Informations sur un dépôt GitHub.', { repo: S('owner/nom') }, async ({ repo }) => {
    const r = await getJson('https://api.github.com/repos/' + String(repo));
    if (!r.ok) return { found: false };
    return { name: r.data.full_name, description: r.data.description, stars: r.data.stargazers_count, forks: r.data.forks_count, language: r.data.language, updated: r.data.pushed_at };
  }, { required: ['repo'] }),
  tool('github_user', 'Profil GitHub d un utilisateur.', { login: S('Pseudo') }, async ({ login }) => {
    const r = await getJson('https://api.github.com/users/' + String(login));
    if (!r.ok) return { found: false };
    return { login: r.data.login, name: r.data.name, bio: r.data.bio, repos: r.data.public_repos, followers: r.data.followers };
  }, { required: ['login'] }),
  tool('npm_package', 'Dernière version et infos d un paquet npm.', { name: S('Nom du paquet') }, async ({ name }) => {
    const r = await getJson('https://registry.npmjs.org/' + String(name) + '/latest');
    if (!r.ok) return { found: false };
    return { name: r.data.name, version: r.data.version, description: r.data.description, license: r.data.license };
  }, { required: ['name'] }),
  tool('website_title', 'Titre et description d une page.', { url: S('URL') }, async ({ url }) => {
    const r = await sh('curl -sL --max-time 12 ' + JSON.stringify(String(url)));
    const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(r.output)?.[1];
    const desc = /<meta[^>]+name=["']description["'][^>]*content=["']([^"']+)["']/i.exec(r.output)?.[1];
    return { title: title ? stripHtml(title) : null, description: desc || null };
  }, { required: ['url'] }),
  tool('qr_code', 'Génère un QR code PNG dans un fichier.', { text: S('Contenu'), file: S('Chemin de sortie') }, async ({ text, file }) => {
    const out = file || '/tmp/jarvis-qr.png';
    const r = await sh('curl -s --max-time 12 -o ' + JSON.stringify(out) + ' ' + JSON.stringify('https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=' + encodeURIComponent(String(text))));
    return { file: out, ok: r.ok };
  }, { required: ['text'] }),
  tool('download_file', 'Télécharge un fichier depuis une URL.', { url: S('URL'), path: S('Destination') }, async ({ url, path: dest }) => {
    const r = await sh('curl -sL --max-time 60 -o ' + JSON.stringify(String(dest)) + ' ' + JSON.stringify(String(url)), { timeout: 70000 });
    return { path: dest, ok: r.ok, error: r.ok ? undefined : r.output };
  }, { sensitive: true, required: ['url', 'path'] }),
  tool('url_check', 'Vérifie si un site répond (code HTTP et temps de réponse).', { url: S('URL') }, async ({ url }) => {
    const r = await sh('curl -s -o /dev/null -m 10 -w "%{http_code} %{time_total} %{size_download}" -L ' + JSON.stringify(String(url)), { timeout: 15000 });
    const [code, time, size] = r.output.split(' ');
    return { url, status: Number(code), seconds: Number(time), bytes: Number(size) };
  }, { required: ['url'] }),
  tool('ip_info', 'Géolocalisation approximative d une adresse IP.', { ip: S('Adresse IP, vide = la vôtre') }, async ({ ip }) => {
    const r = await getJson('https://ipapi.co/' + encodeURIComponent(ip || '') + '/json/');
    if (!r.ok) return { error: 'service indisponible' };
    return { ip: r.data.ip, city: r.data.city, region: r.data.region, country: r.data.country_name, isp: r.data.org, timezone: r.data.timezone };
  }),
  tool('base64_image_info', 'Informations sur une image distante (type et taille).', { url: S('URL de l image') }, async ({ url }) => {
    const r = await sh('curl -sI -L --max-time 10 ' + JSON.stringify(String(url)) + ' | grep -iE "content-type|content-length"');
    return { info: r.output };
  }, { required: ['url'] }),
  tool('time_zone_public_api', 'Heure actuelle dans une ville du monde.', { city: S('Ville') }, async ({ city }) => {
    const r = await getJson('https://worldtimeapi.org/api/timezone/Europe/' + encodeURIComponent(String(city)));
    if (!r.ok) return { error: 'ville inconnue (format Europe/Paris)' };
    return { timezone: r.data.timezone, datetime: r.data.datetime };
  }, { required: ['city'] }),
];
