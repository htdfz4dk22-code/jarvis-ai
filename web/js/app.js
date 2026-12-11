import { createSocket } from './ws.js';
import { createVoice } from './voice.js';
import { createOrb } from './orb.js';

/* ---------------- refs ---------------- */
const $ = (sel) => document.querySelector(sel);
const logEl = $('#log');
const inputEl = $('#input');
const composerEl = $('#composer');
const stateLabel = $('#state-label');
const wakeHint = $('#wake-hint');
const modelPill = $('#model-pill');
const connPill = $('#conn-pill');
const syncPill = $('#sync-pill');
const btnMic = $('#btn-mic');
const btnVoice = $('#btn-voice');
const btnAgents = $('#btn-agents');
const btnSettings = $('#btn-settings');
const btnStop = $('#btn-stop');
const btnMute = $('#btn-mute');
const drawer = $('#drawer');
const approvalEl = $('#approval');
const toastEl = $('#toast');

/* ---------------- state ---------------- */
const state = {
  settings: null,
  health: null,
  voiceMode: false,
  busy: false,
  pendingApproval: null,
  currentAssistant: null,
  lastAssistantText: '',
  heard: '',
  sessionId: 'main',
  models: [],
  wakeRe: /\b(jarvis|jarviss?|jervis|jarvys)\b/i,
};

const orb = createOrb($('#orb'));

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function toast(message, ms = 2200) {
  toastEl.textContent = message;
  toastEl.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { toastEl.hidden = true; }, ms);
}

/* ---------------- voice ---------------- */
const voice = createVoice({
  onFinal: (text) => handleHeard(text, true),
  onInterim: (text) => { wakeHint.textContent = text.slice(-60); },
  onBargeIn: () => {
    if (voice.speakingNow) {
      voice.cancel();
      setState('listening');
    }
  },
  onLevel: (level) => {
    orb.setLevel(level);
    setMeter('#meter-mic', level);
    setMeter('#meter-out', voice.speakingNow ? level : 0);
  },
  onState: (st) => {
    if (st === 'listening') { orb.setState('listening'); setState('listening'); }
    else if (st === 'error') { setState('idle'); }
    else if (st === 'idle' && !state.busy) { orb.setState('idle'); setState('idle'); }
  },
});

function setMeter(sel, v) {
  const el = $(sel + ' b');
  if (el) el.style.width = Math.round(Math.min(1, v) * 100) + '%';
}

function setState(label) {
  const map = {
    idle: ['EN VEILLE', 'idle'],
    listening: ['ECOUTE', 'listening'],
    thinking: ['REFLEXION', 'thinking'],
    speaking: ['REPONSE', 'speaking'],
    tool: ['EXECUTION', 'thinking'],
    error: ['ERREUR', 'idle'],
  };
  const [text, orbState] = map[label] || map.idle;
  stateLabel.textContent = text;
  orb.setState(orbState);
}

/* ---------------- wake word ---------------- */
function handleHeard(text, isFinal) {
  if (!isFinal) { wakeHint.textContent = text; return; }
  const raw = text.trim();
  if (!raw) return;

  const hasWake = state.wakeRe.test(raw);
  const stripped = raw.replace(state.wakeRe, '').replace(/^[,\s.]+/, '').trim();

  if (state.voiceMode) {
    const out = hasWake ? (stripped || raw) : raw;
    sendChat(out);
    return;
  }

  if (!hasWake) {
    wakeHint.textContent = raw;
    return;
  }

  if (stripped.length > 2) {
    sendChat(stripped);
  } else {
    state.heard = '';
    wakeHint.textContent = 'oui ?';
    voice.speak('Oui, Monsieur ?', voice.lang);
    setTimeout(() => { wakeHint.textContent = 'a vous'; }, 1400);
  }
}

/* ---------------- log ---------------- */
function scrollLog() { logEl.scrollTop = logEl.scrollHeight; }

