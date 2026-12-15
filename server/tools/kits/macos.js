import { tool, sh, osa, asStr, S, N } from './helpers.js';

/** Applications, fenêtres, musique, notes, calendrier, rappels, contacts. */
export const MACOS_TOOLS = [
  tool('frontmost_app', 'Application actuellement au premier plan.', {}, async () => ({ app: (await osa('tell application "System Events" to get name of first application process whose frontmost is true')).output })),
  tool('windows_list', 'Fenêtres ouvertes de l application au premier plan.', {}, async () => ({
    windows: (await osa('tell application "System Events" to get name of every window of (first application process whose frontmost is true)')).output,
  })),
  tool('app_focus', 'Met une application au premier plan.', { name: S('Nom de l application') }, async ({ name }) => {
    const r = await osa('tell application ' + asStr(name) + ' to activate');
    return r.ok ? { focused: name } : { error: r.output };
  }, { required: ['name'] }),
  tool('app_hide', 'Masque une application.', { name: S('Nom de l application') }, async ({ name }) => {
    const r = await osa('tell application "System Events" to set visible of process ' + asStr(name) + ' to false');
    return { hidden: r.ok, name };
  }, { required: ['name'] }),
  tool('app_launch', 'Lance une application (sans ouvrir de fenêtre si elle est déjà ouverte).', { name: S('Nom de l application') }, async ({ name }) => {
    const r = await sh('open -g -a ' + JSON.stringify(String(name)));
    return { launched: r.ok, name, error: r.ok ? undefined : r.output };
  }, { required: ['name'] }),
  tool('app_recent', 'Applications utilisées récemment.', {}, async () => {
    const r = await sh('ls -t ~/Library/Application\\ Support/com.apple.sharedfilelist/*.sfl* 2>/dev/null | head -1');
    return { paths: r.output };
  }),
  tool('window_minimize_all', 'Réduit toutes les fenêtres de l application active.', {}, async () => {
    const r = await osa('tell application "System Events" to keystroke "m" using {command down, option down}');
    return { ok: r.ok };
  }),
  tool('show_desktop', 'Affiche le bureau (masque les fenêtres).', {}, async () => {
    const r = await osa('tell application "System Events" to key code 103');
    return { ok: r.ok };
  }),
  tool('mission_control', 'Ouvre Mission Control.', {}, async () => {
    const r = await osa('tell application "System Events" to key code 126 using {control down}');
    return { ok: r.ok };
  }),
  tool('finder_open_folder', 'Ouvre un dossier dans le Finder.', { path: S('Chemin') }, async ({ path: p }) => {
    const r = await sh('open ' + JSON.stringify(String(p)));
    return { opened: p, ok: r.ok };
  }, { required: ['path'] }),
  tool('finder_reveal', 'Révèle un fichier dans le Finder.', { path: S('Chemin complet') }, async ({ path: p }) => {
    const r = await sh('open -R ' + JSON.stringify(String(p)));
    return { revealed: p, ok: r.ok };
  }, { required: ['path'] }),
  tool('finder_selection', 'Fichiers sélectionnés dans le Finder.', {}, async () => {
    const r = await osa('tell application "Finder" to get POSIX path of (get selection as alias list)');
    return { selection: r.output };
  }),
  tool('finder_new_folder', 'Crée un dossier.', { path: S('Chemin du dossier') }, async ({ path: p }) => {
    const r = await sh('mkdir -p ' + JSON.stringify(String(p)));
    return { created: p, ok: r.ok };
  }, { sensitive: true, required: ['path'] }),
  tool('open_in_vscode', 'Ouvre un fichier ou dossier dans VS Code.', { path: S('Chemin') }, async ({ path: p }) => {
    const r = await sh('code ' + JSON.stringify(String(p)));
    return { opened: p, ok: r.ok };
  }, { required: ['path'] }),
  tool('music_play_pause', 'Lecture ou pause de Musique / Spotify.', {}, async () => {
    const r = await osa('tell application "System Events" to key code 16');
    return { ok: r.ok };
  }),
  tool('music_next', 'Piste suivante.', {}, async () => {
    const r = await osa('tell application "System Events" to key code 17');
    return { ok: r.ok };
  }),
  tool('music_previous', 'Piste précédente.', {}, async () => {
    const r = await osa('tell application "System Events" to key code 18');
    return { ok: r.ok };
  }),
  tool('music_current', 'Titre en cours de lecture.', {}, async () => {
    const r = await osa('tell application "Music" to if player state is playing then get (name of current track) & " — " & (artist of current track) else "rien en cours"');
    return { track: r.ok ? r.output : 'Musique non disponible' };
  }),
  tool('music_play_song', 'Cherche et joue un morceau dans Musique.', { query: S('Titre ou artiste') }, async ({ query }) => {
    const r = await osa('tell application "Music" to play (first track whose name contains ' + asStr(query) + ')');
    return { ok: r.ok, query, error: r.ok ? undefined : r.output };
  }, { sensitive: true, required: ['query'] }),
  tool('spotify_current', 'Morceau en cours sur Spotify.', {}, async () => {
    const r = await osa('tell application "Spotify" to if player state is playing then get (name of current track) & " — " & (artist of current track) else "rien en cours"');
    return { track: r.ok ? r.output : 'Spotify non lancé' };
  }),
  tool('spotify_play', 'Recherche et lance sur Spotify.', { query: S('Titre ou artiste') }, async ({ query }) => {
    const r = await osa('tell application "Spotify" to play track ' + asStr('spotify:search:' + query));
    return { ok: r.ok, query };
  }, { sensitive: true, required: ['query'] }),
  tool('calendar_today', 'Événements du jour.', {}, async () => {
    const r = await osa('set startD to (current date) - (current time) of (current date) to (current date)\ntell application "Calendar" to get summary of every event of every calendar whose start date is greater than startD and start date is less than (startD + 86400)');
    return { events: r.output || 'aucun' };
  }),
  tool('calendar_upcoming', 'Événements des prochains jours.', { days: N('Nombre de jours (défaut 7)') }, async ({ days }) => {
    const d = Math.min(Number(days) || 7, 30);
    const script = 'set startD to current date\ntell application "Calendar"\n set out to ""\n repeat with c in calendars\n  repeat with e in (get events of c whose start date > startD and start date < (startD + ' + (d * 86400) + '))\n   set out to out & (start date of e as string) & " — " & (summary of e) & linefeed\n  end repeat\n end repeat\n return out\nend tell';
    const r = await osa(script, { timeout: 25000 });
    return { days: d, events: r.output || 'aucun' };
  }),
  tool('reminder_add', 'Ajoute un rappel.', { text: S('Intitulé'), due: S('Échéance optionnelle, ex: 2026-12-20 09:00') }, async ({ text, due }) => {
    const datePart = due ? ' set due date of theReminder to (date ' + asStr(due) + ')' : '';
    const script = 'tell application "Reminders"\n set l to default list\n set theReminder to make new reminder at end of reminders of l with properties {name:' + asStr(text) + '}' + datePart + '\n return name of theReminder\nend tell';
    const r = await osa(script);
    return { added: r.ok, text, error: r.ok ? undefined : r.output };
  }, { required: ['text'] }),
  tool('reminders_today', 'Rappels du jour.', {}, async () => {
    const r = await osa('tell application "Reminders" to get name of (reminders whose completed is false)');
    return { reminders: r.output || 'aucun' };
  }),
  tool('note_add', 'Crée une note dans l application Notes.', { title: S('Titre'), body: S('Contenu') }, async ({ title, body }) => {
    const html = '<h1>' + String(title || 'Note') + '</h1>' + String(body || '').split('\n').map((l) => '<p>' + l + '</p>').join('');
    const script = 'tell application "Notes" to make new note at folder "Notes" with properties {name:' + asStr(title || 'Note') + ', body:' + asStr(html) + '}';
    const r = await osa(script);
    return { ok: r.ok, title, error: r.ok ? undefined : r.output };
  }, { sensitive: true, required: ['title'] }),
  tool('notes_search', 'Cherche dans les notes.', { query: S('Texte à chercher') }, async ({ query }) => {
    const r = await osa('tell application "Notes" to get name of (notes whose body contains ' + asStr(query) + ')', { timeout: 25000 });
    return { notes: r.output || 'aucune' };
  }, { required: ['query'] }),
  tool('contacts_search', 'Cherche un contact.', { name: S('Nom') }, async ({ name }) => {
    const r = await osa('tell application "Contacts" to get value of (find people whose name contains ' + asStr(name) + ')', { timeout: 25000 });
    return { contacts: r.output || 'aucun' };
  }, { required: ['name'] }),
  tool('mail_unread', 'Nombre de messages non lus.', {}, async () => {
    const r = await osa('tell application "Mail" to get unread count of inbox');
    return { unread: r.ok ? Number(r.output) : 'Mail non accessible' };
  }),
  tool('screenshot_window', 'Capture la fenêtre active.', { file: S('Chemin de sortie (optionnel)') }, async ({ file }) => {
    const out = file || '/tmp/jarvis-window-' + Date.now() + '.png';
    const r = await sh('screencapture -o -l $(osascript -e "tell app \\"System Events\\" to get id of first window of (first process whose frontmost is true)") ' + JSON.stringify(out) + ' 2>/dev/null || screencapture -o -w ' + JSON.stringify(out), { timeout: 15000 });
    return { file: out, ok: r.ok };
  }),
  tool('screenshot_region', 'Capture une zone de l écran.', { x: N('X'), y: N('Y'), width: N('Largeur'), height: N('Hauteur'), file: S('Sortie (optionnel)') }, async ({ x, y, width, height, file }) => {
    const out = file || '/tmp/jarvis-region-' + Date.now() + '.png';
    const rect = [x || 0, y || 0, width || 800, height || 600].join(',');
    const r = await sh('screencapture -x -R' + rect + ' ' + JSON.stringify(out), { timeout: 15000 });
    return { file: out, ok: r.ok };
  }),
  tool('notification_sound', 'Joue un son système.', { name: S('Nom du son, ex: Glass, Ping, Submarine') }, async ({ name }) => {
    const r = await sh('afplay /System/Library/Sounds/' + String(name || 'Glass').replace(/[^\w]/g, '') + '.aiff');
    return { played: r.ok, sound: name };
  }),
  tool('display_sleep_after', 'Règle la mise en veille de l écran (minutes).', { minutes: N('Minutes') }, async ({ minutes }) => {
    const m = Math.max(1, Number(minutes) || 10);
    const r = await sh('pmset displaysleep ' + m + ' 2>&1');
    return { minutes: m, ok: r.ok, output: r.output };
  }, { sensitive: true, required: ['minutes'] }),
];
