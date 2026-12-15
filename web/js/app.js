import { createSocket } from './ws.js';
import { createOrb } from './orb.js';

/* ---------------- refs ---------------- */
const $ = (sel) => document.querySelector(sel);
const logEl = $('#log');
const inputEl = $('#input');
const composerEl = $('#composer');
const stateLabel = $('#state-label');
const wakeHint = $('#wake-hint');
const modelPill = $('#model-pill');
const sessionsEl = $('#sessions');
const sidebarEl = $('#sidebar');
const connPill = $('#conn-pill');
const syncPill = $('#sync-pill');
const btnAgents = $('#btn-agents');
const btnSettings = $('#btn-settings');
const btnIa = $('#btn-ia');
const btnStop = $('#btn-stop');
const drawer = $('#drawer');
const approvalEl = $('#approval');
const tutorialEl = $('#tutorial');
const toastEl = $('#toast');

/* ---------------- state ---------------- */
const state = {
  settings: null,
  health: null,
  busy: false,
  pendingApproval: null,
  currentAssistant: null,
  lastAssistantText: '',
  sessionId: 'main',
  models: [],
};

const orbCanvas = $('#orb');
const orb = orbCanvas ? createOrb(orbCanvas) : { setState() {}, setLevel() {} };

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

/* ---------------- rendu lisible ---------------- */

/** Transforme le markdown brut d'un modele en texte presentable, sans injection HTML. */
function renderRich(text) {
  const escaped = esc(text || '');
  // blocs de code ``` ... ```
  const withBlocks = escaped.replace(/```(?:[a-z0-9]+)?\n?([\s\S]*?)```/gi, (_, code) => '<pre>' + code.replace(/\n$/, '') + '</pre>');
  const lines = withBlocks.split('\n').map((line) => {
    if (line.startsWith('<pre>') || line.startsWith('</pre>')) return line;
    let out = line
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/__(.+?)__/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/^#{1,6}\s*(.+)$/, '<strong>$1</strong>');
    if (/^\s*[-*]\s+/.test(out)) out = '&nbsp;&nbsp;• ' + out.replace(/^\s*[-*]\s+/, '');
    else if (/^\s*\d+\.\s+/.test(out)) out = out.replace(/^(\s*)(\d+)\.\s+/, '$1$2. ');
    return out;
  });
  return lines.join('<br>');
}

/** Un resultat d'outil doit se lire, pas s'afficher en JSON brut. */
function formatOutput(value) {
  if (value === null || value === undefined) return 'aucun resultat';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) {
    if (!value.length) return 'liste vide';
    return value.map((v) => (typeof v === 'object' ? '- ' + JSON.stringify(v) : '- ' + String(v))).join('\n').slice(0, 4000);
  }
  const lines = [];
  for (const [k, v] of Object.entries(value)) {
    if (v === null || v === undefined || v === '') continue;
    const label = String(k).replace(/_/g, ' ');
    if (typeof v === 'object') {
      const preview = Array.isArray(v) ? v.length + ' element(s)' : Object.keys(v).length + ' champ(s)';
      lines.push(label + ' : ' + preview);
      lines.push(JSON.stringify(v, null, 2).split('\n').slice(0, 14).map((l) => '    ' + l).join('\n'));
    } else {
      lines.push(label + ' : ' + String(v).slice(0, 600));
    }
  }
  return lines.join('\n').slice(0, 6000) || 'termine';
}