function addMessage(role, text) {
  const div = document.createElement('div');
  div.className = 'msg ' + role;
  div.innerHTML = '<span class="msg-role">' + (role === 'user' ? 'VOUS' : 'JARVIS') + '</span><div class="msg-body"></div>';
  div.querySelector('.msg-body').textContent = text;
  logEl.appendChild(div);
  scrollLog();
  return div;
}

function startAssistant() {
  const div = addMessage('assistant', '');
  div.classList.add('thinking');
  state.currentAssistant = { el: div, body: div.querySelector('.msg-body'), text: '' };
  return state.currentAssistant;
}

function appendDelta(chunk) {
  if (!state.currentAssistant) startAssistant();
  const a = state.currentAssistant;
  a.el.classList.remove('thinking');
  a.text += chunk;
  a.body.textContent = a.text;
  scrollLog();
}

function addToolChip(name, argsText, agent) {
  const div = document.createElement('div');
  div.className = 'tool-chip';
  div.innerHTML = '<span class="name">' + esc(name) + '</span><span>' + esc(agent || '') + '</span><span class="res">...</span><pre></pre>';
  logEl.appendChild(div);
  scrollLog();
  return div;
}

function notice(text, cls) {
  const div = document.createElement('div');
  div.className = 'notice ' + (cls || '');
  div.textContent = text;
  logEl.appendChild(div);
  scrollLog();
}

/* ---------------- socket ---------------- */
let currentToolChip = null;

const socket = createSocket({
  onOpen: () => {
    connPill.textContent = 'connecte';
    connPill.className = 'pill pill-ok';
  },
  onClose: () => {
    connPill.textContent = 'deconnecte';
    connPill.className = 'pill pill-err';
  },
  onEvent: (evt) => handleEvent(evt),
});

function handleEvent(evt) {
  switch (evt.type) {
    case 'ready':
      state.models = evt.models || [];
      renderModelPill();
      break;

    case 'history':
      logEl.innerHTML = '';
      (evt.messages || []).forEach((m) => addMessage(m.role, m.content));
      break;

    case 'user':
      addMessage('user', evt.text);
      break;

    case 'status':
      if (evt.state === 'thinking') { setState('thinking'); }
      else if (evt.state === 'idle') { state.busy = false; if (!voice.speakingNow) setState('idle'); }
      break;

    case 'model':
      modelPill.textContent = 'modele : ' + evt.model;
      modelPill.className = 'pill';
      break;

    case 'fallback':
      notice('bascule ' + evt.from + ' -> ' + evt.to + ' (' + evt.reason.slice(0, 60) + ')');
      break;

    case 'delta':
      appendDelta(evt.text);
      break;

    case 'tool_call':
      setState('tool');
      currentToolChip = addToolChip(evt.name, evt.args, evt.agent);
      try { currentToolChip.querySelector('pre').textContent = JSON.stringify(JSON.parse(evt.args || '{}'), null, 2); }
      catch { currentToolChip.querySelector('pre').textContent = evt.args || ''; }
      currentToolChip.addEventListener('click', () => currentToolChip.classList.toggle('open'));
      break;

    case 'tool_result': {
      const chip = currentToolChip;
      if (chip) {
        chip.classList.add(evt.ok ? 'ok' : 'err');
        chip.querySelector('.res').textContent = evt.ok ? 'ok' : (evt.denied ? 'refuse' : 'erreur');
        const out = typeof evt.output === 'string' ? evt.output : JSON.stringify(evt.output, null, 2);
        chip.querySelector('pre').textContent += '\n\n=> ' + out;
      }
      break;
    }

    case 'approval_request':
      showApproval(evt);
      break;

    case 'approval_timeout':
      if (state.pendingApproval && state.pendingApproval.id === evt.id) hideApproval();
      notice('confirmations expiree : action abandonnee', 'danger');
      break;

    case 'done': {
      state.busy = false;
      if (state.currentAssistant) state.currentAssistant.el.classList.remove('thinking');
      const finalText = (evt.text || (state.currentAssistant && state.currentAssistant.text) || '').trim();
      state.currentAssistant = null;
      state.lastAssistantText = finalText;
      setState('idle');
      if (finalText) {
        if (!voice.muted) {
          setState('speaking');
          voice.speak(finalText, voice.lang).then(() => {
            setState(state.voiceMode ? 'listening' : 'idle');
          });
        }
      }
      break;
    }

    case 'pair':
      if (evt.phase === 'audit_done') notice('audit agentB : ' + (evt.verdict || '?'));
      else if (evt.message) notice('binome > ' + evt.phase + ' : ' + evt.message);
      break;

    case 'usage':
      if (evt.usage) notice('tokens ' + (evt.usage.total_tokens || '?') + ' via ' + evt.model);
      break;

    case 'sync':
      renderSync(evt);
      break;

    case 'sync_changed':
      notice(evt.message);
      break;

    case 'sync_error':
      renderSync({ ok: false, error: evt.message });
      notice('synchro : ' + evt.message, 'danger');
      break;

    case 'error':
      state.busy = false;
      notice('erreur : ' + evt.message, 'danger');
      setState('idle');
      break;

    case 'cancelled':
      state.busy = false;
      notice('interrompu');
      setState('idle');
      break;
  }
}

