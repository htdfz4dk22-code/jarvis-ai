# JARVIS AI

Assistant personnel en mode texte (macOS) : conversation → LLM → outils système, avec deux agents coordonnés et une cascade de modèles gratuits.

## Démarrage

```bash
cd ~/Projects/jarvis-ai
npm install
cp .env.example .env   # puis mettre DEEPSEEK_API_KEY
npm start              # http://localhost:7788 (port suivant si occupe)
```

Ouvre `http://localhost:7788` dans un navigateur. Aucune permission micro n'est demandée : l'interface est entièrement textuelle.

## Premiere utilisation

1. Renseigner `DEEPSEEK_API_KEY` dans `.env`, relancer `npm start`.
2. Ouvrir l'URL, écrire sa demande dans le champ du bas, Entrée.
3. Dire « Jarvis » puis la demande. **LOOP** = conversation continue sans mot d activation.
4. **Réglages** : langue des réponses, personnalité, modèles (local, gratuit cloud, payant), auto-approbation.
5. **AI2** : etat des verrous, changelog, lancement du mode binome.

Raccourcis : `/` place le curseur dans le champ, `Echap` ferme un panneau,
`Entree` autorise une action sensible, `Maj+Entree` la refuse.

## Travailler a deux

Le projet est un depot Git ordinaire : chacun clone, lance son propre JARVIS, et les deux
postes partagent le code et les taches — pas le serveur, pas la cle API.

    # poste 1 (toi)
    git init && git add -A && git commit -m "init"
    git remote add origin <url-du-depot-partage> && git push -u origin main

    # poste 2 (ton pote)
    git clone <url-du-depot-partage> && cd jarvis-ai
    cp .env.example .env    # sa propre DEEPSEEK_API_KEY + JARVIS_USER=son-prenom
    npm install && npm start

Puis, a chaque session : `npm run sync` (pull --rebase, install, liste des taches, demarrage).

### Regles pour ne pas se marcher dessus

- `.env` et `.jarvis/` sont ignores par Git : configuration et memoire restent locales.
- `TASKS.md` est versionne : c'est le tableau partage. JARVIS y ecrit via `task_add`, `task_done`, `task_list`.
- Les verrous `coord_lock` protegent les fichiers pendant qu'un agent travaille ; ils sont locaux,
  donc pour un travail a deux, annonce dans `TASKS.md` (avec ton nom) ce que tu prends.
- Avant de commiter : `git_status` puis `git_diff` dans JARVIS, ou a la main.
- `JARVIS_USER` dans `.env` signe tes entrees de changelog, pour distinguer qui a fait quoi.

### Outils disponibles pour ca

`git_status`, `git_diff`, `git_commit` (confirmation), `git_sync` (confirmation),
`task_list`, `task_add`, `task_done`.

## Architecture

    web/                     UI HUD (vanilla ES modules, canvas, aucune build)
    server/index.js          Express + WebSocket
    server/llm/              client OpenAI-compatible, fallback, tool-calling, streaming
    server/agents/           agentA (dev) / agentB (auditeur) + coordinateur
    server/memory/           court terme (sessions) + long terme (faits)
    server/tools/            outils système + gate d'approbation
    .jarvis/                 état local : settings, clés de verrou, changelog, mailbox

## Cascade gratuite : intelligent puis illimite

Aucun modele n est a la fois gratuit, illimite et le plus intelligent. JARVIS chaine donc
les trois, dans cet ordre, avec bascule automatique :

| Ordre | Modele | Gratuite | Limite |
|---|---|---|---|
| 1 | `nvidia/nemotron-3-ultra-550b-a55b:free` (OpenRouter) | oui, 0 $/token | quota du fournisseur |
| 2 | `meta/muse-ember-1.1:free` | oui | quota |
| 3 | Gemini flash / Groq 70B | palier gratuit | quota jour/mois |
| 4 | Ollama local | **illimite** | la puissance de ta machine |

Si un quota tombe, la couche suivante prend le relais sans intervention. La couche 4 ne
s arrete jamais. `CFG` -> **MODELE GRATUIT CLOUD** liste en direct les modeles a prix 0
(prix entree ET sortie), avec appels d outils et leur fenetre de contexte.

## Choisir son IA (onglet « IA »)

Le bouton **IA** en haut ouvre la liste des fournisseurs : ChatGPT, Claude, Gemini, DeepSeek,
Kimi, Groq, OpenRouter, Ollama. Pour chacun : coller sa clé, choisir le modèle, cliquer
« Utiliser ce modèle ». Une seule IA répond ; les autres restent en secours.

- Les clés saisies dans l'interface vont dans `.jarvis/secrets.json` (chmod 600, hors Git).
  Une clé présente dans `.env` reste prioritaire.
