# Socle de stockage local — première livraison

Cette livraison fournit une première couche technique réutilisable. Elle ne constitue pas encore un moteur de synchronisation réseau et ne rend aucun écran métier utilisable hors ligne à elle seule.

## Isolation et ouverture

- Une base IndexedDB distincte est ouverte par commerce : `cybergrab-local-v1:<commerceId encodé>`.
- Le navigateur isole naturellement les données par origine et profil/appareil. Aucun identifiant d'appareil n'est considéré comme une preuve d'identité ou d'autorisation.
- L'ouverture refuse un identifiant de commerce vide et l'outbox vérifie que la base ouverte correspond au commerce demandé.
- Les magasins initiaux sont `records`, `outbox` et `meta`.

## Écriture locale atomique

`enqueueLocalMutation` écrit l'état local et le job outbox dans une seule transaction IndexedDB. Si l'une des écritures échoue, la transaction est annulée.

Les opérations admises sont limitées à des entités métier explicitement énumérées. Les paiements ne sont pas un type d'entité accepté par cette API.

Une modification ou suppression exige un enregistrement local existant. La version serveur (`baseVersion`) est conservée séparément de la révision locale (`version`). Pour une protection optimiste locale, l'appelant peut fournir `expectedLocalVersion`, qui doit correspondre à la révision locale courante. Les créations ne peuvent pas écraser une entité déjà présente et non supprimée.

Chaque mutation reçoit une clé d'idempotence UUID générée côté client. Une clé fournie par l'appelant doit être non vide et est protégée par un index unique dans IndexedDB.

## Traitement de l'outbox

- La prise d'un job pose un bail temporaire et un jeton de possession aléatoire. À chaque reprise après expiration, le jeton change ; un ancien worker ne peut donc ni acquitter ni reclasser le job repris.
- Chaque job reçoit un numéro de séquence transactionnel monotone partagé entre les onglets du même commerce. Les jobs sont ordonnés par entité et identifiant : un job antérieur non acquitté bloque les suivants de la même entité.
- Les erreurs temporaires utilisent un backoff exponentiel plafonné à cinq minutes.
- Un conflit est conservé dans l'outbox et bloque les mutations suivantes de la même entité. Aucune relance automatique ne réécrit les données : la résolution métier explicite reste à implémenter avant d'activer un module.
- Les payloads sont limités à 256 Ko pour éviter qu'une opération unique monopolise le stockage local.
- L'acquittement exige le jeton du bail actif et une version serveur. Les réponses tardives d'un ancien worker sont rejetées, les régressions de version serveur sont refusées, les jobs suivants sont rebasés et la ligne locale reste sale si une mutation plus récente existe.

## Limites actuelles

- Aucun endpoint serveur ne consomme encore ces jobs.
- Aucun téléchargement des changements serveur, authentification de synchronisation, résolution d'un conflit distant ou coordination multi-appareils n'est livré.
- La persistance navigateur n'est pas une garantie de chiffrement au repos. Les données sensibles ne doivent pas être enregistrées dans ces magasins sans stratégie de protection validée.
- Les données peuvent être supprimées par l'utilisateur, le navigateur ou le système d'exploitation ; cette couche n'est pas une sauvegarde.
- La disponibilité IndexedDB et `crypto.randomUUID` dépend d'un navigateur compatible et d'un contexte sécurisé.

## Étapes de validation restantes

Les tests d'intégration IndexedDB simulé couvrent désormais l'écriture atomique, les clés d'idempotence dupliquées, la reprise après expiration du bail, le rejet des réponses tardives, le maintien des mutations concurrentes, le rebasage de version, le blocage après conflit et la persistance après réouverture. Un test multi-onglets dans de vrais contextes navigateur reste à ajouter avant activation métier.

La synchronisation serveur doit ensuite être conçue avec authentification, autorisation par commerce, déduplication persistante côté serveur et contrôle de version atomique. Aucun paiement ne sera confirmé ou rejoué hors ligne.