/* ---------------- sync ---------------- */
function renderSync(s) {
  if (!s) { syncPill.textContent = 'sync'; syncPill.className = 'pill pill-dim'; return; }
  const time = s.at ? new Date(s.at).toLocaleTimeString().slice(0, 5) : '--:--';
  if (s.ok === false) {
    syncPill.textContent = 'sync KO';
    syncPill.className = 'pill pill-err';
    syncPill.title = s.error || 'synchronisation impossible';
    return;
  }
  const marks = [];
  if (s.behind > 0) marks.push('\\u2193' + s.behind);
  if (s.ahead > 0) marks.push('\\u2191' + s.ahead);
  syncPill.textContent = 'sync ' + (marks.length ? marks.join(' ') : 'ok') + ' ' + time;
  syncPill.className = 'pill ' + (s.behind > 0 ? 'pill-dim' : 'pill-ok');
  syncPill.title = 'Derniere synchro : ' + (s.reason || 'auto') + (s.error ? ' - ' + s.error : '');
}

syncPill.addEventListener('click', async () => {
  syncPill.textContent = 'sync...';
  syncPill.className = 'pill pill-dim';
  try {
    const res = await fetch('/api/sync', { method: 'POST' }).then((r) => r.json());
    renderSync(res);
    toast(res.ok ? (res.changed ? 'nouveaux commits recuperes' : 'deja a jour') : 'echec : ' + (res.error || '').slice(0, 80));
  } catch (err) {
    toast('echec de synchro');
  }
});

function renderModelPill() {
  const active = (state.models || []).filter((m) => m.enabled && m.hasKey);
  modelPill.textContent = 'modele : ' + (active.length ? active[0].name : 'indisponible');
  modelPill.className = active.length ? 'pill' : 'pill pill-err';
}

/* ---------------- chat ---------------- */
function sendChat(text) {
  const clean = String(text || '').trim();
  if (!clean) return;
  if (state.busy) { toast('deja en cours...'); return; }
  state.busy = true;
  state.currentAssistant = null;
  setState('thinking');
  btnStop.hidden = false;
  socket.send({ type: 'chat', text: clean, sessionId: state.sessionId });
}

composerEl.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = inputEl.value;
  inputEl.value = '';
  sendChat(text);
});

btnStop.addEventListener('click', () => {
  socket.send({ type: 'cancel' });
  voice.cancel();
  btnStop.hidden = true;
});

btnMute.addEventListener('click', () => {
  voice.setMuted(!voice.muted);
  btnMute.textContent = voice.muted ? 'VOIX OFF' : 'VOIX ON';
  btnMute.classList.toggle('on', voice.muted);
});

/* ---------------- mic / voice mode ---------------- */
btnMic.addEventListener('click', async () => {
  if (voice.listening) {
    voice.stop();
    btnMic.classList.remove('on');
    return;
  }
  const ok = await voice.start(voice.lang);
  if (ok) btnMic.classList.add('on');
  else toast('micro indisponible (Chrome + autorisation requis)');
});

