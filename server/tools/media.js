import fs from 'node:fs';
import path from 'node:path';
import { PATHS, apiKeyFor } from '../config.js';

const MEDIA_DIR = path.join(PATHS.state, 'media');
function ensure() { fs.mkdirSync(MEDIA_DIR, { recursive: true }); return MEDIA_DIR; }

/** Préfixe de clé Google au format brut (celui du fichier gemini-eyes ou GEMINI_API_KEY). */
function geminiKey() {
  return (apiKeyFor('gemini') || '').trim();
}

function sanitize(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 40) || 'image';
}

/**
 * Génère une image avec Gemini (Imagen via `predict` inline) et la sauvegarde.
 * Retourne { ok, file, mime, bytes } ou { ok:false, error }.
 */
export async function imageGenerate({ prompt, model = 'gemini-3.1-flash-image', aspectRatio = '1:1', output }) {
  const key = geminiKey();
  if (!key) return { ok: false, error: 'aucune cle GEMINI_API_KEY (ajoute-la dans .env ou l onglet IA)' };
  if (!String(prompt || '').trim()) return { ok: false, error: 'prompt vide' };

  const ratio = ['1:1', '16:9', '9:16', '4:3', '3:4'].includes(aspectRatio) ? aspectRatio : '1:1';
  const body = {
    contents: [{ parts: [{ text: String(prompt) }] }],
    generationConfig: {
      responseModalities: ['IMAGE', 'TEXT'],
      imageConfig: { aspectRatio: ratio },
    },
  };

  const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent?key=' + key;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 120000);
  let res;
  try {
    res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: ctrl.signal });
  } catch (err) {
    clearTimeout(timer);
    return { ok: false, error: 'requete : ' + err.message };
  }
  clearTimeout(timer);

  if (!res.ok) {
    const txt = (await res.text()).slice(0, 400);
    return { ok: false, error: 'HTTP ' + res.status + ' : ' + txt };
  }
  const data = await res.json().catch(() => null);
  if (!data) return { ok: false, error: 'reponse illisible' };

  // récupérer la première partie image (base64 inlineData)
  let b64 = null;
  let mime = 'image/png';
  const parts = data.candidates?.[0]?.content?.parts || [];
  for (const p of parts) {
    if (p.inlineData && p.inlineData.data) { b64 = p.inlineData.data; mime = p.inlineData.mimeType || mime; break; }
    if (p.fileData && p.fileData.fileUri) {
      // certain modèles renvoient un URI de fichier (nano-banana)
      return { ok: true, uri: p.fileData.fileUri, note: 'image fournie par URI' };
    }
  }
  if (!b64) return { ok: false, error: 'aucune image dans la reponse : ' + JSON.stringify(data).slice(0, 300) };

  const ext = mime.includes('jpeg') ? 'jpg' : mime.includes('webp') ? 'webp' : 'png';
  const file = output || path.join(ensure(), sanitize(prompt) + '-' + Date.now() + '.' + ext);
  fs.writeFileSync(file, Buffer.from(b64, 'base64'));
  return { ok: true, file, mime, bytes: fs.statSync(file).size, prompt };
}

/** Liste les images générées. */
export function listImages() {
  ensure();
  return fs.readdirSync(MEDIA_DIR).filter((f) => /\.(png|jpg|jpeg|webp|gif|mp4|mov)$/i.test(f))
    .sort((a, b) => fs.statSync(path.join(MEDIA_DIR, b)).mtimeMs - fs.statSync(path.join(MEDIA_DIR, a)).mtimeMs)
    .slice(0, 50)
    .map((f) => ({ name: f, path: path.join(MEDIA_DIR, f) }));
}

/**
 * Génération vidéo : sans clé dédiée (Veo/Replicate), on compose un petit clip
 * en animant l'image générée manuellement (ffmpeg zoom/pan). Honnête sur ses limites.
 */
export async function videoGenerate({ prompt, seconds = 4, output, fps = 24 }) {
  const ffmpeg = await import('node:child_process').then((m) => m.execFile);
  const { promisify } = await import('node:util');
  const pexec = promisify(ffmpeg);

  const img = await imageGenerate({ prompt, aspectRatio: '16:9' });
  if (!img.ok) return { ok: false, error: img.error };

  const dur = Math.min(Math.max(Number(seconds) || 4, 1), 10);
  const outDir = ensure();
  const file = output || path.join(outDir, sanitize(prompt) + '-' + Date.now() + '.mp4');

  try {
    // effet Ken Burns progressif (zoom + léger panoramique)
    const filter = `scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080,zoompan=z='min(zoom+0.0008,1.25)':d=${Math.round(dur * fps)}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=1920x1080:fps=${fps}`;
    await pexec('ffmpeg', ['-y', '-loop', '1', '-i', img.file, '-vf', filter, '-t', String(dur), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', file], { timeout: 120000, maxBuffer: 8 * 1024 * 1024 });
  } catch (err) {
    return { ok: false, error: 'ffmpeg requis (brew install ffmpeg) : ' + String(err.stderr || err.message).slice(0, 300) };
  }
  return { ok: true, file, seconds: dur, prompt, note: 'clip anime a partir d une image generee (Ken Burns). Pour une vraie generation video, branche une cle Veo/Replicate.' };
}
