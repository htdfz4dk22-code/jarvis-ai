import { tool, sh, osa, S, N, B } from './helpers.js';

/* ------------------------------------------------------------------ */
/*  Blender                                                            */
/* ------------------------------------------------------------------ */

const BLENDER_PATHS = [
  '/Applications/Blender.app/Contents/MacOS/Blender',
  '/Applications/Blender.app/Contents/MacOS/blender',
];

async function blenderBin() {
  for (const p of BLENDER_PATHS) {
    const r = await sh('test -x ' + JSON.stringify(p) + ' && echo ' + JSON.stringify(p));
    if (r.ok && r.output) return p;
  }
  const which = await sh('command -v blender');
  return which.ok && which.output ? which.output : null;
}

async function runBlender(script, { file, timeout = 120000 } = {}) {
  const bin = await blenderBin();
  if (!bin) return { ok: false, error: 'Blender non installé (blender.org ou brew install --cask blender)' };
  const tmp = '/tmp/jarvis-blender-' + Date.now() + '.py';
  await sh('cat > ' + JSON.stringify(tmp) + " <<'JARVISPY'\n" + script + '\nJARVISPY');
  const args = [bin, '-b', ...(file ? [JSON.stringify(file)] : []), '--python', tmp].join(' ');
  return sh(args, { timeout });
}

export const BLENDER_TOOLS = [
  tool('blender_version', 'Version de Blender installée sur la machine.', {}, async () => {
    const bin = await blenderBin();
    if (!bin) return { installed: false, hint: 'brew install --cask blender' };
    const r = await sh(JSON.stringify(bin) + ' --version | head -3');
    return { installed: true, path: bin, version: r.output };
  }),
  tool('blender_open', 'Ouvre un fichier .blend dans Blender.', { file: S('Chemin du .blend') }, async ({ file }) => {
    const bin = await blenderBin();
    if (!bin) return { error: 'Blender non installé' };
    const r = await sh('open -a Blender ' + JSON.stringify(String(file)));
    return { opened: file, ok: r.ok };
  }, { required: ['file'] }),
  tool('blender_scene_info', 'Inspecte un fichier .blend : objets, matériaux, moteur de rendu, caméras, lumières.', { file: S('Chemin du .blend') }, async ({ file }) => {
    const script = [
      'import bpy, json',
      'data = {',
      '  "file": bpy.data.filepath,',
      '  "engine": bpy.context.scene.render.engine,',
      '  "objects": [(o.name, o.type) for o in bpy.data.objects][:80],',
      '  "materials": [m.name for m in bpy.data.materials][:60],',
      '  "cameras": [c.name for c in bpy.data.cameras],',
      '  "lights": len([o for o in bpy.data.objects if o.type == "LIGHT"]),',
      '  "collections": [c.name for c in bpy.data.collections][:30],',
      '}',
      'print("JARVIS_JSON:" + json.dumps(data))',
    ].join('\n');
    const r = await runBlender(script, { file: String(file) });
    if (!r.ok) return { error: r.output.slice(0, 400) };
    const line = (r.output.match(/JARVIS_JSON:(.*)/) || [])[1];
    return line ? JSON.parse(line) : { error: 'lecture impossible', output: r.output.slice(0, 400) };
  }, { required: ['file'] }),
  tool('blender_run_script', 'Exécute un script Python bpy dans Blender en arrière-plan.', { code: S('Code bpy') }, async ({ code }) => {
    const r = await runBlender(String(code));
    return { ok: r.ok, output: r.output.slice(-3000) };
  }, { sensitive: true, required: ['code'] }),
  tool('blender_render', 'Rend un .blend en image PNG.', { file: S('Fichier .blend'), output: S('Image de sortie'), samples: N('Échantillons') }, async ({ file, output, samples }) => {
    const out = output || '/tmp/blender-render-' + Date.now() + '.png';
    const script = [
      'import bpy',
      'bpy.context.scene.render.filepath = ' + JSON.stringify(String(out)),
      'bpy.context.scene.render.image_settings.file_format = "PNG"',
      samples ? 'bpy.context.scene.cycles.samples = ' + Number(samples) : '',
      'bpy.ops.render.render(write_still=True)',
      'print("RENDU_OK")',
    ].join('\n');
    const r = await runBlender(script, { file: String(file), timeout: 600000 });
    return { ok: r.ok && r.output.includes('RENDU_OK'), file: out, output: r.output.slice(-800) };
  }, { sensitive: true, required: ['file'] }),
  tool('blender_install_addon', 'Installe une extension Blender (.zip ou dossier).', { path: S('Chemin du .zip') }, async ({ path: p }) => {
    const script = 'import bpy\nbpy.ops.preferences.addon_install(filepath=' + JSON.stringify(String(p)) + ')\nbpy.ops.wm.save_userpref()\nprint("ADDON_OK")';
    const r = await runBlender(script);
    return { ok: r.output.includes('ADDON_OK'), output: r.output.slice(-600) };
  }, { sensitive: true, required: ['path'] }),
];