btnVoice.addEventListener('click', async () => {
  state.voiceMode = !state.voiceMode;
  btnVoice.classList.toggle('on', state.voiceMode);
  btnVoice.textContent = state.voiceMode ? 'LOOP ON' : 'LOOP';
  if (state.voiceMode) {
    const ok = await voice.start(voice.lang);
    if (!ok) { state.voiceMode = false; btnVoice.classList.remove('on'); toast('micro indisponible'); return; }
    wakeHint.textContent = 'conversation continue active';
  } else {
    voice.stop();
    wakeHint.textContent = 'dis "Jarvis" pour commencer';
  }
  saveSettings({ voiceMode: state.voiceMode });
});

/* ---------------- approval ---------------- */
function showApproval(evt) {
  state.pendingApproval = evt;
  $('#approval-tool').textContent = evt.tool;
  $('#approval-agent').textContent = evt.agent || '';
  let argsText = '';
  try { argsText = JSON.stringify(evt.args, null, 2); } catch { argsText = String(evt.args); }
  $('#approval-args').textContent = argsText;
  approvalEl.hidden = false;
  voice.cancel();
  voice.speak('Confirmation requise, Monsieur.', voice.lang);
}

function hideApproval() {
  approvalEl.hidden = true;
  state.pendingApproval = null;
}

function answerApproval(approved) {
  if (!state.pendingApproval) return;
  socket.send({ type: 'approval', id: state.pendingApproval.id, approved });
  hideApproval();
  state.busy = true;
  setState('tool');
}

$('#approval-ok').addEventListener('click', () => answerApproval(true));
$('#approval-deny').addEventListener('click', () => answerApproval(false));

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!approvalEl.hidden) answerApproval(false);
    else if (!drawer.hidden) drawer.hidden = true;
    else if (voice.speakingNow) voice.cancel();
  }
  if (e.key === 'Enter' && !approvalEl.hidden) {
    e.preventDefault();
    answerApproval(e.shiftKey ? false : true);
  }
  if (e.code === 'Space' && document.activeElement !== inputEl && approvalEl.hidden) {
    e.preventDefault();
    btnMic.click();
  }
  if (e.key === '/' && document.activeElement !== inputEl) {
    e.preventDefault();
    inputEl.focus();
  }
});

/* ---------------- settings ---------------- */
async function loadSettings() {
  const [s, v] = await Promise.all([
    fetch('/api/settings').then((r) => r.json()),
    fetch('/api/voices').then((r) => r.json()).catch(() => ({ voices: [] })),
  ]);
  state.settings = s;
  state.health = await fetch('/api/health').then((r) => r.json());
  voice.lang = s.language || 'fr-FR';
  voice.configure({ ...s.voice, engine: s.voice && s.voice.engine });
  state.wakeRe = new RegExp('\\b(' + String(s.wakeWord || 'jarvis') + '|jarvis)\\b', 'i');
  renderSettingsPanel(s, v.voices || []);
  renderAgentsPanel();
  renderToolsPanel();
  if (!state.health.ready) {
    notice('Aucune cle API active. Renseigne DEEPSEEK_API_KEY dans .env puis redemarre.', 'danger');
  }
}

async function saveSettings(patch) {
  const res = await fetch('/api/settings', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(patch),
  });
  const data = await res.json();
  state.settings = data;
  return data;
}

