# Roadmap

Mis a jour par rotation (une semaine chacun). Annonce la reprise dans ton journal avant de reecrire.

## Maintenant - v0.2 (fiabilite vocale)

- [ ] Cle DeepSeek validee et premier echange vocal complet
- [ ] Mode binome teste sur une vraie tache
- [ ] Reprise propre apres coupure micro (Chrome endort la reco apres ~60 s)
- [ ] Latence percue : mesurer premier token -> premiere syllabe

## Ensuite - v0.3 (memoire et taches)

- [ ] Memoire long terme : dedup + decay, purge manuelle depuis l UI
- [ ] Taches : vue Kanban dans l onglet Agents au lieu d un simple log
- [ ] Historique de conversation multi-sessions dans la drawer

## Plus tard - v0.4 (desktop)

- [ ] Wrapper Electron ou Tauri, icone barre de menu
- [ ] Raccourci global pour reveiller JARVIS hors du navigateur
- [ ] Auto-update

## Idees non tranchees

- STT local (whisper.cpp) pour supprimer la dependance a Chrome
- Voix clonee ou ElevenLabs en option
- Un troisieme agent dedie aux tests
