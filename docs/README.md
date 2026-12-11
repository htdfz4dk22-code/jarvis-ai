# Documentation JARVIS

Doc partagee, ecrite **a deux en parallele**. Chaque fichier a un et un seul proprietaire,
et les ecritures sont **append-only** (on ajoute en bas, on ne reecrit pas ce qui est au-dessus).
Resultat : deux personnes peuvent ecrire en meme temps sans jamais produire de conflit Git.

## Regle d or

> **1 fichier = 1 proprietaire. On n ecrit jamais dans le fichier de l autre.**

Besoin de dire quelque chose a l autre ? Un fichier a toi, ou une Pull Request.

## Carte des fichiers

| Fichier | Proprietaire | Comment on ecrit |
|---|---|---|
| `docs/journal/<prenom>.md` | la personne | journal de bord, entree par entree, en bas |
| `docs/decisions/NNNN-*.md` | celui qui decide | nouveau fichier, jamais on ne modifie un ADR accepte |
| `docs/api.md` | celui qui change le contrat | ajout en fin de section, on ne renomme pas |
| `TASKS.md` | tout le monde | ajout en bas uniquement, jamais de reordonnancement |
| `docs/roadmap.md` | rotation hebdo | annonce dans le journal avant de reecrire |
| `docs/README.md` | celui qui structure | rarement |

## Demarrer

    cp docs/journal/invite.md docs/journal/<ton-prenom>.md
    git switch -c feat/<prenom>-<sujet>

## Boucle quotidienne

    npm run sync                      # pull --rebase + install + taches ouvertes
    # ... on travaille, JARVIS journalise via task_add / git_commit
    git push -u origin feat/<prenom>-<sujet>
    # puis Pull Request, l autre relit

## Pourquoi ca ne conflicte pas

- Un fichier par personne : Git n a rien a fusionner.
- Append-only : deux ajouts en bas de fichiers differents ne se croisent jamais.
- Les decideurs creent un fichier par decision au lieu de reecrire un document commun.
- `TASKS.md` : on ajoute une ligne, on ne reordonne pas, donc les ajouts simultanes
  se fusionnent tout seuls.

## Voir aussi

- [roadmap.md](roadmap.md) - ou on va
- [api.md](api.md) - contrat HTTP / WebSocket / outils
- [decisions/](decisions/) - les choix figes et leur justification
- [../CONTRIBUTING.md](../CONTRIBUTING.md) - branches, PR, conventions