function renderSettingsPanel(s, sayVoices) {
  const browserVoices = (window.speechSynthesis ? window.speechSynthesis.getVoices() : [])
    .map((v) => '<option value="' + esc(v.name) + '"' + (s.voice.name === v.name ? ' selected' : '') + '>' + esc(v.name + ' (' + v.lang + ')') + '</option>')
    .join('');
  const sysVoices = sayVoices
    .filter((v) => /fr|en/i.test(v.locale))
    .map((v) => '<option value="' + esc(v.name) + '"' + (s.voice.name === v.name ? ' selected' : '') + '>' + esc(v.name + ' (' + v.locale + ')') + '</option>')
    .join('');

  const langs = [['fr-FR', 'Francais'], ['en-US', 'English (US)'], ['en-GB', 'English (UK)'], ['es-ES', 'Espanol'], ['de-DE', 'Deutsch'], ['it-IT', 'Italiano']];
  const langOpts = langs.map(([code, label]) => '<option value="' + code + '"' + (s.language === code ? ' selected' : '') + '>' + label + '</option>').join('');

  const models = (state.health && state.health.models) || [];
  const modelRows = models.map((m) => {
    return '<div class="row"><div><div class="k">' + esc(m.name) + '</div>' +
      '<div class="v">' + esc(m.providerLabel + ' / ' + m.role) + (m.free ? ' - gratuit' : ' - payant') + (m.hasKey ? '' : ' - pas de cle') + '</div></div>' +
      '<div class="switch' + (m.enabled ? ' on' : '') + '" data-model="' + esc(m.name) + '"><b></b></div></div>';
  }).join('');

  const providers = (state.health && state.health.providers) || [];
  const provRows = providers.map((p) => '<div class="row"><span class="k">' + esc(p.label) + '</span><span class="v ' + (p.hasKey ? '' : 'danger') + '">' + (p.hasKey ? esc(p.key) : 'absente') + '</span></div>').join('');

  const panel = document.querySelector('[data-panel="settings"]');
  panel.innerHTML =
    '<div class="field"><label>MOT D ACTIVATION</label><input type="text" id="s-wake" value="' + esc(s.wakeWord) + '" /></div>' +
    '<div class="field"><label>LANGUE</label><select id="s-lang">' + langOpts + '</select></div>' +
    '<div class="field"><label>MOTEUR VOCAL</label><select id="s-engine">' +
      '<option value="browser"' + (s.voice.engine === 'browser' ? ' selected' : '') + '>Navigateur (instantane)</option>' +
      '<option value="say"' + (s.voice.engine === 'say' ? ' selected' : '') + '>macOS say (naturel)</option>' +
    '</select></div>' +
    '<div class="field"><label>VOIX NATIVE</label><select id="s-voice"><option value="">auto</option>' + browserVoices + '</select></div>' +
    '<div class="field"><label>VOIX macOS</label><select id="s-voice-say"><option value="">auto</option>' + sysVoices + '</select></div>' +
    '<div class="field"><label>VITESSE ' + Number(s.voice.rate).toFixed(2) + '</label><input type="range" id="s-rate" min="0.6" max="1.6" step="0.02" value="' + s.voice.rate + '" /></div>' +
    '<div class="field"><label>PERSONNALITE</label><textarea id="s-personality">' + esc(s.personality) + '</textarea></div>' +
    '<div class="row"><div><div class="k">Gratuit uniquement</div><div class="v">ignore tous les modeles payants</div></div>' +
      '<div class="switch' + (s.freeOnly ? ' on' : '') + '" id="s-freeonly"><b></b></div></div>' +
    '<div class="row"><div><div class="k">Auto-approuver les actions sensibles</div><div class="v danger">risque : plus aucune confirmation</div></div>' +
      '<div class="switch' + (s.tools.autoApproveSensitive ? ' on' : '') + '" id="s-autoapprove"><b></b></div></div>' +
    '<div class="field"><label>MOD&Egrave;LE GRATUIT CLOUD</label><div id="s-free-box"><div class="v">detection...</div></div></div>' +
    '<div class="field"><label>MOD&Egrave;LE LOCAL (OLLAMA)</label><div id="s-ollama-box"><div class="v">detection...</div></div></div>' +
    '<div class="field" style="margin-top:18px"><label>MODELES</label>' + modelRows + '</div>' +
    '<div class="field"><label>FOURNISSEURS (.env)</label>' + provRows + '</div>';

  panel.querySelector('#s-wake').addEventListener('change', (e) => saveSettings({ wakeWord: e.target.value.trim() }));
  panel.querySelector('#s-lang').addEventListener('change', (e) => {
    state.settings.language = e.target.value;
    voice.lang = e.target.value;
    saveSettings({ language: e.target.value });
  });
  panel.querySelector('#s-engine').addEventListener('change', (e) => {
    saveSettings({ voice: { engine: e.target.value } }).then((d) => voice.configure(d.voice));
  });
  panel.querySelector('#s-voice').addEventListener('change', (e) => {
    saveSettings({ voice: { name: e.target.value } }).then((d) => voice.configure(d.voice));
  });
  panel.querySelector('#s-voice-say').addEventListener('change', (e) => {
    saveSettings({ voice: { name: e.target.value } }).then((d) => voice.configure(d.voice));
  });
  panel.querySelector('#s-rate').addEventListener('input', (e) => {
    voice.configure({ rate: Number(e.target.value) });
    e.target.closest('.field').querySelector('label').textContent = 'VITESSE ' + Number(e.target.value).toFixed(2);
  });
  panel.querySelector('#s-rate').addEventListener('change', (e) => saveSettings({ voice: { rate: Number(e.target.value) } }));
  panel.querySelector('#s-personality').addEventListener('change', (e) => saveSettings({ personality: e.target.value }));
  panel.querySelector('#s-freeonly').addEventListener('click', async (e) => {
    const on = !e.currentTarget.classList.contains('on');
    e.currentTarget.classList.toggle('on', on);
    await saveSettings({ freeOnly: on });
    state.health = await fetch('/api/health').then((r) => r.json());
    renderModelPill();
    toast(on ? 'modeles payants ignores' : 'tous les modeles autorises');
  });

  panel.querySelector('#s-autoapprove').addEventListener('click', async (e) => {
    const on = !e.currentTarget.classList.contains('on');
    e.currentTarget.classList.toggle('on', on);
    await saveSettings({ tools: { autoApproveSensitive: on } });
    toast(on ? 'confirmations desactivees' : 'confirmations reactivees');
  });

  fillFreeBlock(panel);
  fillOllamaBlock(panel);

  panel.querySelectorAll('[data-model]').forEach((el) => {
    el.addEventListener('click', async () => {
      const name = el.getAttribute('data-model');
      const on = !el.classList.contains('on');
      el.classList.toggle('on', on);
      const modelsNext = (state.settings.models || []).map((m) => (m.name === name ? { ...m, enabled: on } : m));
      await saveSettings({ models: modelsNext });
      state.health = await fetch('/api/health').then((r) => r.json());
      renderModelPill();
    });
  });
}

