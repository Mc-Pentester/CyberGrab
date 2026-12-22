# Sécurité

Politiques de sécurité applicables à l'ensemble des modules CyberGrab (restaurants, boutiques, magasins, supermarchés, pharmacies).

## Règle absolue — paiements

> **Un paiement n'est jamais confirmé hors ligne.**

- Aucun encaissement, aucun ticket signé, aucune clôture d'addition hors ligne.
- Aucune donnée de paiement (PAN, CVV, jeton de paiement) n'est écrite dans IndexedDB, le cache du Service Worker ou la file d'attente `outbox`.
- La confirmation provient exclusivement d'une réponse serveur authentifiée et horodatée.

## Secrets et configuration

- Aucun secret dans le dépôt : ni clés API, ni mots de passe, ni `.env`, ni certificats.
- Le fichier `.env` et ses variantes (`.env.local`, `.env.*.local`) sont exclus par `.gitignore`.
- Les secrets de déploiement vivent dans le gestionnaire de secrets de l'environnement (variables d'environnement, coffre-fort de secrets).
- Un secret soupçonné d'exposition est révoqué immédiatement puis fait l'objet d'une rotation.
- Aucun secret n'est loggé, ni côté client ni côté serveur.

## Isolation multi-commerce

- Chaque enregistrement, requête et cache est cloisonné par `commerceId`.
- Le serveur vérifie l'appartenance de l'utilisateur au commerce sur **chaque** requête (pas seulement à l'authentification).
- Les caches du Service Worker et les bases IndexedDB sont namespace par commerce : aucune fuite croisée possible, même sur un appareil mutualisé.
- Un jeton de table ou un QR d'un commerce ne peut pas ouvrir une session sur un autre commerce.

## Authentification et sessions

- Jetons à durée de vie courte avec rafraîchissement (rotation) côté serveur.
- Déconnexion et révocation explicites; les sessions de table sont révoquées à chaque clôture.
- Les identifiants de session de client restaurant (multi-clients par table) sont temporaires, à périmètre table, et ne donnent jamais accès aux données de gestion du commerce.

## Jetons QR opaques

- Le QR d'une table contient un **jeton opaque** : aucun identifiant métier, aucun prix, aucune donnée personnelle en clair.
- Validation systématique **côté serveur** (existence, table, état actif, périmètre commerce).
- Révocation et régénération possibles sans impact sur les autres tables.
- Journalisation des scans (jeton, table, horodatage) pour détection d'usage anormal.
- Limitation de débit (rate limiting) sur l'endpoint de validation des jetons.

## Données locales (IndexedDB / Service Worker)

- Base locale cloisonnée par commerce et purgeable à la déconnexion d'un appareil.
- Aucune donnée sensible de tiers (clients, patients, ordonnances) mise en cache au-delà du strict nécessaire au module.
- Cache du Service Worker limité aux ressources applicatives et aux référentiels métier ; aucune réponse de paiement en cache.
- Purge locale possible et immédiate à la demande du gérant.

## Transports et intégrité

- TLS obligatoire pour toutes les communications (HSTS activé).
- Les mutations synchronisées portent une signature d'intégrité et une `idempotencyKey` : rejeu impossible, altération détectable.
- Horodatage serveur de référence pour toutes les opérations financières.

## Journalisation et audit

- Audit de toute modification sensible : auteur, horodatage, avant/après, motif (notamment annulations en cuisine et gestes commerciaux).
- Les journaux ne contiennent ni secret ni donnée de paiement.
- Rétention limitée, accès aux journaux restreint et tracé.

## Dépendances et chaîne d'approvisionnement

- Dépendances verrouillées (`lockfile`) et auditées régulièrement ; mises à jour de sécurité prioritaires.
- Builds et artefacts (`dist`, `build`, `node_modules`, `*.log`, `.DS_Store`) exclus du dépôt via `.gitignore`.
- Aucun artifact de build n'est committé manuellement.

## Gestion des incidents

1. Confinement (révocation de jetons, désactivation de session).
2. Évaluation de l'étendue (commerce impacté, périmètre des données).
3. Correction et rotation des credentials concernés.
4. Post-mortem écrit et suivi des actions correctives.

## Signalement d'une vulnérabilité

Merci de ne pas ouvrir d'issue publique pour une vulnérabilité. Contactez les mainteneurs par le canal privé indiqué dans la documentation interne du projet, en détaillant la reproduction et l'impact.
