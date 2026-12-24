# CyberGrab

**Plateforme modulaire multi-secteurs — mobile-first — PWA — local-first**

CyberGrab est une plateforme de gestion commerciale destinée aux restaurants, boutiques, magasins, supermarchés, pharmacies et autres commerces. Un socle commun sera étendu par des modules métier spécialisés.

## Secteurs visés

- **Restaurants** — tables, commandes communes et individuelles, service et cuisine.
- **Boutiques et magasins** — catalogue, ventes, clients et stocks.
- **Supermarchés** — rayons, inventaires et volumes importants de références.
- **Pharmacies** — lots, péremptions et règles métier propres au secteur.
- **Autres commerces** — modules configurables selon l'activité.

## Principes d'architecture

- **Multi-commerce** : isolation stricte des données, utilisateurs et paramètres de chaque commerce.
- **Mobile-first** : interface adaptée aux téléphones, tablettes et ordinateurs.
- **PWA** : application installable depuis un navigateur compatible.
- **Local-first** : les modules doivent rester utilisables selon des règles hors ligne explicites, puis synchroniser leurs opérations de façon fiable.
- **Sécurité financière** : aucun paiement ne peut être confirmé hors ligne.

## État de réalisation

La fondation PWA est livrée : manifeste d'installation, icône, enregistrement du Service Worker en production, cache de ressources statiques et page de secours hors ligne.

La première couche IndexedDB cloisonnée par commerce, les lectures locales et l'outbox atomique sont livrées. Elles ne constituent pas encore un moteur de synchronisation : aucun endpoint ne consomme les jobs, aucun écran métier n'est connecté et la synchronisation multi-appareils reste à développer et à vérifier.

Les fondations d'authentification côté serveur sont livrées : sessions sécurisées, limitation persistante des tentatives, protections CSRF/Origin et routes de connexion/déconnexion. Le parcours de connexion mobile-first est en cours de revue.

L'initialisation contrôlée du premier commerce et de son propriétaire est proposée via une commande opérateur, sans inscription publique. Voir [la procédure d'initialisation](docs/initial-setup.md).

## Documentation

- [Architecture](docs/architecture.md)
- [Norme obligatoire de développement Mobile First](docs/mobile-first-standard.md)
- [Fondation d’interface Mobile First](docs/interface-foundation.md)
- [Synchronisation hors ligne — exigences](docs/offline-sync.md)
- [Fondation PWA — périmètre livré et limites](docs/pwa.md)
- [Module Restaurant et QR par table](docs/restaurant-qr.md)
- [Sécurité](docs/security.md)
- [Initialisation contrôlée du premier commerce](docs/initial-setup.md)
- [Contribution](CONTRIBUTING.md)

## Règle absolue sur les paiements

Un paiement exige une connexion active et une confirmation du serveur. Aucune confirmation, clôture payée ou donnée de paiement ne peut être créée ou rejouée hors ligne.

## Licence

Projet propriétaire — tous droits réservés.