/* ---------------- free cloud model ---------------- */
function freePrimaryEntry() {
  const models = (state.settings && state.settings.models) || [];
  return models.find((m) => m.provider === 'openrouter' && m.role === 'primary') || null;
}

async function saveFreeModel(modelId) {
  const models = ((state.settings && state.settings.models) || []).slice();
  let idx = models.findIndex((m) => m.provider === 'openrouter' && m.role === 'primary');
  if (idx < 0) {
    models.push({ name: 'openrouter-free', provider: 'openrouter', model: modelId, role: 'primary', enabled: true, order: 1, free: true });
  } else {
    models[idx] = { ...models[idx], model: modelId, enabled: true };
  }
  await saveSettings({ models });
  state.health = await fetch('/api/health').then((r) => r.json());
  renderModelPill();
}

async function fillFreeBlock(panel) {
  const box = panel.querySelector('#s-free-box');
  if (!box) return;
  const info = await fetch('/api/free-models').then((r) => r.json()).catch(() => ({ up: false, models: [], error: 'injoignable' }));
  const entry = freePrimaryEntry();

  if (!info.up || !info.models.length) {
    box.innerHTML = '<div class="v danger">Liste indisponible (' + esc(info.error || 'aucun modele') + ')</div>';
    return;
  }

  const options = info.models.map((m) =>
    '<option value="' + esc(m.id) + '"' + (entry && entry.model === m.id ? ' selected' : '') + '>' +
    esc(m.id + '  (' + Math.round(m.context / 1000) + 'k)') + '</option>').join('');

  const current = entry ? entry.model : '';
  box.innerHTML =
    '<div class="v">' + info.models.length + ' modeles gratuits, prix 0 en entree et sortie' +
      (info.hasKey ? '' : ' — cle OpenRouter requise pour appeler') + '</div>' +
    '<select id="s-free-model" style="width:100%;margin-top:8px;background:rgba(7,16,25,0.9);border:1px solid var(--line);border-radius:8px;padding:9px 11px;color:var(--text)">' +
      '<option value="">(aucun)</option>' + options + '</select>' +
    (current ? '<div class="v" style="margin-top:6px">actif : ' + esc(current) + '</div>' : '');

  box.querySelector('#s-free-model').addEventListener('change', async (e) => {
    if (!e.target.value) return;
    await saveFreeModel(e.target.value);
    toast('modele gratuit : ' + e.target.value);
    fillFreeBlock(panel);
  });
}

