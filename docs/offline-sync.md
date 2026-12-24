# Synchronisation offline

Ce document décrit la stratégie **local-first** de CyberGrab : socle commun de synchronisation, exigences offline par module, et règles de sécurité applicables aux paiements.

## Rappel des principes

- **Mobile-first / PWA** : l'application est installable et fonctionnelle sur mobile.
- **Local-first** : les données de travail vivent d'abord sur l'appareil, la synchronisation est un processus de convergence, pas le chemin nominal.
- **Règle absolue** : > **Un paiement n'est jamais confirmé hors ligne.**

## Socle commun de synchronisation

Le socle commun expose aux modules :

| Composant | Rôle |
| --- | --- |
| `store` (IndexedDB) | Persistance locale chiffrée au repos par la plateforme |
| `sync-engine` | Orchestration des cycles de synchronisation |
| `outbox` | File d'attente idempotente des mutations locales |
| `network-monitor` | Détection de la connectivité et reprise réseau |
| `conflict-resolver` | Détection de conflits et résolution par module |

## Exigences offline par module

| Module | Fonctionnement hors ligne | Paiement hors ligne |
| --- | --- | --- |
| Restaurant | Scan QR, consultation carte, commandes communes/individuelles, demandes de service, écran cuisine | Interdit — le paiement exige le réseau |
| Catalogue commun | Consultation, création, modification et archivage local des produits/services ; synchronisation multi-appareils versionnée | Sans paiement |\n| Boutique | Consultation catalogue, stock local, création de brouillons de vente | Interdit |
| Magasin | Inventaire, consultations, écritures locales rejouées au retour réseau | Interdit |
| Supermarché | Catalogue, pesée locale, brouillons de tickets | Interdit |
| Pharmacie | Consultation des lots/péremptions en cache, saisie locale différée | Interdit |

## IndexedDB

- Base locale unique par appareil, **cloisonnée par `commerceId`** (isolation multi-commerce).
- Object stores principaux : `catalogues`, `commandes`, `outbox`, `meta`, `sync-state`.
- Chaque enregistrement porte : `id` (UUID v4), `commerceId`, `version` (monotone), `updatedAt`, `dirty` (booléen), `idempotencyKey`.
- Les écritures sont transactionnelles : la mutation locale et son entrée dans l'`outbox` sont écrites dans la **même transaction** (jamais d'entrée orpheline).

## Service Worker

- **Précache** de la coque applicative (shell) pour un démarrage hors ligne immédiat.
- **Cache réseau d'abord** (stale-while-revalidate) pour les ressources statiques.
- **Cache API séparée** pour les référentiels métier (cartes, catalogues, tarifs) avec TTL par type de ressource.
- Aucune requête portant des données de paiement n'est mise en cache ni rejouée depuis le cache : elles passent toujours par le réseau.

## File d'attente idempotente (outbox)

Chaque mutation locale produit un job :

```json
{
  "idempotencyKey": "uuid-v4-genere-cote-client",
  "commerceId": "cm_123",
  "entity": "order",
  "operation": "create",
  "payload": { "...": "..." },
  "baseVersion": 7,
  "createdAt": "2026-12-22T10:00:00.000Z",
  "attempts": 0
}
```

Règles :

1. L'`idempotencyKey` est générée **côté client avant l'écriture locale** et réutilisée à chaque rejeu : le serveur déduplicate et un rejeu ne crée jamais un doublon.
2. Les jobs sont traités **en ordre FIFO par entité**, avec reprise sur les jobs en échec.
3. Un job réussi est marqué `ACK` et supprimé ; un job en échec conserve son `idempotencyKey` identique.
4. Les jobs sont bornés en taille et en âge ; les jobs non applicables (ex. entité supprimée) sont marqués `DISCARDED` avec trace.

## Versionnement et conflits

