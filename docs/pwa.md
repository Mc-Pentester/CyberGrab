# Fondation PWA CyberGrab

## Ce qui est livré dans cette étape

- Manifeste Web généré par Next.js à l'adresse `/manifest.webmanifest`.
- Métadonnées d'installation et icône SVG CyberGrab.
- Enregistrement du Service Worker uniquement en production.
- Mise en cache de la page de secours hors ligne, du manifeste, de l'icône et des ressources statiques versionnées de Next.js.
- Repli des navigations vers `/hors-ligne` lorsque le réseau est indisponible.
- Exclusion explicite des API, des données Next.js dynamiques et des images optimisées du traitement de cache.
- Nettoyage limité aux anciennes caches dont le nom commence par `cybergrab-pwa-`.

## Limites actuelles

Cette étape constitue uniquement la coque PWA et le secours de navigation. Elle ne fournit pas encore :
- de registre métier IndexedDB ;
- de file outbox durable ou de moteur de synchronisation ;
- de stratégie de conflits multi-appareils ;
- de mode hors ligne pour les ventes, stocks, commandes ou données clients.

Ces fonctions doivent être livrées module par module et testées avant d'être annoncées comme disponibles. Aucun paiement ne sera créé, mis en file ou confirmé hors ligne.

## Vérifications à effectuer sur appareil

1. Installer l'application depuis le navigateur compatible.
2. Ouvrir CyberGrab une première fois avec le réseau.
3. Activer le mode avion puis naviguer vers une page.
4. Vérifier l'affichage de la page « hors ligne ».
5. Réactiver le réseau et vérifier le retour normal.
6. Vérifier qu'aucune réponse API ni donnée métier privée n'est stockée dans le cache du Service Worker.
