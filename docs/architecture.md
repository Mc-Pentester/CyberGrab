# Architecture CyberGrab

## Vue d'ensemble

CyberGrab est une plateforme modulaire multi-secteurs, conçue selon les principes **mobile-first/PWA** et **local-first**. L'architecture repose sur un socle commun étendu par des modules spécialisés pour chaque secteur commercial.

## Socle commun

Le socle commun fournit les fonctionnalités transverses utilisées par tous les modules secteur :

- **Authentification et gestion des sessions** — connexion, déconnexion, gestion de tokens.
- **Gestion des commerces** — création, configuration et isolation de chaque commerce.
- **Synchronisation offline** — IndexedDB, Service Worker, file d'attente idempotente.
- **Notifications** — alertes temps réel et notifications push.
- **Interface utilisateur de base** — composants partagés, navigation, thème.
- **Catalogue produits et services** — référentiel commun multi-secteurs, versionné et synchronisable.

## Modules spécialisés

Chaque secteur dispose d'un module spécialisé qui étend le socle commun :

### Module Restaurant
Gestion de table, commandes (individuelles et communes), addition partagée, écran cuisine, demandes de service, scan QR par table.

### Module Boutique
Catalogue produits, gestion de stock, point de vente simple.

### Module Magasin
Inventaire, gestion des rayons, point de vente.

### Module Supermarché
Gestion de grands volumes de références, pesée, catalogues promotionnels.

### Module Pharmacie
Suivi de lots et péremptions, conformité réglementaire, gestion ordonnances.

## Isolation multi-commerce

Chaque commerce est isolé logiquement au niveau :
- Des données (aucune contamination entre commerces).
- Des paramètres de configuration.
- Des utilisateurs et rôles.

Un même appareil peut servir plusieurs commerces sans mélange des données. L'isolation est garantie par un identifiant de commerce (`commerceId`) présent dans chaque enregistrement et chaque requête.

## Architecture technique

### Frontend
- Application PWA (Progressive Web App) optimisée mobile.
- Framework frontend avec support hors ligne natif.
- IndexedDB pour le stockage local des données applicatives.
- Service Worker pour la mise en cache et l'interception réseau.

### Backend
- API REST pour la synchronisation et les opérations nécessitant le serveur.
- Base de données côté serveur pour la persistance centralisée.
- Mécanisme de file d'attente idempotente pour la synchronisation.

### Synchronisation
Voir [docs/offline-sync.md](offline-sync.md) pour les détails complets sur la synchronisation offline.

## Norme Mobile First

Le Mobile First est une norme obligatoire pour toute interface et tout module. Les règles de conception, d'accessibilité, de performance, de validation responsive et de compatibilité local-first sont définies dans [la norme de développement Mobile First](mobile-first-standard.md). Toute PR frontend doit utiliser la checklist `.github/pull_request_template.md` et documenter toute dérogation.

## Principes directeurs

1. **Mobile-first** — chaque écran et fonctionnalité est d'abord conçu pour mobile.
2. **Local-first** — les données sont disponibles localement avant tout accès réseau.
3. **Paiement toujours en ligne** — un paiement n'est jamais confirmé hors ligne (règle absolue).
4. **Isolation stricte** — les commerces sont totalement indépendants les uns des autres.
