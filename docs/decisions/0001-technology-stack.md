# ADR 0001 — Socle technologique initial

- **Date :** 2026-12-22
- **Statut :** Accepté pour le socle initial

## Contexte

CyberGrab est une plateforme web de gestion commerciale, modulaire et destinée à
plusieurs secteurs d'activité. Le socle doit permettre une interface responsive,
une évolution progressive par modules et une base de code typée et maintenable.

## Décision

Le socle applicatif initial repose sur les technologies suivantes :

- **Next.js 15**, avec App Router ;
- **React 19** ;
- **TypeScript 5.9**, en mode strict ;
- **Tailwind CSS 4** pour les styles ;
- **ESLint 9** pour l'analyse statique ;
- **Node.js 22 à 24** pour l'environnement d'exécution et de développement.

Les versions exactes installées et les scripts du dépôt restent la référence
opérationnelle du projet.

## Décisions reportées

Les sujets suivants feront l'objet de décisions et de lots dédiés, après étude
des besoins fonctionnels et des contraintes de déploiement :

- choix et configuration de la base de données ;
- authentification, sessions, rôles et permissions ;
- stockage local dans IndexedDB ;
- stratégie et périmètre du Service Worker ;
- protocole de synchronisation multi-appareils, idempotence et résolution des conflits.

Aucune disponibilité hors ligne ni synchronisation opérationnelle n'est affirmée
par cette décision d'architecture.

## Conséquences

Cette sélection fournit un socle web moderne et typé. Elle ne préjuge pas des
choix d'infrastructure, de persistance ou de sécurité qui seront validés dans
les décisions ultérieures.