/** Les erreurs d'API arrivent en JSON : on n'en garde que la phrase utile. */
function humanError(message) {
  const raw = String(message || '');
  const m = /"message"\s*:\s*"([^"]{1,240})"/.exec(raw);
  if (m) return m[1];
  return raw.replace(/[{}"]/g, '').replace(/\s+/g, ' ').trim().slice(0, 240) || 'erreur inconnue';
}

/* ---------------- accueil ---------------- */
document.querySelectorAll('[data-suggest]').forEach((btn) => {
  btn.addEventListener('click', () => sendChat(btn.getAttribute('data-suggest')));
});

/* ---------------- discussions ---------------- */
function renderSessions(list) {
  if (!sessionsEl) return;
  const items = (list || []).slice(0, 40);
  if (!items.length) { sessionsEl.innerHTML = '<div class="v" style="padding:8px 10px">Aucune discussion</div>'; return; }
  sessionsEl.innerHTML = items.map((s) =>
    '<div class="session-wrap' + (s.id === state.sessionId ? ' active' : '') + '" data-session="' + esc(s.id) + '">' +
      '<button class="session-item" data-session="' + esc(s.id) + '">' + esc(s.preview || s.id) + '</button>' +
      '<button class="session-del" title="Supprimer" data-del="' + esc(s.id) + '">×</button>' +
    '</div>').join('');
  sessionsEl.querySelectorAll('.session-item').forEach((btn) => {
    btn.addEventListener('click', (e) => { e.stopPropagation(); switchSession(btn.getAttribute('data-session')); });
  });
  sessionsEl.querySelectorAll('[data-del]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = btn.getAttribute('data-del');
      const wrap = btn.closest('.session-wrap');
      if (!confirm('Supprimer cette discussion ?')) return;
      try {
        await fetch('/api/sessions/' + encodeURIComponent(id), { method: 'DELETE' });
        if (state.sessionId === id) newChat();
        else refreshSessions();
        toast('Discussion supprimée.');
      } catch {
        toast('Suppression impossible.');
      }
    });
  });
}

async function refreshSessions() {
  try {
    const data = await fetch('/api/sessions').then((r) => r.json());
    renderSessions(data.sessions || []);
  } catch { /* ignore */ }
}

function switchSession(id) {
  state.sessionId = id;
  state.currentAssistant = null;
  logEl.innerHTML = '';
  socket.send({ type: 'history', sessionId: id });
  refreshSessions();
  sidebarEl.classList.remove('open');
}

function newChat() {
  switchSession('s-' + Date.now().toString(36));
  inputEl.focus();
}

$('#btn-new').addEventListener('click', newChat);
$('#btn-sidebar').addEventListener('click', () => sidebarEl.classList.toggle('open'));
const drawerClose = $('#drawer-close');
if (drawerClose) drawerClose.addEventListener('click', () => { drawer.hidden = true; });

/* ---------------- orbe ---------------- */
const PULSE = { idle: 0.04, thinking: 0.42, tool: 0.3, error: 0.12 };

setInterval(() => {
  const base = PULSE[state.orbState] ?? PULSE.idle;
  orb.setLevel(base + Math.random() * (base > 0.1 ? 0.4 : 0.03));
}, 130);

function setState(key) {
  const labels = {
    idle: 'En veille',
    thinking: 'Réflexion',
    tool: 'Exécution',
    error: 'Erreur',
  };
  state.orbState = key;
  stateLabel.textContent = labels[key] || labels.idle;
  orb.setState(key === 'tool' ? 'thinking' : (key === 'error' ? 'idle' : key));
}

/* ---------------- log ---------------- */
function scrollLog() { logEl.scrollTop = logEl.scrollHeight; }

function addMessage(role, text) {
  const div = document.createElement('div');
  div.className = 'msg ' + role;
  div.innerHTML =
    (role === 'assistant' ? '<span class="msg-avatar">J</span>' : '') +
    '<div class="msg-body"></div>';
  div.querySelector('.msg-body').textContent = text;
  logEl.appendChild(div);
  updateWelcome();
  scrollLog();
  return div;
}

function updateWelcome() {
  const w = $('#welcome');
  if (w) w.hidden = logEl.children.length > 0;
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
  a.body.innerHTML = renderRich(a.text);
  scrollLog();
}

