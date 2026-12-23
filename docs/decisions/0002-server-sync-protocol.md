# ADR 0002 — Protocole de synchronisation serveur

- Statut : proposé, contrat client validable ; backend non encore implémenté.
- Version du protocole : 1.

## Objectif

Définir un contrat push/pull indépendant du moteur de persistance afin que le client local-first puisse synchroniser plusieurs appareils sans perte, duplication ni fuite entre commerces.

## Push

- Endpoint cible : `POST /api/sync/push`.
- Le client transmet un identifiant d'appareil et un lot de 1 à 50 mutations.
- Chaque mutation conserve sa `idempotencyKey` lors de tous les rejeux.
- Le serveur doit dédupliquer durablement par commerce + clé d'idempotence et retourner le résultat initial pour un doublon, même après perte de la réponse précédente.
- Chaque mutation transporte `baseVersion` et `localVersion`. Le serveur applique une mise à jour conditionnelle atomique ; une version de base obsolète produit un résultat `conflict`, jamais un écrasement silencieux.
- Résultats par mutation : `applied`, `duplicate`, `conflict` ou `rejected`. Un rejet permanent n'est pas retenté automatiquement.
- Les lots peuvent être partiellement appliqués ; chaque résultat est corrélé à sa clé d'idempotence.

## Pull

- Endpoint cible : `GET /api/sync/pull`.
- Le curseur est opaque, stable et propre au commerce ; le serveur l'associe au journal ordonné des changements.
- Les réponses sont paginées (100 par défaut, 200 maximum) et incluent les suppressions sous forme de tombstones.
- Le client n'avance son curseur local qu'après application transactionnelle de toute la page reçue.
- Les appareils ont des curseurs indépendants. Une reconnexion ou une reprise après crash reprend depuis le dernier curseur acquitté.

## Isolation et authentification

- Le commerce actif provient du contexte d'authentification et de l'adhésion vérifiée côté serveur, jamais d'une valeur `commerceId` fournie comme autorité par le client.
- Le serveur vérifie l'accès au commerce et à l'appareil sur chaque push et pull.
- Les mutations ne peuvent pas changer de commerce ni usurper l'auteur.
- Les clés d'idempotence sont uniques dans le périmètre du commerce ; les réponses enregistrées sont liées à l'empreinte du contenu pour refuser la réutilisation d'une clé avec un payload différent.
- TLS obligatoire ; aucun secret ou donnée de paiement dans les journaux.

## Ordre et conflits métier

- L'ordre est garanti par entité ; les dépendances entre entités doivent être validées explicitement.
- Aucun « last write wins » pour stock, commandes, ventes ou données financières.
- Un conflit est conservé et nécessite une résolution métier explicite.
- Les paiements restent hors du protocole offline : aucun encaissement ni confirmation de paiement ne peut être poussé depuis l'outbox.

## Limites de cette première tranche

Cette ADR et les validateurs TypeScript définissent le contrat et rejettent les entrées malformées. Ils ne constituent pas un backend : aucune route réseau, authentification, base de données, déduplication persistante ou journal de changements n'est créée dans cette tranche.

Avant les endpoints, choisir et valider la persistance serveur et son modèle transactionnel. Le schéma minimal devra inclure un registre d'idempotence, un journal append-only des changements, les curseurs d'appareils, les versions par entité et les contraintes de cloisonnement multi-commerce.
