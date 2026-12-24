# Module catalogue produits et services

## Périmètre

Référentiel commun aux restaurants, boutiques, supermarchés, pharmacies et activités de services. Une fiche comprend nom, description, catégorie libre, SKU, code-barres, type produit/service, unité, prix décimal, devise ISO 4217, état et indicateur de suivi de stock. Le stock réel, les taxes, variantes, lots, péremptions, recettes et paiements sont des modules ultérieurs.

## Autorisations

- OWNER / ADMIN : lecture, création, modification et archivage.
- MANAGER : lecture, création et modification.
- STAFF : lecture seule.
- Toutes les autorisations sont revalidées côté serveur sur l’adhésion active au commerce courant.

## Isolation et données

Product est toujours rattaché à un commerce. SKU et code-barres sont uniques par commerce (plusieurs valeurs nulles restent autorisées). Les prix sont stockés en DECIMAL(12,2) ; le code devise est requis et n’est pas supposé globalement identique entre les commerces. L’archivage conserve l’enregistrement et sa trace de changement.

## API

- GET /api/products : lecture des fiches du commerce authentifié, sans cache.
- POST /api/sync/products/push : push de 1 à 50 mutations produit ; requiert session, Origin same-origin, JSON, identifiant d’appareil et clés d’idempotence.
- GET /api/sync/products/pull?cursor=…&limit=… : pull paginé (1–200) avec curseur signé, limité au commerce authentifié.

Le serveur vérifie les permissions, l’appartenance du produit au commerce, le contenu, la version de base et les clés d’idempotence. Un doublon avec payload identique retourne le résultat initial ; une clé réutilisée avec un contenu différent est rejetée. Les changements sont consignés dans ProductChange et les mutations traitées dans ProductMutation.

## Fonctionnement hors ligne

- Base IndexedDB cybergrab-local-v1:<commerceId> ; le commerce courant est vérifié avant toute mutation locale.
- Lecture depuis le cache local ; création, modification et archivage sont écrits atomiquement avec un job outbox.
- L’identifiant produit est généré une seule fois côté appareil et reste identique après synchronisation.
- Le client pousse les jobs produit dans l’ordre de l’entité, réutilise la clé d’idempotence et acquitte uniquement avec le bail actif.
- Le pull applique les changements et le curseur dans une transaction locale. Un changement distant concurrent ne remplace pas une fiche locale sale : il marque les jobs concernés en conflit.\n- L’interface propose explicitement de conserver la version serveur ou de rebaser la version locale sur la dernière version serveur ; le choix local génère de nouvelles clés d’idempotence.
- Les erreurs temporaires utilisent le backoff existant ; les rejets permanents et conflits sont conservés pour arbitrage.
- Les données locales ne sont pas une sauvegarde et ne sont pas chiffrées au repos par l’application.

## Configuration

SYNC_CURSOR_SECRET : secret HMAC d’au moins 32 octets aléatoires, partagé par toutes les instances du même environnement. Ne jamais utiliser la valeur d’exemple en production.

## Limites et suites

Le module ne gère pas encore les mouvements de stock, les variantes, les images, les taxes, les promotions, les recettes ni les paiements. trackInventory prépare le rattachement au futur module inventaire sans inventer de quantité disponible. Les conflits restent visibles jusqu’à une décision explicite de l’utilisateur ; aucun arbitrage automatique n’est effectué.