function addToolChip(name, argsText, agent) {
  const div = document.createElement('div');
  div.className = 'tool-chip';
  div.innerHTML = '<span class="name">' + esc(name) + '</span><span>' + esc((agent || '').replace('agent', 'agent ')) + '</span><span class="res">en cours…</span><pre></pre>';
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
    connPill.textContent = 'connecté';
    connPill.className = 'pill pill-ok';
  },
  onClose: () => {
    connPill.textContent = 'déconnecté';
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
      updateWelcome();
      break;

    case 'user':
      addMessage('user', evt.text);
      break;

    case 'status':
      if (evt.state === 'thinking') { setState('thinking'); }
      else if (evt.state === 'idle') { state.busy = false; setState('idle'); }
      break;

    case 'model':
      modelPill.textContent = evt.model;
      modelPill.className = 'pill';
      break;

    case 'fallback':
      notice('Changement de modèle : ' + evt.from + ' → ' + evt.to + ' (' + evt.reason.slice(0, 60) + ')');
      break;

    case 'delta':
      appendDelta(evt.text);
      break;

    case 'route':
      notice('→ ' + evt.category + ' : ' + evt.model + ' (' + evt.reason + ')');
      break;

    case 'notice':
      notice(evt.text);
      break;

    case 'replace_text':
      if (state.currentAssistant) {
        state.currentAssistant.text = evt.text;
        state.currentAssistant.el.querySelector('.msg-body').innerHTML = renderRich(evt.text);
      }
      break;

    case 'tool_call':
      setState('tool');
      currentToolChip = addToolChip(evt.name, evt.args, evt.agent);
      try { currentToolChip.querySelector('pre').textContent = formatOutput(JSON.parse(evt.args || '{}')); }
      catch { currentToolChip.querySelector('pre').textContent = evt.args || ''; }
      currentToolChip.addEventListener('click', () => currentToolChip.classList.toggle('open'));
      break;

    case 'tool_result': {
      const chip = currentToolChip;
      if (chip) {
        chip.classList.add(evt.ok ? 'ok' : 'err');
        chip.querySelector('.res').textContent = evt.ok ? 'réussi' : (evt.denied ? 'refusé' : 'échec');
        chip.querySelector('pre').textContent += '\n\nRésultat :\n' + formatOutput(evt.output);
      }
      break;
    }

    case 'approval_request':
      showApproval(evt);
      break;

    case 'approval_timeout':
      if (state.pendingApproval && state.pendingApproval.id === evt.id) hideApproval();
      notice("La confirmation a expiré : l'action a été abandonnée.", 'danger');
      break;

    case 'done': {
      state.busy = false;
      btnStop.hidden = true;
      refreshSessions();
      if (evt.durationMs) {
        const parts = [];
        if (evt.firstTokenMs) parts.push('1er mot en ' + (evt.firstTokenMs / 1000).toFixed(1) + ' s');
        parts.push('total ' + (evt.durationMs / 1000).toFixed(1) + ' s');
        if (evt.toolsOffered) parts.push(evt.toolsOffered + ' outils proposés');
        if (evt.toolsUsed) parts.push(evt.toolsUsed + ' utilisé(s)');
        stateLabel.title = parts.join(' · ');
      }
      if (state.currentAssistant) state.currentAssistant.el.classList.remove('thinking');
      const finalText = (evt.text || (state.currentAssistant && state.currentAssistant.text) || '').trim();
      state.currentAssistant = null;
      state.lastAssistantText = finalText;
      setState('idle');
      break;
    }

    case 'pair':
      if (evt.phase === 'audit_done') notice('Audit terminé — verdict : ' + (evt.verdict === 'ok' ? 'aucune correction nécessaire' : 'corrections demandées'));
      else if (evt.message) notice('Binôme → ' + evt.message);
      break;

    case 'usage':
      if (evt.usage) notice('Réponse générée par ' + evt.model + ' — ' + (evt.usage.total_tokens || '?') + ' jetons');
      break;

    case 'sync':
      renderSync(evt);
      break;

    case 'sync_changed':
      notice(evt.message);
      break;

    case 'sync_error':
      renderSync({ ok: false, error: evt.message });
      notice('Synchronisation impossible : ' + humanError(evt.message), 'danger');
      break;

    case 'error':
      state.busy = false;
      btnStop.hidden = true;
      notice('Erreur : ' + humanError(evt.message), 'danger');
      setState('idle');
      break;

    case 'cancelled':
      state.busy = false;
      btnStop.hidden = true;
      notice('Réponse interrompue.');
      setState('idle');
      break;
  }
}

/* ---------------- sync ---------------- */
function renderSync(s) {
  if (!s) { syncPill.textContent = 'synchro'; syncPill.className = 'pill pill-dim'; return; }
  const time = s.at ? new Date(s.at).toLocaleTimeString().slice(0, 5) : null;
  if (s.ok === false) {
    syncPill.textContent = 'synchro échouée';
    syncPill.className = 'pill pill-err';
    syncPill.title = s.error || 'synchronisation impossible';
    return;
  }
  const marks = [];
  if (s.behind > 0) marks.push('\\u2193' + s.behind);
  if (s.ahead > 0) marks.push('\\u2191' + s.ahead);
  syncPill.textContent = marks.length ? 'synchro ' + marks.join(' ') : (time ? 'à jour · ' + time : 'synchro prête');
  syncPill.className = 'pill ' + (s.behind > 0 ? 'pill-dim' : 'pill-ok');
  syncPill.title = 'Dernière synchronisation : ' + time + (s.error ? ' — ' + s.error : '');
}

