# Contribuer

Deux personnes, un depot. Objectif : zero conflit de merge, et une relecture systematique.

## Branches

    main                  toujours fonctionnelle
    feat/<prenom>-<sujet> une idee, une branche
    fix/<prenom>-<sujet>  une correction

Jamais de commit direct sur `main` : Pull Request, meme pour une ligne.
Sur un depot prive a deux, la PR sert surtout de point de relecture et d historique.

## Premiere fois

    npm run setup      # cle du modele + acces GitHub : dit exactement ce qui manque

## Cycle

    npm run sync                                  # pull --rebase, install, taches ouvertes
    git switch -c feat/martial-orbite-vocale
    # ... travail
    git add -A && git commit -m "orbite vocale : amplitude sur la parole"
    git push -u origin feat/martial-orbite-vocale
    gh pr create --fill

## Regles de fichiers

- Un fichier = un proprietaire. Voir `docs/README.md`.
- Documentation en append-only : on ajoute en bas, on ne reecrit pas au-dessus.
- `TASKS.md` : ajout en bas, pas de reordonnancement.
- Une decision architecturale = un nouveau fichier dans `docs/decisions/`.

## Avant de pousser

    node --check <fichier modifie>     # syntaxe
    npm run smoke                      # outils + coordination, sans cle API

## Ce qui ne va jamais dans Git

`.env` (cles API), `.jarvis/` (memoire, verrous, logs). Deja ignores.
Si tu ajoutes un secret par erreur : `git rm --cached`, revoque la cle, recommence.

## Style

- ES modules, pas de build, pas de dependance qui pourrait etre 40 lignes de code.
- Javascript sans template literals cote serveur (choix assume, voir l historique).
- Toute action systeme passe par le registre d outils et son gate d approbation.
