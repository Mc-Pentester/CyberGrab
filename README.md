# CyberGrab

**Plateforme modulaire multi-secteurs — mobile-first / PWA — local-first**

CyberGrab est une plateforme de gestion commerciale modulaire et multi-secteurs, conçue pour les restaurants, les boutiques, les magasins, les supermarchés et les pharmacies. L'architecture est **mobile-first**, exploitable en tant que **Progressive Web App (PWA)**, et adopte une approche **local-first** pour garantir une expérience utilisateur fluide même en l'absence de connexion réseau.

## Secteurs supportés

- **Restaurants** — gestion de table, commandes individuelles et communes, addition partagée, écran cuisine.
- **Boutiques** — gestion de stock et catalogue produits.
- **Magasins** — inventaire et point de vente.
- **Supermarchés** — gestion de grands volumes de références.
- **Pharmacies** — suivi de lots, péremptions et conformité réglementaire.

## Principes架构

### Socle commun

Le socle commun fournit les fonctionnalités transverses utilisées par tous les modules : authentification, gestion des commerces, synchronisation offline, notifications, et interface utilisateur de base.

### Modules spécialisés

Chaque secteur dispose d'un module spécialisé qui étend le socle commun avec des fonctionnalités métier spécifiques (cartes.menu, gestion de stock, commandement, etc.).

### Isolation multi-commerce

Chaque commerce est isolé logiquement. Les données, paramètres et utilisateurs d'un commerce n'influencent pas ceux d'un autre. Un même appareil peut servir plusieurs commerces sans contamination des données.

## Exigences offline

CyberGrab est conçu pour fonctionner dans des environnements à connectivité variable ou inexistante :

- **IndexedDB** pour le stockage local des données applicatives.
- **Service Worker** pour la mise en cache des ressources et l'interception des requêtes réseau.
- **File d'attente idempotente** pour garantir qu'aucune opération n'est dupliquée lors de la synchronisation.
- **Versionnement et gestion des conflits** pour résoudre les divergences entre données locales et distantes.
- **Reprise réseau** automatique dès qu'une connexion est rétablie.
- **Tests de perte réseau** intégrés au processus de développement pour valider la résilience.

### Règle absolue

> **Un paiement n'est jamais confirmé hors ligne.** Toute opération de paiement nécessite une connexion réseau active et une confirmation côté serveur. Les données peuvent être mises en cache, mais la validation d'un paiement est toujours synchronisée en temps réel.

## Documentation

- [Architecture](docs/architecture.md) — vue d'ensemble de l'architecture technique.
- [Synchronisation offline](docs/offline-sync.md) — détails sur IndexedDB, Service Worker et la file d'attente.
- [Spécification Restaurant & QR](docs/restaurant-qr.md) — fonctionnalités du module restaurant et scan QR par table.
- [Sécurité](docs/security.md) — politiques de sécurité et bonnes pratiques.
- [Contribuer](CONTRIBUTING.md) — guide de contribution.

## Licence

Projet propriétaire — tous droits réservés.