syncPill.addEventListener('click', async () => {
  syncPill.textContent = 'synchro…';
  syncPill.className = 'pill pill-dim';
  try {
    const res = await fetch('/api/sync', { method: 'POST' }).then((r) => r.json());
    renderSync(res);
    toast(res.ok ? (res.changed ? 'Nouveaux commits récupérés.' : 'Déjà à jour.') : 'Échec : ' + (res.error || '').slice(0, 80));
  } catch (err) {
    toast('Synchronisation impossible.');
  }
});

function renderModelPill() {
  const active = (state.models || []).filter((m) => m.enabled && m.hasKey);
  modelPill.textContent = active.length ? active[0].model : 'aucun modèle disponible';
  modelPill.className = active.length ? 'pill' : 'pill pill-err';
}

/* ---------------- chat ---------------- */
function sendChat(text) {
  const clean = String(text || '').trim();
  if (!clean) return;
  if (state.busy) { toast('Une réponse est déjà en cours…'); return; }
  state.busy = true;
  state.currentAssistant = null;
  setState('thinking');
  btnStop.hidden = false;
  socket.send({ type: 'chat', text: clean, sessionId: state.sessionId });
}

function autoGrow() {
  inputEl.style.height = 'auto';
  inputEl.style.height = Math.min(inputEl.scrollHeight, 200) + 'px';
}

inputEl.addEventListener('input', autoGrow);
inputEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    composerEl.requestSubmit ? composerEl.requestSubmit() : composerEl.dispatchEvent(new Event('submit', { cancelable: true }));
  }
});

composerEl.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = inputEl.value.trim();
  if (!text) return;
  inputEl.value = '';
  autoGrow();
  sendChat(text);
});

btnStop.addEventListener('click', () => {
  socket.send({ type: 'cancel' });
  btnStop.hidden = true;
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
  notice('Confirmation requise pour continuer.');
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
    if (!tutorialEl.hidden) closeTutorial();
    else if (!approvalEl.hidden) answerApproval(false);
    else if (!drawer.hidden) drawer.hidden = true;
  }
  if (e.key === 'Enter' && !approvalEl.hidden) {
    e.preventDefault();
    answerApproval(e.shiftKey ? false : true);
  }
  if (e.key === '/' && document.activeElement !== inputEl) {
    e.preventDefault();
    inputEl.focus();
  }
});

/* ---------------- choix de l'IA ---------------- */
let providersCache = [];

function providerCard(p) {
  const id = esc(p.id);
  const tier = p.tier === 'gratuit' ? '<span class="tag tag-free">gratuit</span>' : '<span class="tag">payant</span>';
  const state = p.hasKey ? '<span class="tag tag-ok">clé enregistrée</span>' : '<span class="tag">clé manquante</span>';
  const options = (p.models || []).map((m) =>
    '<option value="' + esc(m) + '"' + (m === p.currentModel ? ' selected' : '') + '>' + esc(m) + '</option>').join('');
  const keyRow = p.id === 'ollama'
    ? '<div class="v">Aucune clé. ' + (p.up ? 'Ollama répond.' : 'Ollama ne répond pas : lance « ollama serve ».') + '</div>'
    : '<input type="password" class="prov-key" id="key-' + id + '" placeholder="' + esc(p.keyLabel) + '" value="" />' +
      '<button class="ghost" data-save="' + id + '">Enregistrer</button>';

  return '<div class="prov' + (p.enabled ? ' prov-on' : '') + '" data-prov="' + id + '">' +
    '<div class="prov-head"><span class="prov-name">' + esc(p.label) + '</span>' + tier + state + '</div>' +
    '<div class="v">' + esc(p.hint) + '</div>' +
    '<div class="prov-row"><select class="prov-model" data-model-for="' + id + '">' + options + '</select></div>' +
    '<div class="prov-row">' + keyRow + '</div>' +
    '<div class="prov-row"><button class="primary" data-use="' + id + '">Utiliser ce modèle</button></div>' +
    '</div>';
}

