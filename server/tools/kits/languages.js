import { tool, sh, S } from './helpers.js';

/**
 * Execution et verification de code pour une vingtaine de langages.
 * Rien n est suppose installe : `lang_list` dit ce qui l est vraiment.
 */
const LANGS = [
  { id: 'javascript', label: 'JavaScript', ext: 'mjs', bin: 'node', run: 'node main.mjs', check: 'node --check main.mjs', version: 'node --version' },
  { id: 'typescript', label: 'TypeScript', ext: 'ts', bin: 'tsx', run: 'tsx main.ts', check: 'tsx --noEmit main.ts', version: 'tsx --version' },
  { id: 'python', label: 'Python', ext: 'py', bin: 'python3', run: 'python3 main.py', check: 'python3 -m py_compile main.py', version: 'python3 --version' },
  { id: 'ruby', label: 'Ruby', ext: 'rb', bin: 'ruby', run: 'ruby main.rb', check: 'ruby -c main.rb', version: 'ruby --version' },
  { id: 'php', label: 'PHP', ext: 'php', bin: 'php', run: 'php main.php', check: 'php -l main.php', version: 'php --version' },
  { id: 'perl', label: 'Perl', ext: 'pl', bin: 'perl', run: 'perl main.pl', check: 'perl -c main.pl', version: 'perl --version' },
  { id: 'bash', label: 'Bash', ext: 'sh', bin: 'bash', run: 'bash main.sh', check: 'bash -n main.sh', version: 'bash --version' },
  { id: 'lua', label: 'Lua', ext: 'lua', bin: 'lua', run: 'lua main.lua', check: 'luac -p main.lua', version: 'lua -v' },
  { id: 'go', label: 'Go', ext: 'go', bin: 'go', run: 'go run main.go', check: 'go vet main.go', version: 'go version' },
  { id: 'rust', label: 'Rust', ext: 'rs', bin: 'rustc', run: 'rustc main.rs -o prog && ./prog', check: 'rustc --emit=metadata main.rs -o /tmp/jarvis-check.rmeta', version: 'rustc --version' },
  { id: 'c', label: 'C', ext: 'c', bin: 'clang', run: 'clang main.c -o prog && ./prog', check: 'clang -fsyntax-only main.c', version: 'clang --version' },
  { id: 'cpp', label: 'C++', ext: 'cpp', bin: 'clang++', run: 'clang++ -std=c++17 main.cpp -o prog && ./prog', check: 'clang++ -std=c++17 -fsyntax-only main.cpp', version: 'clang++ --version' },
  { id: 'java', label: 'Java', ext: 'java', bin: 'java', run: 'java Main.java', check: 'javac -d /tmp/jarvis-java Main.java', version: 'java --version' },
  { id: 'kotlin', label: 'Kotlin', ext: 'kts', bin: 'kotlinc', run: 'kotlinc -script main.kts', check: 'kotlinc -script main.kts', version: 'kotlinc -version' },
  { id: 'swift', label: 'Swift', ext: 'swift', bin: 'swift', run: 'swift main.swift', check: 'swiftc -typecheck main.swift', version: 'swift --version' },
  { id: 'csharp', label: 'C#', ext: 'cs', bin: 'dotnet', run: 'dotnet run', check: 'dotnet build', version: 'dotnet --version' },
  { id: 'dart', label: 'Dart', ext: 'dart', bin: 'dart', run: 'dart run main.dart', check: 'dart analyze main.dart', version: 'dart --version' },
  { id: 'elixir', label: 'Elixir', ext: 'exs', bin: 'elixir', run: 'elixir main.exs', check: 'elixir -e "Code.string_to_quoted!(File.read!(\'main.exs\'))"', version: 'elixir --version' },
  { id: 'haskell', label: 'Haskell', ext: 'hs', bin: 'runghc', run: 'runghc main.hs', check: 'ghc -fno-code main.hs', version: 'ghc --version' },
  { id: 'r', label: 'R', ext: 'r', bin: 'Rscript', run: 'Rscript main.r', check: 'Rscript -e "parse(file=\'main.r\')"', version: 'Rscript --version' },
  { id: 'julia', label: 'Julia', ext: 'jl', bin: 'julia', run: 'julia main.jl', check: 'julia -e "Meta.parseall(read(\\"main.jl\\", String))"', version: 'julia --version' },
  { id: 'sql', label: 'SQL (SQLite)', ext: 'sql', bin: 'sqlite3', run: 'sqlite3 /tmp/jarvis-sqlite.db < main.sql', check: '', version: 'sqlite3 --version' },
  { id: 'html', label: 'HTML/CSS (node)', ext: 'html', bin: 'node', run: '', check: '', version: '' },
];

