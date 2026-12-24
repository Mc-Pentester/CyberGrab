# Gestion des clients

Le module Clients est isolé par commerce et réutilise le protocole de synchronisation local-first existant.

## Données

Chaque fiche contient un identifiant stable, nom ou raison sociale, e-mail, téléphone, adresse, identifiant fiscal, notes, statut, version serveur et dates de création/modification. Les champs facultatifs peuvent rester vides. L'archivage est réversible côté interface et ne supprime pas physiquement la fiche.

Les identifiants de clients sont générés côté appareil avec `crypto.randomUUID()`. Les données sont conservées dans IndexedDB, dans la base dédiée au commerce courant.

## Permissions

- OWNER et ADMIN : lecture, création, modification et archivage.
- MANAGER : lecture, création et modification.
- STAFF : lecture seule.

Toutes les routes revalident la session, le commerce actif, l'adhésion active et la permission en base. Une mutation ne peut pas accéder aux clients d'un autre commerce.

## Synchronisation

- Écritures locales et insertion de l'opération dans l'outbox dans le même commit IndexedDB.
- Clé d'idempotence stable au rejeu ; registre serveur par commerce et empreinte du payload.
- Push par lots via `POST /api/sync/customers/push`.
- Pull paginé via `GET /api/sync/customers/pull`, curseur HMAC signé avec `SYNC_CURSOR_SECRET`.
- Version serveur incrémentée pour chaque modification ; une baseVersion obsolète renvoie un conflit.
- Les changements distants ne remplacent jamais une fiche locale modifiée ; les jobs correspondants sont marqués en conflit.
- Le curseur et les changements d'une page sont appliqués dans une même transaction IndexedDB.
- Les opérations en attente sont reprises à la reconnexion ; les paiements ne font pas partie de ce module.

## Limites actuelles

Le chargement initial de l'espace nécessite une session serveur valide. Une fois l'écran Clients ouvert et les données mises en cache, les lectures et modifications sont disponibles hors ligne. La résolution interactive des conflits entre version locale et version serveur reste à ajouter ; les données conflictuelles sont conservées et signalées sans écrasement automatique.

## Configuration

Le pull requiert `SYNC_CURSOR_SECRET` d'au moins 32 octets aléatoires, identique sur toutes les instances. Déployer la migration `20261223000400_customer_management` avant d'activer le module.