async function renderProvidersPanel() {
  const panel = document.querySelector('[data-panel="ia"]');
  if (!panel) return;
  let data;
  try {
    data = await fetch('/api/providers').then((r) => r.json());
  } catch {
    panel.innerHTML = '<div class="v">Impossible de lire la liste des fournisseurs.</div>';
    return;
  }
  providersCache = data.providers || [];
  let routing = {};
  try { routing = await fetch('/api/routing').then((r) => r.json()); } catch { /* ignore */ }
  const routeSelect = (key, label) => {
    const opts = providersCache.map((p) =>
      '<option value="' + esc(p.id) + '"' + (routing[key] === p.id ? ' selected' : '') + '>' + esc(p.label) + (p.hasKey ? '' : ' (pas de clé)') + '</option>').join('');
    return '<div class="row"><span class="k">' + label + '</span><select class="perm-select" data-route="' + key + '" style="max-width:190px">' + opts + '</select></div>';
  };
  panel.innerHTML =
    '<div class="field"><label>ROUTAGE AUTOMATIQUE</label>' +
      routeSelect('general', 'Question simple') +
      routeSelect('hard', 'Réflexion') +
      routeSelect('code', 'Code et technique') +
      '<div class="v" style="margin-top:6px">Chaque catégorie part chez le fournisseur choisi ; si sa clé manque, JARVIS enchaîne sur les modèles actifs.</div>' +
    '</div>' +
    '<div class="field"><div class="v">Choisis l\'IA qui répond. Une seule est active à la fois ; JARVIS bascule sur les suivantes si elle ne répond pas.</div></div>' +
    '<div class="field"><button class="ghost" id="prov-guide">Revoir le guide</button></div>' +
    providersCache.map(providerCard).join('');

  panel.querySelector('#prov-guide').addEventListener('click', () => openTutorial(0));

  panel.querySelectorAll('[data-route]').forEach((sel) => {
    sel.addEventListener('change', async () => {
      const key = sel.getAttribute('data-route');
      const current = await fetch('/api/routing').then((r) => r.json());
      await fetch('/api/routing', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...current, [key]: sel.value }),
      });
      toast('Routage : ' + key + ' → ' + sel.value);
    });
  });

  panel.querySelectorAll('[data-save]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-save');
      const input = panel.querySelector('#key-' + id);
      const key = input ? input.value.trim() : '';
      await fetch('/api/providers/' + id + '/key', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ key }),
      });
      input.value = '';
      toast(key ? 'Clé enregistrée.' : 'Clé supprimée.');
      state.health = await fetch('/api/health').then((r) => r.json());
      renderModelPill();
      renderProvidersPanel();
    });
  });

  panel.querySelectorAll('[data-use]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-use');
      const select = panel.querySelector('[data-model-for="' + id + '"]');
      const provider = providersCache.find((p) => p.id === id);
      if (provider && !provider.hasKey) {
        toast("Enregistre d'abord une clé pour ce fournisseur.");
        return;
      }
      const res = await fetch('/api/providers/use', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ provider: id, model: select.value }),
      }).then((r) => r.json());
      if (res.error) return toast(res.error);
      state.health = await fetch('/api/health').then((r) => r.json());
      renderModelPill();
      toast('Modèle actif : ' + select.value);
      renderProvidersPanel();
    });
  });
}

/* ---------------- permissions ---------------- */
const PERM_LABELS = { allow: 'Autoriser', ask: 'Demander', deny: 'Interdire' };
const SELF_TOOLS = ['file_write', 'file_patch', 'file_move', 'file_delete', 'code_rollback', 'self_restart'];

