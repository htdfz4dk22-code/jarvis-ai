# 0001 - Deux instances DeepSeek coordonnees

- Statut : accepte
- Date : 2026-12-11
- Decideur : Martial

## Contexte

Le projet demande deux modeles : un developpeur et un auditeur, capables de se parler,
de partager le contexte et de modifier les memes fichiers sans se detruire le travail.

## Decision

- `agentA` developpe, role modele `primary` (`deepseek-chat`).
- `agentB` audite, role modele `auditor` (`deepseek-reasoner`).
- Cooperation par fichiers, pas par protocole reseau : verrous `coord_lock` avec TTL,
  `changelog.jsonl` append-only, `mailbox.jsonl` pour les messages.
- `assertWritable` refuse toute ecriture sur un fichier verrouille par l autre agent.
- Mode binome : A produit, B rend un verdict JSON, A corrige si necessaire, rapport dans
  `.jarvis/reviews/`.

## Consequences

- Simple, lisible, rejouable ; aucun service supplementaire.
- Les verrous sont locaux : en travail a deux humains, la coordination passe par `TASKS.md`.
- Cout : un audit `deepseek-reasoner` consomme des tokens en plus de la production.

## Alternatives ecartees

- Deux serveurs qui se parlent en HTTP : trop de pieces mobiles pour le benefice.
- Un seul agent avec deux prompts : pas de regard exterieur reel, l auditeur devient complaisant.
