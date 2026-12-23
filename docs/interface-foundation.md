# Fondation d’interface Mobile First

## Périmètre livré

- `AppShell` : en-tête partagé, navigation desktop, barre de navigation inférieure sur téléphone et lien d’évitement vers le contenu.
- `PageContainer`, `SectionHeading`, `FeatureCard` et `ModuleTile` : primitives de structure et de présentation.
- `Button` et `ActionLink` : actions tactiles réutilisables.
- `TextField` : champ avec libellé associé, aide et erreur annoncée.
- `ResponsiveTable` : tableau dans une région défilante nommée et accessible au clavier.
- `Dialog` : dialogue natif modal, fermeture par Échap, bouton de fermeture et clic sur l’arrière-plan.
- Tokens CSS partagés, focus visible, prise en compte de `prefers-reduced-motion` et marges de sécurité pour la barre inférieure mobile.

## Règles de navigation

La navigation mobile est affichée jusqu’à 760 px et reste fixée au bas de l’écran. Le contenu réserve l’espace nécessaire afin qu’aucune action ne soit masquée. Au-delà de ce seuil, la navigation supérieure prend le relais. Les seuils sont des points de départ et pourront évoluer selon les besoins réels des écrans métier.

## Validation responsive

Le test Playwright démarre le serveur Next.js de production et vérifie les largeurs 320, 360, 390, 768 et 1280 px, l’absence de débordement horizontal, la visibilité de la navigation adaptée et le fonctionnement d’un lien d’ancrage mobile.

La CI utilise Chromium déjà installé par le pipeline des tests hors ligne.

## Frontière avec le socle local-first

Cette couche ne lit ni n’écrit directement dans IndexedDB et ne modifie pas l’outbox, le protocole de synchronisation, le manifeste ou le Service Worker. Les états métier de synchronisation seront raccordés aux composants lorsqu’ils seront livrés. Aucun paiement n’est ajouté ou confirmé hors ligne.

## Limites restantes

Cette PR fournit des primitives visuelles et de navigation, pas encore une application métier authentifiée : aucun écran de connexion, tableau de bord opérationnel, formulaire métier, gestion de rôles ou flux de vente n’est introduit.
