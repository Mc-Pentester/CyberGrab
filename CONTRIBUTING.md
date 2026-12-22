# Guide de contribution à CyberGrab

Merci de votre intérêt pour CyberGrab ! Ce guide décrit les processus et les conventions à suivre pour contribuer au projet.

## Comment contribuer

1. **Signaler un bug** — ouvrez une issue en décrivant le comportement observé, le comportement attendu et les étapes pour reproduire.
2. **Proposer une fonctionnalité** — ouvrez une issue en expliquant le cas d'usage et le bénéfice attendu.
3. **Soumettre une modification** — créez une branche à partir de `main`, implémentez votre changement, puis ouvrez une pull request.

## Conventions de code

- Suivre le style de code existant dans le dépôt.
- Écrire des tests pour toute nouvelle fonctionnalité ou correction de bug.
- S'assurer que les tests passent et que la couverture de tests est maintenue.
- Documenter toute nouvelle fonctionnalité dans la documentation appropriée (`docs/`).

## Processus de pull request

1. Créer une branche descriptive à partir de `main` (ex. `feat/qr-scanner`, `fix/offline-sync`).
2. Commiter des changements logiques et atomiques avec des messages de commit clairs.
3. Ouvrir une pull request vers `main` avec une description détaillée.
4. Répondre aux commentaires de revue dans les meilleurs délais.

## Principes clés du projet

- **Mobile-first / PWA** — toute nouvelle fonctionnalité doit être pensée d'abord pour mobile.
- **Local-first** — les données doivent être disponibles hors ligne via IndexedDB et un Service Worker.
- **Aucun paiement hors ligne** — un paiement n'est jamais confirmé hors ligne. Cette règle est absolue.
- **Isolation multi-commerce** — les données d'un commerce ne doivent jamais interférer avec celles d'un autre.

## Tests

- Les tests de perte réseau sont obligatoires pour toute fonctionnalité liée à la synchronisation offline.
- Les tests doivent couvrir les scénarios de connexion perdue, de reconnexion et de résolution de conflits.

## Signaler des vulnérabilités de sécurité

Ne pas ouvrir d'issue publique pour les vulnérabilités de sécurité. Contacter les mainteneurs directement via les canaux privés indiqués dans le dépôt.