- Chaque entité porte une version monotone `version` + `updatedAt`.
- Le serveur renvoie `409 Conflict` lorsque `baseVersion` est obsolète, avec l'état serveur courant.
- Stratégies de résolution par entité :
  - **Last-Write-Wins** pour les attributs non critiques (noms, descriptions).
  - **Fusion par champ** pour les objets modifiables indépendamment.
  - **Réconciliation manuelle** pour les entités financières et les stocks (jamais résilies automatiquement).
- Toute résolution automatique est journalisée (entité, versions, décision, horodatage).

## Reprise réseau

1. Détection de disponibilité (`online` + sonde applicative).
2. Reprise de l'`outbox` avec backoff exponentiel et gigue (1s → 2s → 4s → … borné à 5 min).
3. Reprise des synchronisations descendantes (catalogues, tarifs, statuts).
4. Rafraîchissement des écrans dépendants une fois l'état convergé.
5. Aucune action utilisateur n'est bloquée pendant la resynchronisation.

## Tests de perte réseau

Chaque module doit être couvert par :

- Coupure réseau pendant la création d'une entité (rejeu unique, aucun doublon).
- Coupure pendant la modification d'une entité déjà synchronisée (conflit détecté).
- Coupure multi-appareils sur la même entité (résolution documentée).
- Redémarrage de l'appareil avec `outbox` non vide (persistance et reprise).
- Réponse serveur perdue après traitement (déduplication par `idempotencyKey`).
- Partition réseau prolongée puis rétablissement (ordre de convergence respecté).

Ces tests font partie de la définition de « terminé » (DoD) de chaque module.

## Synchronisation du catalogue produits\n\n- Chaque produit est identifié par un UUID stable, appartient à un seul commerce et porte une version serveur monotone.\n- Les créations, modifications et archivages sont écrits atomiquement dans IndexedDB et l’outbox ; la clé d’idempotence reste identique à chaque rejeu.\n- Le serveur applique chaque mutation dans une transaction, verrouille le commerce, déduplique par commerce + clé et refuse une clé réutilisée avec un contenu différent.\n- Une mise à jour dont `baseVersion` est obsolète retourne un conflit ; aucune écriture distante ne remplace silencieusement une fiche locale modifiée.\n- Le pull utilise un curseur signé par commerce, des pages ordonnées et des tombstones pour les archivages. Le curseur local avance dans la même transaction IndexedDB que l’application de la page.\n- Les changements locaux sont conservés si un changement distant concurrent arrive ; les jobs concernés passent en conflit et nécessitent un arbitrage.\n- `SYNC_CURSOR_SECRET` doit contenir au moins 32 octets aléatoires et être identique sur toutes les instances d’un même déploiement.\n- Les références SKU et codes-barres sont uniques dans un commerce ; les prix sont stockés en décimal avec code devise ISO 4217 saisi par le commerce.\n\n## Paiement : règle absolue

> **Un paiement n'est jamais confirmé hors ligne.**

- Le bouton de paiement est désactivé sans connexion vérifiée côté serveur.
- Aucun encaissement, aucune signature de ticket, aucune clôture d'addition payée hors ligne.
- Les données de carte ou de paiement ne sont jamais écrites dans IndexedDB ni dans l'`outbox`.
- La confirmation de paiement provient uniquement d'une réponse serveur signée et horodatée.

## Synchronisation du stock

- Les quantités sont versionnées par produit et commerce ; chaque mouvement est une écriture append-only.
- Les mouvements hors ligne utilisent l'outbox existante, une clé d'idempotence stable et un UUID de mouvement persistant.
- Le push exige une session valide, une origine autorisée et le droit inventory.adjust ; le pull exige inventory.read et utilise un curseur HMAC par commerce.
- Le serveur verrouille le commerce, contrôle la baseVersion, refuse les quantités négatives et déduplique les mouvements.
- Un conflit ou un rejet métier reste dans l'outbox et bloque la suite ; aucune fusion automatique des quantités n'est faite.
- Le cache des quantités et de l'historique permet la consultation hors ligne après une première ouverture connectée.
- Un paiement n'est jamais enregistré ou confirmé hors ligne.
