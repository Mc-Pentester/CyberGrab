## Résumé
<!-- Décrire le besoin et le comportement livré. -->

## Type de changement
- [ ] Nouvelle fonctionnalité
- [ ] Correction
- [ ] Interface / responsive
- [ ] Hors ligne / synchronisation
- [ ] Documentation / infrastructure

## Contrôle Mobile First (obligatoire pour tout changement d'interface)
- [ ] Conception réalisée téléphone d'abord, puis tablette et desktop.
- [ ] Vérifié à 320, 360, 390, 768 px et desktop.
- [ ] Aucun débordement horizontal involontaire.
- [ ] Cibles tactiles et espacement adaptés ; aucun contrôle essentiel dépendant du survol.
- [ ] Navigation, formulaires, dialogues, listes et tableaux utilisables sur petit écran.
- [ ] Accessibilité clavier, focus, libellés, contraste et erreurs vérifiés.
- [ ] États chargement, vide, erreur et réseau traités.
- [ ] Captures ou résultats de tests responsive/Playwright joints, ou non-applicabilité expliquée.

## Local-first / PWA / synchronisation (si applicable)
- [ ] Lectures et mutations hors ligne documentées.
- [ ] Stockage local, outbox idempotente et ordre des dépendances respectés.
- [ ] Versionnement, conflits et reprise après reconnexion testés.
- [ ] Service Worker et stratégies de cache existantes préservés.
- [ ] Aucun paiement confirmé hors ligne.

## Validation
- [ ] Tests automatisés pertinents exécutés / ajoutés.
- [ ] Lint réussi.
- [ ] TypeScript réussi.
- [ ] Build réussi.

## Dérogation
<!-- Si la norme Mobile First ne peut pas être respectée, documenter la contrainte, le risque, le périmètre et le plan de correction. Sinon écrire « Aucune ». -->
Aucune
