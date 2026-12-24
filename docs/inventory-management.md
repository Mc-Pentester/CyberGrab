# Gestion des stocks

## Périmètre livré
- Quantité courante par produit suivi en stock, dans le périmètre d'un commerce.
- Mouvements d'entrée, de sortie, ajustements positifs/négatifs et comptages physiques ponctuels ; quantités décimales jusqu'à trois décimales.
- Motif obligatoire, référence facultative, auteur, appareil, date, quantité après mouvement et version.
- Historique append-only : une correction est un nouveau mouvement, jamais une édition.
- Refus des sorties qui rendraient le stock négatif.
- Permissions revalidées côté serveur : OWNER, ADMIN et MANAGER ajustent ; STAFF consulte uniquement.
- Idempotence durable par commerce + clé, verrouillage transactionnel et contrôle de version.

## Offline et multi-appareils
- Les quantités mises en cache et les mouvements en attente sont enregistrés dans IndexedDB cloisonné par commerce.
- La mutation locale et son entrée outbox sont atomiques ; UUID du mouvement et clé d'idempotence sont persistants.
- À la reconnexion, les mouvements sont poussés puis les changements distants téléchargés.
- Le serveur refuse une baseVersion obsolète ; le mouvement passe en conflit et n'est pas réessayé automatiquement.
- Aucun mouvement conflictuel n'est fusionné automatiquement : il faut vérifier le stock réel et saisir un nouvel ajustement.
- Le cache local permet de consulter le dernier état connu. La première ouverture et l'authentification nécessitent une connexion.
- Aucun paiement n'est stocké ni rejoué par ce module.

## Limites
- Un seul emplacement logique par commerce ; multi-entrepôts et transferts inter-sites viendront ensuite.
- Pas encore de sessions de comptage multi-utilisateurs, lots, numéros de série, péremptions, réservations, seuils d'alerte ou valorisation.
- Quantité décimale à trois décimales ; unités métier définies dans le catalogue.
- La suppression physique d'un produit ayant des mouvements est empêchée par la relation historique.

## Configuration
Le pull nécessite SYNC_CURSOR_SECRET (au moins 32 octets aléatoires, identique sur toutes les instances), déjà utilisé par le catalogue.