function findLang(id) {
  const key = String(id || '').toLowerCase();
  return LANGS.find((l) => l.id === key || l.label.toLowerCase() === key || (l.id === 'csharp' && key === 'c#'));
}

const installedCache = new Map();

async function isInstalled(lang) {
  if (!lang || !lang.bin) return false;
  if (installedCache.has(lang.id)) return installedCache.get(lang.id);
  const r = await sh('command -v ' + JSON.stringify(lang.bin));
  const ok = r.ok && !!r.output;
  installedCache.set(lang.id, ok);
  return ok;
}

async function withTempFile(ext, code) {
  const dir = '/tmp/jarvis-lang-' + Date.now() + '-' + Math.floor(Math.random() * 1000);
  const name = ext === 'java' ? 'Main.java' : ext === 'cs' ? 'Program.cs' : 'main.' + ext;
  await sh('mkdir -p ' + JSON.stringify(dir));
  await sh('cat > ' + JSON.stringify(dir + '/' + name) + " <<'JARVISCODE'\n" + String(code) + '\nJARVISCODE');
  return dir;
}

export const LANGUAGE_TOOLS = [
  tool('lang_list', 'Liste les langages de programmation installés sur la machine, avec leur version.', {}, async () => {
    const out = [];
    for (const lang of LANGS) {
      if (!(await isInstalled(lang))) { out.push({ id: lang.id, label: lang.label, installed: false }); continue; }
      const v = lang.version ? await sh(lang.version) : { output: '' };
      out.push({ id: lang.id, label: lang.label, installed: true, version: (v.output || '').split('\n')[0] });
    }
    return { languages: out, installedCount: out.filter((l) => l.installed).length };
  }),
  tool('lang_version', 'Version d un langage installé.', { language: S('Ex: python, rust, c++') }, async ({ language }) => {
    const lang = findLang(language);
    if (!lang) return { error: 'langage inconnu' };
    if (!(await isInstalled(lang))) return { installed: false, hint: 'lang_install_hint' };
    return { id: lang.id, version: (await sh(lang.version)).output.split('\n')[0] };
  }, { required: ['language'] }),
  tool('lang_install_hint', 'Comment installer un langage sur macOS.', { language: S('Langage') }, async ({ language }) => {
    const lang = findLang(language);
    const hints = {
      go: 'brew install go', rust: 'brew install rust', java: 'brew install openjdk', kotlin: 'brew install kotlin',
      csharp: 'brew install --cask dotnet-sdk', dart: 'brew install dart', elixir: 'brew install elixir',
      haskell: 'brew install ghc', r: 'brew install r', julia: 'brew install --cask julia', lua: 'brew install lua',
      php: 'brew install php', ruby: 'brew install ruby', python: 'brew install python', typescript: 'npm install -g tsx',
    };
    if (!lang) return { error: 'langage inconnu' };
    return { language: lang.id, installed: await isInstalled(lang), command: hints[lang.id] || ('brew install ' + lang.bin) };
  }, { required: ['language'] }),
  tool('code_run', 'Exécute un court programme dans le langage demandé et renvoie la sortie.', { language: S('Ex: python, javascript, rust'), code: S('Code source') }, async ({ language, code }) => {
    const lang = findLang(language);
    if (!lang) return { error: 'langage inconnu', supported: LANGS.map((l) => l.id) };
    if (!lang.run) return { error: 'pas d exécution pour ' + lang.id };
    if (!(await isInstalled(lang))) return { error: lang.label + ' n est pas installé sur cette machine', hint: 'lang_install_hint' };
    const dir = await withTempFile(lang.ext, code);
    const r = await sh('cd ' + JSON.stringify(dir) + ' && ' + lang.run, { timeout: 30000 });
    return { ok: r.ok, language: lang.id, output: r.output.slice(0, 4000) };
  }, { sensitive: true, required: ['language', 'code'] }),
  tool('code_check', 'Vérifie la syntaxe d un code sans l exécuter.', { language: S('Ex: python'), code: S('Code source') }, async ({ language, code }) => {
    const lang = findLang(language);
    if (!lang) return { error: 'langage inconnu' };
    if (!lang.check) return { ok: true, note: 'aucune verification disponible pour ' + lang.id };
    if (!(await isInstalled(lang))) return { error: lang.label + ' n est pas installé' };
    const dir = await withTempFile(lang.ext, code);
    const r = await sh('cd ' + JSON.stringify(dir) + ' && ' + lang.check, { timeout: 30000 });
    return { ok: r.ok, language: lang.id, output: r.output.slice(0, 2000) };
  }, { required: ['language', 'code'] }),
];