/* ---------------- ollama ---------------- */
function ollamaEntry() {
  const models = (state.settings && state.settings.models) || [];
  return models.find((m) => m.provider === 'ollama') || null;
}

async function saveOllama(patch) {
  const models = ((state.settings && state.settings.models) || []).slice();
  const idx = models.findIndex((m) => m.provider === 'ollama');
  const base = idx >= 0 ? models[idx] : { name: 'ollama-local', provider: 'ollama', model: 'llama3.2', role: 'fallback', enabled: true, order: 9 };
  const next = { ...base, ...patch };
  if (idx >= 0) models[idx] = next; else models.push(next);
  const saved = await saveSettings({ models });
  state.health = await fetch('/api/health').then((r) => r.json());
  renderModelPill();
  return saved;
}

async function fillOllamaBlock(panel) {
  const box = panel.querySelector('#s-ollama-box');
  if (!box) return;
  const info = await fetch('/api/ollama').then((r) => r.json()).catch(() => ({ up: false, models: [], error: 'serveur injoignable' }));
  const entry = ollamaEntry() || { model: '', enabled: true, role: 'fallback' };

  if (!info.up) {
    box.innerHTML = '<div class="v danger">Ollama non d&eacute;tect&eacute; (' + esc(info.error || '') + ')</div>' +
      '<div class="v">Lance <b>ollama serve</b> puis <b>ollama pull llama3.2</b>, et rouvre ce panneau.</div>';
    return;
  }

  const options = info.models.map((m) =>
    '<option value="' + esc(m.name) + '"' + (entry.model === m.name || entry.model + ':latest' === m.name ? ' selected' : '') + '>' +
    esc(m.name + (m.params ? ' - ' + m.params : '') + (m.sizeGb ? ' - ' + m.sizeGb + ' Go' : '')) + '</option>').join('');

  box.innerHTML =
    '<div class="v">' + info.models.length + ' mod&egrave;le(s) install&eacute;(s) sur ' + esc(info.baseUrl) + '</div>' +
    '<select id="s-ollama-model" style="width:100%;margin-top:8px;background:rgba(7,16,25,0.9);border:1px solid var(--line);border-radius:8px;padding:9px 11px;color:var(--text)">' + options + '</select>' +
    '<div class="row"><span class="k">Actif</span><div class="switch' + (entry.enabled ? ' on' : '') + '" id="s-ollama-on"><b></b></div></div>' +
    '<div class="row"><span class="k">Prioritaire sur DeepSeek</span><div class="switch' + (entry.role === 'primary' ? ' on' : '') + '" id="s-ollama-priority"><b></b></div></div>';

  box.querySelector('#s-ollama-model').addEventListener('change', async (e) => {
    await saveOllama({ model: e.target.value });
    toast('ollama : ' + e.target.value);
  });

  box.querySelector('#s-ollama-on').addEventListener('click', async (e) => {
    const on = !e.currentTarget.classList.contains('on');
    e.currentTarget.classList.toggle('on', on);
    await saveOllama({ enabled: on });
    toast(on ? 'ollama active' : 'ollama desactive');
  });

  box.querySelector('#s-ollama-priority').addEventListener('click', async (e) => {
    const on = !e.currentTarget.classList.contains('on');
    e.currentTarget.classList.toggle('on', on);
    await saveOllama(on ? { role: 'primary', order: 0 } : { role: 'fallback', order: 9 });
    toast(on ? 'ollama en premier' : 'deepseek en premier');
  });
}