async function renderPermissionsPanel() {
  const panel = document.querySelector('[data-panel="permissions"]');
  if (!panel) return;
  let data;
  try {
    data = await fetch('/api/permissions').then((r) => r.json());
  } catch {
    panel.innerHTML = '<div class="v">Permissions illisibles.</div>';
    return;
  }
  const tools = data.tools || [];
  const selfAll = SELF_TOOLS.every((n) => (tools.find((t) => t.name === n) || {}).mode === 'allow');

  const row = (t) => {
    const options = ['allow', 'ask', 'deny'].map((m) =>
      '<option value="' + m + '"' + (t.mode === m ? ' selected' : '') + '>' + PERM_LABELS[m] + '</option>').join('');
    return '<div class="perm-row">' +
      '<div class="perm-text"><span class="perm-name">' + esc(t.name) + '</span>' +
      '<span class="v">' + esc(t.description.slice(0, 90)) + '</span></div>' +
      '<select class="perm-select" data-perm="' + esc(t.name) + '">' + options + '</select></div>';
  };

  const sensitive = tools.filter((t) => t.sensitive);
  const others = tools.filter((t) => !t.sensitive);

  panel.innerHTML =
    '<div class="field"><div class="v">Définis ce que JARVIS peut faire sans te demander. « Demander » affiche une fenêtre de confirmation.</div></div>' +
    '<div class="row"><div><div class="k">JARVIS peut modifier ses propres fichiers</div>' +
      '<div class="v">écriture, déplacement, suppression et redémarrage du serveur</div></div>' +
      '<div class="switch' + (selfAll ? ' on' : '') + '" id="perm-self"><b></b></div></div>' +
    '<div class="field" style="margin-top:14px"><label>ACTIONS SENSIBLES</label>' + sensitive.map(row).join('') + '</div>' +
    '<div class="field"><label>AUTRES OUTILS</label>' + others.map(row).join('') + '</div>';

  const saveModes = async (patch) => {
    await saveSettings({ permissions: { ...((state.settings && state.settings.permissions) || {}), ...patch } });
    state.health = await fetch('/api/health').then((r) => r.json());
    renderPermissionsPanel();
  };

  panel.querySelector('#perm-self').addEventListener('click', async (e) => {
    const on = !e.currentTarget.classList.contains('on');
    e.currentTarget.classList.toggle('on', on);
    const patch = {};
    for (const n of SELF_TOOLS) patch[n] = on ? 'allow' : 'ask';
    await saveModes(patch);
    toast(on ? 'JARVIS peut modifier son code.' : 'JARVIS redemandera avant de toucher à son code.');
  });

  panel.querySelectorAll('[data-perm]').forEach((sel) => {
    sel.addEventListener('change', async () => {
      await saveModes({ [sel.getAttribute('data-perm')]: sel.value });
    });
  });
}

/* ---------------- tutoriel ---------------- */
const TUTORIAL = [
  {
    title: "Tu n'as aucune clé ? Commence par Ollama.",
    body: [
      'Ollama tourne déjà sur ton Mac : gratuit, sans limite, hors ligne.',
      'Dans le Terminal : ollama pull llama3.2 — puis reviens ici et choisis llama3.2 dans la liste.',
      "Clique « Utiliser ce modèle ». C'est tout, aucune inscription.",
    ],
  },
  {
    title: 'Tu as une clé (OpenAI, Claude, Gemini, DeepSeek, Kimi) ?',
    body: [
      'Clique sur le lien du fournisseur, crée une clé, copie-la.',
      'Colle-la dans le champ du fournisseur, puis « Enregistrer ».',
      "La clé reste sur ton disque, dans .jarvis/secrets.json. Elle n'est jamais envoyée ailleurs.",
    ],
  },
  {
    title: 'Vérifie que ça répond.',
    body: [
      'Clique « Utiliser ce modèle » sur le fournisseur choisi.',
      'La pastille en haut doit afficher son nom.',
      "Envoie un message dans le champ du bas. Si une réponse arrive, c'est branché.",
    ],
  },
];

let tutIndex = 0;

function openTutorial(index = 0) {
  tutIndex = Math.max(0, Math.min(TUTORIAL.length - 1, index));
  const step = TUTORIAL[tutIndex];
  $('#tut-step').textContent = step.title;
  $('#tut-list').innerHTML = step.body.map((t) => '<li>' + esc(t) + '</li>').join('');
  $('#tut-back').hidden = tutIndex === 0;
  $('#tut-next').textContent = tutIndex === TUTORIAL.length - 1 ? 'Terminer' : 'Suivant';
  tutorialEl.hidden = false;
}

function closeTutorial() {
  tutorialEl.hidden = true;
  try { localStorage.setItem('jarvis.tuto', '1'); } catch { /* ignore */ }
}

$('#tut-next').addEventListener('click', () => {
  if (tutIndex >= TUTORIAL.length - 1) closeTutorial();
  else openTutorial(tutIndex + 1);
});
$('#tut-back').addEventListener('click', () => openTutorial(tutIndex - 1));