/* ------------------------------------------------------------------ */
/*  Unity                                                              */
/* ------------------------------------------------------------------ */

async function unityEditors() {
  const r = await sh('ls -d /Applications/Unity/Hub/Editor/*/Unity.app/Contents/MacOS/Unity 2>/dev/null');
  return r.ok && r.output ? r.output.split('\n').filter(Boolean) : [];
}

export const UNITY_TOOLS = [
  tool('unity_versions', 'Éditeurs Unity installés sur la machine.', {}, async () => {
    const editors = await unityEditors();
    return editors.length
      ? { installed: true, editors: editors.map((e) => ({ path: e, version: (e.match(/Editor\/([^/]+)\//) || [])[1] || '?' })) }
      : { installed: false, hint: 'Unity Hub → Installs (ou brew install --cask unity-hub)' };
  }),
  tool('unity_open_project', 'Ouvre un projet Unity dans l éditeur.', { project: S('Dossier du projet (contient Assets/)') }, async ({ project }) => {
    const r = await sh('open -a Unity ' + JSON.stringify(String(project)) + ' || open -a "Unity Hub" ' + JSON.stringify(String(project)));
    return { opened: project, ok: r.ok };
  }, { required: ['project'] }),
  tool('unity_project_info', 'Lit les informations d un projet Unity : version, packages, scènes, scripts.', { project: S('Dossier du projet') }, async ({ project }) => {
    const base = String(project);
    const version = await sh('cat ' + JSON.stringify(base + '/ProjectSettings/ProjectVersion.txt') + ' 2>/dev/null');
    const manifest = await sh('cat ' + JSON.stringify(base + '/Packages/manifest.json') + ' 2>/dev/null');
    const scripts = await sh('find ' + JSON.stringify(base + '/Assets') + ' -name "*.cs" -maxdepth 4 2>/dev/null | head -40');
    let deps = null;
    try { deps = Object.keys(JSON.parse(manifest.output).dependencies || {}); } catch { /* ignore */ }
    return { version: version.output, packages: deps, scripts: scripts.output.split('\n').filter(Boolean), ok: !!version.output };
  }, { required: ['project'] }),
  tool('unity_run_tests', 'Lance les tests Unity en mode batch et renvoie le résultat.', { project: S('Dossier du projet'), platform: S('EditMode ou PlayMode') }, async ({ project, platform }) => {
    const editors = await unityEditors();
    if (!editors.length) return { error: 'aucun éditeur Unity installé' };
    const mode = String(platform).toLowerCase() === 'playmode' ? 'PlayMode' : 'EditMode';
    const cmd = JSON.stringify(editors[0]) + ' -batchmode -quit -projectPath ' + JSON.stringify(String(project)) + ' -runTests -testPlatform ' + mode + ' -logFile /tmp/jarvis-unity-test.log';
    const r = await sh(cmd, { timeout: 600000 });
    const log = await sh('tail -40 /tmp/jarvis-unity-test.log');
    return { ok: r.ok, exitCode: r.ok, mode, log: log.output };
  }, { sensitive: true, required: ['project'] }),
  tool('unity_build', 'Compile un projet Unity en mode batch (BuildPipeline.BuildPlayer).', { project: S('Dossier du projet'), executeMethod: S('Méthode statique de build, ex: BuildScript.Build') }, async ({ project, executeMethod }) => {
    const editors = await unityEditors();
    if (!editors.length) return { error: 'aucun éditeur Unity installé' };
    const cmd = JSON.stringify(editors[0]) + ' -batchmode -quit -projectPath ' + JSON.stringify(String(project)) + ' -executeMethod ' + String(executeMethod || 'BuildScript.Build');
    const r = await sh(cmd, { timeout: 900000 });
    return { ok: r.ok, output: r.output.slice(-2000) };
  }, { sensitive: true, required: ['project'] }),
  tool('unity_new_script', 'Crée un script C# Unity à partir d un modèle MonoBehaviour.', { project: S('Dossier du projet'), name: S('Nom du script, sans .cs'), folder: S('Sous-dossier dans Assets/Scripts') }, async ({ project, name, folder }) => {
    const className = String(name).replace(/[^\w]/g, '') || 'NewScript';
    const dir = String(project) + '/Assets/Scripts' + (folder ? '/' + String(folder).replace(/^\/+/, '') : '');
    const file = dir + '/' + className + '.cs';
    const content = 'using UnityEngine;\n\npublic class ' + className + ' : MonoBehaviour\n{\n    void Start()\n    {\n    }\n\n    void Update()\n    {\n    }\n}\n';
    const r = await sh('mkdir -p ' + JSON.stringify(dir) + ' && cat > ' + JSON.stringify(file) + " <<'CS'\n" + content + '\nCS');
    return { file, ok: r.ok };
  }, { sensitive: true, required: ['project', 'name'] }),
  tool('unity_logs', 'Dernières lignes du journal de l éditeur Unity.', { lines: N('Nombre de lignes') }, async ({ lines }) => {
    const r = await sh('tail -' + Math.min(Number(lines) || 50, 300) + ' ~/Library/Logs/Unity/Editor.log 2>/dev/null');
    return { log: r.output || 'journal introuvable (ouvre Unity au moins une fois)' };
  }),
];

/* ------------------------------------------------------------------ */
/*  Unreal Engine                                                      */
/* ------------------------------------------------------------------ */

async function unrealEditors() {
  const r = await sh('ls -d "/Users/Shared/Epic Games"/*/Engine/Binaries/Mac/UnrealEditor 2>/dev/null');
  return r.ok && r.output ? r.output.split('\n').filter(Boolean) : [];
}

export const UNREAL_TOOLS = [
  tool('unreal_versions', 'Versions de Unreal Engine installées.', {}, async () => {
    const editors = await unrealEditors();
    return editors.length
      ? { installed: true, editors: editors.map((e) => ({ path: e, version: (e.match(/Epic Games\/([^/]+)\//) || [])[1] || '?' })) }
      : { installed: false, hint: 'Epic Games Launcher → Unreal Engine' };
  }),
  tool('unreal_open_project', 'Ouvre un projet Unreal (.uproject).', { project: S('Chemin du .uproject') }, async ({ project }) => {
    const r = await sh('open ' + JSON.stringify(String(project)));
    return { opened: project, ok: r.ok };
  }, { required: ['project'] }),
  tool('unreal_project_info', 'Lit un fichier .uproject : modules, plugins, moteur cible.', { project: S('Chemin du .uproject') }, async ({ project }) => {
    const r = await sh('cat ' + JSON.stringify(String(project)));
    if (!r.ok) return { error: 'fichier illisible' };
    try {
      const data = JSON.parse(r.output);
      return {
        engine: data.EngineAssociation,
        modules: (data.Modules || []).map((m) => m.Name),
        plugins: (data.Plugins || []).map((p) => p.Name + (p.Enabled === false ? ' (off)' : '')),
      };
    } catch {
      return { error: 'JSON invalide' };
    }
  }, { required: ['project'] }),
  tool('unreal_build', 'Compile un projet Unreal en ligne de commande (BuildCookRun).', { project: S('Chemin du .uproject'), platform: S('Mac ou IOS') }, async ({ project, platform }) => {
    const editors = await unrealEditors();
    if (!editors.length) return { error: 'aucune version de Unreal installée' };
    const engineRoot = editors[0].replace('/Engine/Binaries/Mac/UnrealEditor', '');
    const cmd = JSON.stringify(engineRoot + '/Engine/Build/BatchFiles/Mac/Build.sh') + ' ' + String(project).split('/').pop().replace('.uproject', '') + 'Editor Mac Development -Project=' + JSON.stringify(String(project));
    const r = await sh(cmd, { timeout: 900000 });
    return { ok: r.ok, output: r.output.slice(-2000) };
  }, { sensitive: true, required: ['project'] }),
  tool('unreal_launch', 'Lance Unreal Editor sur un projet en mode jeu ou édition.', { project: S('Chemin du .uproject'), mode: S('edit, game ou -nullrhi') }, async ({ project, mode }) => {
    const editors = await unrealEditors();
    if (!editors.length) return { error: 'aucune version de Unreal installée' };
    const flag = String(mode).toLowerCase() === 'game' ? ' -game' : '';
    const r = await sh(JSON.stringify(editors[0]) + ' ' + JSON.stringify(String(project)) + flag + ' &');
    return { launched: true, project };
  }, { sensitive: true, required: ['project'] }),
  tool('unreal_logs', 'Dernières lignes du journal Unreal.', { lines: N('Nombre de lignes') }, async ({ lines }) => {
    const r = await sh('ls -t "$HOME/Library/Logs/Unreal Engine"/*/*.log 2>/dev/null | head -1 | xargs tail -' + Math.min(Number(lines) || 40, 200));
    return { log: r.output || 'aucun journal trouvé' };
  }),
];
