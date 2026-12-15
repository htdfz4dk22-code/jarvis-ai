import { tool, sh, osa, S, N } from './helpers.js';

/** Outils système macOS : informations, réseau, énergie, processus, fichiers système. */
export const SYSTEM_TOOLS = [
  tool('sysinfo', 'Résumé de la machine : modèle, puce, mémoire, macOS, uptime.', {}, async () => {
    const a = await sh('system_profiler SPHardwareDataType 2>/dev/null | grep -E "Model Name|Model Identifier|Chip|Memory|Serial" | sed "s/^ *//"');
    const b = await sh('sw_vers -productVersion; uptime');
    return { hardware: a.output, system: b.output };
  }),
  tool('battery', 'État de la batterie : niveau, charge, cycles.', {}, async () => {
    const r = await sh('pmset -g batt; system_profiler SPPowerDataType 2>/dev/null | grep -E "Cycle Count|Condition|Maximum Capacity" | sed "s/^ *//"');
    return { battery: r.output };
  }),
  tool('cpu_usage', 'Charge CPU instantanée par processus (top 5).', {}, async () => {
    const r = await sh('ps -Ao %cpu,comm -r | head -6');
    return { top_cpu: r.output };
  }),
  tool('memory_usage', 'Mémoire utilisée et pression mémoire.', {}, async () => {
    const r = await sh('vm_stat | head -8; memory_pressure 2>/dev/null | tail -1');
    return { memory: r.output };
  }),
  tool('disk_usage', 'Espace disque par volume.', {}, async () => {
    const r = await sh('df -h / /System/Volumes/Data 2>/dev/null');
    return { disk: r.output };
  }),
  tool('uptime', 'Depuis combien de temps la machine est allumée.', {}, async () => ({ uptime: (await sh('uptime')).output })),
  tool('hostname', 'Nom de la machine et adresse locale.', {}, async () => ({ host: (await sh('hostname; ipconfig getifaddr en0 || ipconfig getifaddr en1')).output })),
  tool('whoami', 'Utilisateur courant et dossier personnel.', {}, async () => ({ user: (await sh('whoami; echo $HOME')).output })),
  tool('os_version', 'Version de macOS installée.', {}, async () => ({ version: (await sh('sw_vers')).output })),
  tool('process_list', 'Processus en cours, filtrable par nom.', { filter: S('Nom à chercher (optionnel)') }, async ({ filter }) => {
    const r = await sh(filter ? 'ps -Ao pid,comm | grep -i "' + filter.replace(/[^\w .-]/g, '') + '" | head -30' : 'ps -Ao pid,%cpu,%mem,comm -r | head -25');
    return { processes: r.output };
  }),
  tool('process_kill', 'Tue un processus par son PID ou son nom.', { target: S('PID ou nom du processus') }, async ({ target }) => {
    const isPid = /^\d+$/.test(String(target).trim());
    const r = await sh(isPid ? 'kill ' + target : 'pkill -f ' + JSON.stringify(String(target)));
    return { killed: r.ok, output: r.output };
  }, { sensitive: true, required: ['target'] }),
  tool('port_list', 'Ports en écoute sur la machine.', {}, async () => ({ ports: (await sh('lsof -nP -iTCP -sTCP:LISTEN | awk \'{print $1, $2, $9}\' | tail -40')).output })),
  tool('network_interfaces', 'Interfaces réseau, adresses IP et adresse MAC.', {}, async () => ({ interfaces: (await sh('ifconfig | grep -E "^[a-z0-9]+:|inet " | head -40')).output })),
  tool('wifi_info', 'Réseau Wi-Fi actuel : SSID, canal, débit.', {}, async () => {
    const r = await sh('networksetup -getairportnetwork en0 2>/dev/null; system_profiler SPAirPortDataType 2>/dev/null | grep -A3 "Current Network" | head -6');
    return { wifi: r.output };
  }),
  tool('bluetooth_list', 'Appareils Bluetooth appairés et connectés.', {}, async () => {
    const r = await sh('system_profiler SPBluetoothDataType 2>/dev/null | grep -E "Connected|Not Connected|Address" | head -25');
    return { bluetooth: r.output };
  }),
  tool('usb_devices', 'Périphériques USB branchés.', {}, async () => ({ usb: (await sh('system_profiler SPUSBDataType 2>/dev/null | grep -E "^ {4}[A-Za-z]|Product ID|Manufacturer" | head -30')).output })),
  tool('displays_info', 'Écrans connectés et leur résolution.', {}, async () => ({ displays: (await sh('system_profiler SPDisplaysDataType 2>/dev/null | grep -E "Resolution|Display Type|Main Display" | head -12')).output })),
  tool('locale_info', 'Langue, région, fuseau horaire et format de date.', {}, async () => ({ locale: (await sh('defaults read -g AppleLocale 2>/dev/null; defaults read -g AppleLanguages 2>/dev/null | head -5; date +%Z')).output })),
  tool('public_ip', 'Adresse IP publique de la connexion.', {}, async () => {
    const r = await sh('curl -s --max-time 6 https://api.ipify.org');
    return { ip: r.output || 'indisponible' };
  }),
  tool('local_ip', 'Adresses IP locales de la machine.', {}, async () => ({ ip: (await sh('ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || ifconfig | grep "inet " | grep -v 127.0.0.1 | head -3')).output })),
  tool('dns_lookup', 'Résout un nom de domaine en adresses IP.', { domain: S('Nom de domaine') }, async ({ domain }) => {
    const r = await sh('dig +short ' + JSON.stringify(String(domain)) + ' A 2>/dev/null || nslookup ' + JSON.stringify(String(domain)));
    return { domain, addresses: r.output };
  }, { required: ['domain'] }),
  tool('ping', 'Teste la joignabilité d une machine (4 paquets).', { host: S('Hôte ou IP') }, async ({ host }) => {
    const r = await sh('ping -c 4 -W 2000 ' + JSON.stringify(String(host)), { timeout: 15000 });
    return { host, output: r.output.split('\n').slice(-6).join('\n') };
  }, { required: ['host'] }),
  tool('ssl_certificate', 'Date d expiration du certificat TLS d un site.', { host: S('Domaine, ex: github.com') }, async ({ host }) => {
    const r = await sh('echo | openssl s_client -servername ' + JSON.stringify(String(host)) + ' -connect ' + JSON.stringify(String(host)) + ':443 2>/dev/null | openssl x509 -noout -dates -issuer -subject');
    return { host, certificate: r.output };
  }, { required: ['host'] }),
  tool('network_speed_test', 'Débit de téléchargement estimé (fichier de 10 Mo).', {}, async () => {
    const r = await sh('curl -s -o /dev/null -w "%{speed_download} %{time_total}" --max-time 20 https://speed.cloudflare.com/__down?bytes=10000000', { timeout: 25000 });
    const [bps, secs] = r.output.split(' ');
    return { mbps: Math.round((Number(bps) * 8) / 1e6 * 10) / 10, seconds: Number(secs) };
  }),
  tool('volume_get', 'Volume de sortie actuel.', {}, async () => ({ volume: (await osa('output volume of (get volume settings)')).output })),
  tool('volume_mute', 'Coupe ou rétablit le son.', { mute: S('on ou off') }, async ({ mute }) => {
    const on = String(mute).toLowerCase() !== 'off';
    await osa('set volume output muted ' + (on ? 'true' : 'false'));
    return { muted: on };
  }, { required: ['mute'] }),
  tool('dark_mode', 'Lit ou règle le mode sombre système.', { mode: S('dark, light ou vide pour lire') }, async ({ mode }) => {
    if (!mode) {
      const r = await sh('defaults read -g AppleInterfaceStyle 2>/dev/null');
      return { mode: r.output === 'Dark' ? 'dark' : 'light' };
    }
    const want = String(mode).toLowerCase() === 'dark';
    await osa('tell application "System Events" to tell appearance preferences to set dark mode to ' + (want ? 'true' : 'false'));
    return { mode: want ? 'dark' : 'light' };
  }),
  tool('wallpaper_set', 'Change le fond d écran.', { image: S('Chemin de l image') }, async ({ image }) => {
    const r = await osa('tell application "System Events" to tell every desktop to set picture to ' + JSON.stringify(String(image)));
    return { ok: r.ok, image };
  }, { sensitive: true, required: ['image'] }),
  tool('lock_screen', 'Verrouille la session.', {}, async () => {
    await osa('tell application "System Events" to keystroke "q" using {command down, control down}');
    return { locked: true };
  }),
  tool('sleep_display', 'Éteint l écran sans mettre la machine en veille.', {}, async () => ({ ok: (await sh('pmset displaysleepnow')).ok })),
  tool('sleep_system', 'Met la machine en veille.', {}, async () => ({ ok: (await sh('pmset sleepnow')).ok }), { sensitive: true }),
  tool('screensaver_start', 'Lance l économiseur d écran.', {}, async () => ({ ok: (await sh('open -a ScreenSaverEngine')).ok })),
  tool('trash_size', 'Taille de la corbeille.', {}, async () => ({ size: (await sh('du -sh ~/.Trash 2>/dev/null | cut -f1')).output })),
  tool('empty_trash', 'Vide la corbeille.', {}, async () => {
    const r = await sh('rm -rf ~/.Trash/* 2>/dev/null; echo vide');
    return { emptied: r.ok };
  }, { sensitive: true }),
  tool('recent_files', 'Derniers fichiers modifiés dans Téléchargements.', { count: N('Nombre (défaut 10)') }, async ({ count }) => {
    const n = Math.min(Number(count) || 10, 50);
    return { files: (await sh('ls -t ~/Downloads | head -' + n)).output };
  }),
  tool('env_var', 'Lit une variable d environnement.', { name: S('Nom de la variable') }, async ({ name }) => {
    const key = String(name || '').toUpperCase().replace(/[^A-Z0-9_]/g, '');
    return { name: key, value: process.env[key] || null };
  }, { required: ['name'] }),
  tool('find_files', 'Cherche des fichiers par nom dans le dossier personnel.', { name: S('Motif, ex *.pdf'), folder: S('Dossier (défaut maison)'), limit: N('Limite') }, async ({ name, folder, limit }) => {
    const dir = folder ? String(folder) : '$HOME';
    const n = Math.min(Number(limit) || 20, 100);
    const r = await sh('find ' + dir + ' -maxdepth 4 -iname ' + JSON.stringify('*' + String(name || '') + '*') + ' -not -path "*/Library/*" 2>/dev/null | head -' + n);
    return { matches: r.output.split('\n').filter(Boolean) };
  }, { required: ['name'] }),
  tool('disk_biggest_folders', 'Dossiers les plus volumineux du dossier personnel.', {}, async () => {
    const r = await sh('du -sh ~/Documents ~/Downloads ~/Desktop ~/Pictures ~/Movies ~/Music ~/Projects 2>/dev/null | sort -rh | head -8', { timeout: 30000 });
    return { folders: r.output };
  }),
  tool('bluetooth_power', 'Allume ou éteint le Bluetooth.', { on: S('on ou off') }, async ({ on }) => {
    const want = String(on).toLowerCase() !== 'off';
    const r = await sh('blueutil --power ' + (want ? 1 : 0));
    return r.ok ? { bluetooth: want ? 'on' : 'off' } : { error: 'blueutil absent (brew install blueutil)' };
  }, { sensitive: true, required: ['on'] }),
  tool('wifi_power', 'Allume ou éteint le Wi-Fi.', { on: S('on ou off') }, async ({ on }) => {
    const want = String(on).toLowerCase() !== 'off';
    const r = await sh('networksetup -setairportpower en0 ' + (want ? 'on' : 'off'));
    return { wifi: want ? 'on' : 'off', ok: r.ok };
  }, { sensitive: true, required: ['on'] }),
];
