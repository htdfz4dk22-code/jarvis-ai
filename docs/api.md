# Contrat API

Tout changement ici casse l autre poste : ajoute en fin de section, ne renomme pas.

## HTTP

| Methode | Route | Role |
|---|---|---|
| GET | `/api/health` | modeles, fournisseurs, outils, disponibilite |
| GET/POST | `/api/settings` | configuration fusionnee |
| GET | `/api/history?session=` | messages d une session |
| DELETE | `/api/history?session=` | vide une session |
| GET | `/api/memory` | faits long terme |
| POST | `/api/memory` | `{ text, tags }` |
| GET | `/api/mcp` | serveurs MCP : etat, outils, commande |
| POST | `/api/mcp/reload` | reconnecte les serveurs actifs |
| POST | `/api/mcp/server` | `{ name, enabled, command, args }` |
| GET | `/api/permissions` | mode de chaque outil : allow / ask / deny |
| GET | `/api/providers` | fournisseurs, cles (masquees), modele courant |
| POST | `/api/providers/:id/key` | `{ key }` -> ecrit dans `.jarvis/secrets.json` |
| POST | `/api/providers/use` | `{ provider, model }` -> definit l IA active |
| GET | `/api/free-models` | modeles cloud a prix 0, tool calling, tries par contexte |
| GET | `/api/ollama` | modeles Ollama installes + etat du service |
| GET | `/api/sync` | etat de la synchronisation git |
| POST | `/api/sync` | declenche un pull --rebase + push |
| GET | `/api/coord` | verrous, changelog, mailbox |
| GET | `/api/reviews` | rapports du mode binome |

## WebSocket `/ws`

Client -> serveur : `chat`, `pair`, `approval`, `cancel`, `history`, `ping`.

Serveur -> client : `ready`, `history`, `user`, `status`, `model`, `fallback`,
`delta`, `tool_call`, `tool_result`, `approval_request`, `approval_timeout`,
`usage`, `done`, `pair`, `cancelled`, `error`.

## Outils (226, en kits)

Systeme : `shell_run`, `app_open`, `app_quit`, `app_list`, `app_running`,
`file_read`, `file_list`, `file_write`, `file_move`, `file_delete`,
`web_search`, `web_fetch`, `notify`, `clipboard_read`, `clipboard_write`,
`volume_set`, `media_control`, `screenshot`, `memory_save`, `memory_recall`.

Coordination : `coord_status`, `coord_lock`, `coord_unlock`, `coord_log`, `coord_send`, `coord_inbox`.

Collaboration : `task_list`, `task_add`, `task_done`, `git_status`, `git_diff`,
`git_commit`, `git_sync`.

Contexte : `project_digest` (branche, diff, arborescence, taches). Le meme contenu est
injecte automatiquement dans le prompt systeme a chaque tour, cache 30 s.

Diagnostic : `env_check` (ping reel de la cle API, authentification GitHub, remote, branche).
Equivalent CLI : `npm run setup`.

Synchronisation : `sync_now` (pull --rebase + push), `sync_state`.

Local : `ollama_models` (modeles installes sur 127.0.0.1:11434).
Cloud gratuit : `free_models` (liste live des modeles a prix 0 avec tool calling).

Sensibles (confirmation obligatoire) : `shell_run`, `app_open`, `app_quit`,
`file_write`, `file_move`, `file_delete`, `git_commit`, `git_sync`.

## Dossier de travail

\`JARVIS_WORKSPACE\` (dans \`.env\`) designe le dossier sur lequel le modele travaille.
Vide ou absent = le dossier de JARVIS. Sinon, tout est relatif a lui : git, \`TASKS.md\`,
\`project_digest\`, et le cwd par defaut de \`shell_run\`.

    JARVIS_WORKSPACE=~/jarvis-ai          # un clone GitHub
    JARVIS_WORKSPACE=~/Documents/mon-jeu  # n importe quel projet