/* ---------------- settings ---------------- */
async function loadSettings() {
  const s = await fetch('/api/settings').then((r) => r.json());
  state.settings = s;
  state.health = await fetch('/api/health').then((r) => r.json());
  renderSettingsPanel(s);
  renderAgentsPanel();
  renderToolsPanel();
  if (!state.health.ready) {
    notice("Aucun modèle n'est disponible. Ouvre Réglages pour en activer un, ou renseigne une clé API dans .env.", 'danger');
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

function renderSettingsPanel(s) {
  const perf = (s.perf && s.perf.profile) || 'balanced';
  const langs = [['fr-FR', 'Français'], ['en-US', 'English (US)'], ['en-GB', 'English (UK)'], ['es-ES', 'Español'], ['de-DE', 'Deutsch'], ['it-IT', 'Italiano']];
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
    '<div class="field"><label>LANGUE DES RÉPONSES</label><select id="s-lang">' + langOpts + '</select></div>' +
    '<div class="field"><label>PERFORMANCES</label><select id="s-perf">' +
      '<option value="fast"' + (perf === 'fast' ? ' selected' : '') + '>Rapide — 12 outils, réponses courtes</option>' +
      '<option value="balanced"' + (perf === 'balanced' ? ' selected' : '') + '>Équilibré — 20 outils</option>' +
      '<option value="power"' + (perf === 'power' ? ' selected' : '') + '>Puissant — tous les outils, réponses longues</option>' +
    '</select></div>' +
    '<div class="field"><label>PERSONNALITE</label><textarea id="s-personality">' + esc(s.personality) + '</textarea></div>' +
    '<div class="row"><div><div class="k">Gratuit uniquement</div><div class="v">ignore tous les modeles payants</div></div>' +
      '<div class="switch' + (s.freeOnly ? ' on' : '') + '" id="s-freeonly"><b></b></div></div>' +
    '<div class="row"><div><div class="k">Auto-approuver les actions sensibles</div><div class="v danger">risque : plus aucune confirmation</div></div>' +
      '<div class="switch' + (s.tools.autoApproveSensitive ? ' on' : '') + '" id="s-autoapprove"><b></b></div></div>' +
    '<div class="field"><label>MOD&Egrave;LE GRATUIT CLOUD</label><div id="s-free-box"><div class="v">detection...</div></div></div>' +
    '<div class="field"><label>MOD&Egrave;LE LOCAL (OLLAMA)</label><div id="s-ollama-box"><div class="v">detection...</div></div></div>' +
    '<div class="field" style="margin-top:18px"><label>MODELES</label>' + modelRows + '</div>' +
    '<div class="field"><label>FOURNISSEURS (.env)</label>' + provRows + '</div>';

  panel.querySelector('#s-perf').addEventListener('change', async (e) => {
    await saveSettings({ perf: { profile: e.target.value } });
    toast('Profil : ' + e.target.selectedOptions[0].textContent.split('—')[0].trim());
  });

  panel.querySelector('#s-lang').addEventListener('change', (e) => {
    state.settings.language = e.target.value;
    saveSettings({ language: e.target.value });
    toast('Langue des réponses : ' + e.target.value);
  });

  panel.querySelector('#s-personality').addEventListener('change', (e) => saveSettings({ personality: e.target.value }));
  panel.querySelector('#s-freeonly').addEventListener('click', async (e) => {
    const on = !e.currentTarget.classList.contains('on');
    e.currentTarget.classList.toggle('on', on);
    await saveSettings({ freeOnly: on });
    state.health = await fetch('/api/health').then((r) => r.json());
    renderModelPill();
    toast(on ? 'Seuls les modèles gratuits seront utilisés.' : 'Tous les modèles sont autorisés.');
  });

  panel.querySelector('#s-autoapprove').addEventListener('click', async (e) => {
    const on = !e.currentTarget.classList.contains('on');
    e.currentTarget.classList.toggle('on', on);
    await saveSettings({ tools: { autoApproveSensitive: on } });
    toast(on ? 'Attention : plus aucune confirmation ne sera demandée.' : 'Les confirmations sont réactivées.');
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
    toast('Modèle gratuit : ' + e.target.value);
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
    toast('Modèle local : ' + e.target.value);
  });

  box.querySelector('#s-ollama-on').addEventListener('click', async (e) => {
    const on = !e.currentTarget.classList.contains('on');
    e.currentTarget.classList.toggle('on', on);
    await saveOllama({ enabled: on });
    toast(on ? 'Ollama activé.' : 'Ollama désactivé.');
  });

  box.querySelector('#s-ollama-priority').addEventListener('click', async (e) => {
    const on = !e.currentTarget.classList.contains('on');
    e.currentTarget.classList.toggle('on', on);
    await saveOllama(on ? { role: 'primary', order: 0 } : { role: 'fallback', order: 9 });
    toast(on ? 'Ollama passe en priorité.' : 'Ordre par défaut rétabli.');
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
    if (!text) return toast("Écris d'abord une tâche.");
    if (state.busy) return toast('Une réponse est déjà en cours.');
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
async function renderToolsPanel() {
  const panel = document.querySelector('[data-panel="tools"]');
  const tools = (state.health && state.health.tools) || [];
  let mcp = { servers: [] };
  try { mcp = await fetch('/api/mcp').then((r) => r.json()); } catch { /* ignore */ }

  const servers = (mcp.servers || []).map((sv) =>
    '<div class="row"><div style="flex:1;min-width:0">' +
      '<div class="k">' + esc(sv.name) + ' <span class="tag' + (sv.connected ? ' tag-ok' : '') + '">' + (sv.connected ? sv.tools + ' outils' : (sv.enabled ? 'non connecté' : 'désactivé')) + '</span></div>' +
      '<div class="v" style="word-break:break-all">' + esc(sv.command) + '</div>' +
      (sv.error ? '<div class="v danger">' + esc(sv.error) + '</div>' : '') +
      (sv.note ? '<div class="v">' + esc(sv.note) + '</div>' : '') +
    '</div>' +
    '<div class="switch' + (sv.enabled ? ' on' : '') + '" data-mcp="' + esc(sv.name) + '"><b></b></div></div>').join('');

  panel.innerHTML =
    '<div class="field"><label>SERVEURS MCP</label>' + servers +
      '<div class="v" style="margin-top:8px">Fichier : ' + esc(mcp.configFile || '') + '</div>' +
      '<div class="v">Roblox : plugin Studio + Allow HTTP Requests. Unity : paquet MCP for Unity. Unreal : plugin EngineWire.</div>' +
      '<div class="row" style="border:none"><button class="ghost" id="mcp-reload">Reconnecter</button></div>' +
    '</div>' +
    '<div class="field"><label>OUTILS (' + tools.length + ')</label>' + (tools.map((t) =>
      '<div class="row"><span class="k">' + esc(t.name) + '</span><span class="v ' + (t.sensitive ? 'danger' : '') + '">' + (t.sensitive ? 'confirmation' : 'libre') + '</span></div>'
    ).join('') || '<div class="v">aucun outil</div>') + '</div>';

  panel.querySelectorAll('[data-mcp]').forEach((el) => {
    el.addEventListener('click', async () => {
      const name = el.getAttribute('data-mcp');
      const on = !el.classList.contains('on');
      el.classList.toggle('on', on);
      toast(on ? 'Connexion à ' + name + '…' : name + ' désactivé');
      await fetch('/api/mcp/server', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name, enabled: on }),
      });
      state.health = await fetch('/api/health').then((r) => r.json());
      renderToolsPanel();
    });
  });

  const reload = panel.querySelector('#mcp-reload');
  if (reload) reload.addEventListener('click', async () => {
    toast('Reconnexion…');
    await fetch('/api/mcp/reload', { method: 'POST' });
    state.health = await fetch('/api/health').then((r) => r.json());
    renderToolsPanel();
  });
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
btnIa.addEventListener('click', () => toggleDrawer('ia'));
btnAgents.addEventListener('click', () => toggleDrawer('agents'));

/* ---------------- boot ---------------- */
fetch('/api/sync').then((r) => r.json()).then(renderSync).catch(() => {});

loadSettings().then(() => {
  updateWelcome();
  refreshSessions();
  renderProvidersPanel();
  renderPermissionsPanel();
  try {
    if (!localStorage.getItem('jarvis.tuto')) setTimeout(() => openTutorial(0), 900);
  } catch { /* ignore */ }

  setState('idle');
  inputEl.focus();
});