- Un guide en trois écrans s'ouvre au premier lancement, et se revoit via « Revoir le guide ».
- Ollama n'a besoin d'aucune clé : c'est le choix par défaut sans inscription.

## Gratuit uniquement

Par defaut JARVIS refuse les modeles payants (`freeOnly: true`). Seuls tournent :

| Fournisseur | Palier gratuit | Cle |
|---|---|---|
| Ollama local | illimite, hors ligne | aucune |
| Google Gemini flash | quota gratuit mensuel | `GEMINI_API_KEY` (aistudio.google.com) |
| Groq llama-70b | quota gratuit journalier | `GROQ_API_KEY` (console.groq.com) |
| OpenRouter `:free` | modeles suffixes `:free` | `OPENROUTER_API_KEY` |

Le panneau `CFG` affiche pour chaque modele `gratuit` ou `payant`, et l interrupteur
**Gratuit uniquement** les filtre. Le decocher reautorise DeepSeek / OpenAI si une cle existe.

## Modeles : cloud et local

DeepSeek est le modele par defaut, mais JARVIS tourne **sans aucune cle API** avec Ollama :

    ollama serve            # si pas deja lance
    ollama pull llama3.2    # ou mistral, qwen2.5, gemma3...

Panneau `CFG` -> **MODELE LOCAL (OLLAMA)** : choisir le modele, l activer, et cocher
"Prioritaire sur DeepSeek" pour qu il passe devant. Les modeles installes sont detectes
automatiquement. Si Ollama est arrete, JARVIS bascule sur DeepSeek sans rien demander.

## Synchronisation automatique

JARVIS se synchronise avec GitHub tout seul : `git pull --rebase --autostash` puis `push`,
toutes les 5 minutes et au demarrage. Une pastille en haut a droite montre l etat
(`sync ok 12:01`, `sync \u21931` = 1 commit de retard, `sync KO` = conflit ou auth).

- Il ne **commit jamais** a ta place : seuls tes commits sont pousses.
- En cas de conflit, il s arrete, annule le rebase et t alerte. Aucune resolution automatique.
- Reglable dans `.jarvis/settings.json` : `sync.enabled`, `sync.intervalMs`.
- Manuel : cliquer la pastille, `POST /api/sync`, ou `npm run sync`.
- En conversation : outil `sync_now`, etat via `sync_state`.

## Coordination des deux agents

- `agentA` = développeur principal, `agentB` = architecte/auditeur.
- Tout fichier modifié doit être verrouillé : `coord_lock` → `coord_unlock`.
- Chaque modification est journalisée dans `.jarvis/changelog.jsonl`.
- Messages inter-agents : `.jarvis/mailbox.jsonl`.
- Mode "binôme" (onglet Agents) : A produit → B audite → A corrige.

## Accès du modèle au dépôt (GitHub privé)

JARVIS lit le dépôt local et peut le pousser. Pour un dépôt privé il faut une authentification :

    # option A - GitHub CLI (le plus simple)
    gh auth login

    # option B - jeton personnel dans .env
    GITHUB_TOKEN=ghp_xxx        # scope: repo

Vérifier à tout moment : `npm run setup` en CLI, ou l'outil `env_check` en conversation.

## Dossier de travail

Par défaut JARVIS travaille dans son propre dossier. Pour le brancher sur un clone
GitHub ou n'importe quel projet, dans `.env` :

    JARVIS_WORKSPACE=~/jarvis-ai

Tout suit : `git_status`, `git_commit`, `TASKS.md`, `project_digest` et le dossier
courant de `shell_run`. Redémarrer le serveur après modification.

## Sécurité