/* ---------------- agents panel ---------------- */
function renderAgentsPanel() {
  const panel = document.querySelector('[data-panel="agents"]');
  panel.innerHTML =
    '<div class="field"><label>MODE BINOME</label>' +
    '<div class="v">agentA developpe, agentB audite, agentA corrige. Le rapport est ecrit dans .jarvis/reviews/.</div></div>' +
    '<div class="field"><button class="primary" id="a-pair" style="padding:10px 16px;border-radius:10px">LANCER LE BINOME SUR LE DERNIER MESSAGE</button></div>' +
    '<div class="field"><label>COORDINATION</label><div id="a-status" class="log-list">chargement...</div></div>' +
    '<div class="field"><label>CHANGELOG</label><div id="a-log" class="log-list"></div></div>';

  panel.querySelector('#a-pair').addEventListener('click', () => {
    const text = inputEl.value.trim() || state.lastAssistantText.slice(0, 400) || '';
    if (!text) return toast('ecris d abord une tache');
    if (state.busy) return toast('deja en cours');
    state.busy = true;
    inputEl.value = '';
    setState('thinking');
    socket.send({ type: 'pair', text, sessionId: state.sessionId });
  });

  refreshAgents();
  clearInterval(renderAgentsPanel._t);
  renderAgentsPanel._t = setInterval(() => { if (!drawer.hidden) refreshAgents(); }, 5000);
}

async function refreshAgents() {
  try {
    const data = await fetch('/api/coord').then((r) => r.json());
    const st = document.querySelector('#a-status');
    const lg = document.querySelector('#a-log');
    if (!st) return;
    const locks = (data.locks || []).map((l) => '<div class="hi">' + esc(l.agent) + ' tient ' + esc(l.file.split('/').pop()) + '</div>').join('') || '<div>aucun verrou actif</div>';
    st.innerHTML = locks + '<div>changements : ' + (data.stats ? data.stats.changes : 0) + '</div>';
    lg.innerHTML = (data.changelog || []).slice(-12).reverse().map((c) =>
      '<div>' + esc(new Date(c.ts).toLocaleTimeString()) + ' <span class="hi">' + esc(c.agent || '?') + '</span> ' + esc(c.action) + ' ' + esc((c.file || c.summary || '').split('/').pop()) + '<span class="v"> ' + esc(c.by || '') + '</span></div>'
    ).join('') || '<div>vide</div>';
  } catch { /* ignore */ }
}

/* ---------------- tools panel ---------------- */
function renderToolsPanel() {
  const panel = document.querySelector('[data-panel="tools"]');
  const tools = (state.health && state.health.tools) || [];
  panel.innerHTML = tools.map((t) =>
    '<div class="row"><span class="k">' + esc(t.name) + '</span><span class="v ' + (t.sensitive ? 'danger' : '') + '">' + (t.sensitive ? 'confirmation' : 'libre') + '</span></div>'
  ).join('') || '<div class="v">aucun outil</div>';
}

/* ---------------- drawer ---------------- */
function toggleDrawer(tab) {
  drawer.hidden = !drawer.hidden;
  if (!drawer.hidden && tab) selectTab(tab);
}

function selectTab(tab) {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === tab));
  document.querySelectorAll('.drawer-body').forEach((p) => { p.hidden = p.dataset.panel !== tab; });
}

document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => selectTab(t.dataset.tab)));
btnSettings.addEventListener('click', () => toggleDrawer('settings'));
btnAgents.addEventListener('click', () => toggleDrawer('agents'));

/* ---------------- boot ---------------- */
fetch('/api/sync').then((r) => r.json()).then(renderSync).catch(() => {});

loadSettings().then(() => {
  if (window.speechSynthesis) {
    window.speechSynthesis.onvoiceschanged = () => {
      if (state.settings) renderSettingsPanel(state.settings, []);
    };
  }
  setState('idle');
  inputEl.focus();
});