Toute action sensible (shell, écriture/suppression de fichier, lancement d'app) déclenche
une demande de confirmation dans l'UI. Rien ne s'exécute sans validation explicite.

## Bouton dans la barre des menus (macOS)

    bash scripts/install-menubar.sh

Compile `macos/JarvisMenu.swift` et l'installe au démarrage de session : un bouton **JARVIS**
apparaît dans la barre des menus, avec le même style que les menus du système.

Menu : Ouvrir JARVIS · Serveur : en marche/arrêté · Démarrer · Redémarrer · Arrêter ·
Dossier du projet · Journal · Quitter.

Pour le retirer :

    launchctl unload ~/Library/LaunchAgents/com.jarvis.menubar.plist
    rm ~/Applications/JARVIS-menubar

## Outils : 236, répartis en kits

    server/tools/index.js        coeur (systeme, fichiers, git, coordination) + selection
    server/tools/code.js         code_search, code_outline, file_patch, code_test, checkpoint, rollback
    server/tools/kits/systems.js 40 outils machine (batterie, disque, reseau, ports, wifi, veille...)
    server/tools/kits/macos.js   38 outils applications, musique, notes, calendrier, contacts, captures
    server/tools/kits/text.js    35 outils texte, encodage, regex, JSON, CSV, diff
    server/tools/kits/net.js     20 outils web (meteo, wikipedia, devises, RSS, GitHub, npm...)
    server/tools/kits/time.js    16 outils dates et fuseaux
    server/tools/kits/dev.js     15 outils git, npm, fichiers, metriques
    server/tools/kits/gamedev.js 17 outils Blender, Unity, Unreal Engine
    server/tools/kits/languages.js 5 outils multi-langages (22 langages detectes, execution, verification)

### Recherche web (`web_search`, `web_fetch`, `web_read`)

JARVIS sait aller sur le web :

- **`web_search`** : recherche et renvoie titres + URLs + extraits. Priorité :
  **Brave Search** (si clé) → **DuckDuckGo Instant Answer** (factuel, sans clé) →
  **Wikipédia** (toujours disponible).
- **`web_fetch`** / **`web_read`** : télécharge une page et en extrait le texte lisible.

Pour une vraie recherche web complète (requêtes techniques, actualités, tout sujet
non encyclopédique), ajoute une clé **Brave Search gratuite** :

1. Va sur **https://brave.com/search/api/** et crée un compte (gratuit, pas de carte).
2. Choisis le plan **Free** (2000 requêtes/mois).
3. Copie la clé, et ajoute-la dans `.env` : `BRAVE_API_KEY=<clé>`, ou via l onglet IA.

Sans clé, JARVIS répond quand même sur les sujets factuels via DuckDuckGo et Wikipédia,
mais pas sur l actualité ni les recherches techniques pointues.

Le modele ne recoit jamais les 202 : `selectTools` en envoie ~10-20 selon la demande
(racines de mots, francais accepte), et `find_tools` lui permet d en decouvrir d autres.

## Serveurs MCP (Roblox, Unity, Unreal)

JARVIS sait piloter n'importe quel serveur MCP en stdio. La configuration est dans
`.jarvis/mcp.json` (cree au premier lancement) :

```json
{
  "servers": {
    "roblox": { "enabled": true, "command": "npx", "args": ["-y", "robloxstudio-mcp@latest"] },
    "unity":  { "enabled": true, "command": "uvx", "args": ["--from", "mcpforunityserver", "mcp-for-unity"] },
    "unreal": { "enabled": true, "command": "npx", "args": ["-y", "unreal-mcp"] }
  }
}
```

Chaque serveur actif expose ses outils sous `mcp_<serveur>_<outil>` (confirmation demandee par
defaut ; `"autoApprove": true` pour s'en passer). L'onglet **Outils** affiche l'etat de chaque
serveur et permet de reconnecter.

Prerequis par editeur :
- **Roblox** : plugin Studio (robloxstudio-mcp) + *Allow HTTP Requests* dans les reglages de l'experience.
- **Unity** : paquet `CoplayDev/unity-mcp` via Package Manager, puis *Window > MCP for Unity*.
- **Unreal** : plugin `ChiR24/Unreal_mcp` (EngineWire), serveur TypeScript a lancer.

## Interface distante (Base 44, autre page web)

Depuis une autre origine (ex : une app hebergee), JARVIS exige un jeton :

    GET  /api/security          -> { token, allowOrigins }
    POST /api/security          -> { allowOrigins: ["https://mon-app.base44.app"] }

Le jeton se passe en en-tete `x-jarvis-token` (HTTP) ou en `?token=` (WebSocket).
Sans jeton : 401. Avec jeton mais origine non autorisee : 403. En localhost : rien n est demande.

## Créer un jeu en un prompt

JARVIS peut générer un jeu web complet (HTML + canvas + script) en une seule demande.
Derrière, il écrit le code dans `games/<nom>/`, le vérifie (canvas, boucle de rendu,
équilibre des accolades), et **corrige tout seul** si la vérification échoue, jusqu'à
4 essais, puis ouvre le jeu dans le navigateur.

Outils : `game_build` (tout-en-un), `game_create`, `game_write`, `game_check`,
`game_lint`, `game_play`, `game_list`. Les jeux sont servis sur `/games/<nom>/`.

Condition : un modèle suffisamment capable et rapide (Groq, Gemini, DeepSeek). Le petit
modèle local (llama3.2:3b) dépasse le délai sur une génération complète de jeu.

## Permissions

L'onglet **Permissions** (bouton Réglages) donne trois etats par outil : Autoriser, Demander, Interdire.
Par defaut, tout ce qui est sensible demande confirmation.

Interrupteur **« JARVIS peut modifier ses propres fichiers »** : autorise `file_write`,
`file_move`, `file_delete` et `self_restart` sans confirmation. JARVIS peut alors corriger
son propre code, puis redemarrer le serveur pour l appliquer.

## Sécurité