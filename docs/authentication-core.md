# Fondation du service d'authentification

## Périmètre livré dans cette étape

- Client Prisma unique côté serveur, réutilisé en développement pour éviter les connexions multiples lors du rechargement.
- Hachage et vérification des mots de passe Argon2id (19 MiB, 2 itérations, parallélisme 1).
- Normalisation des e-mails et politique de mot de passe de 12 à 128 caractères Unicode.
- Jetons de session aléatoires de 256 bits ; seule l'empreinte SHA-256 est persistée dans `sessions`.
- Sessions limitées à 12 heures, liées à un utilisateur, un commerce et un membership précis.
- Vérification de l'état utilisateur, commerce et membership à chaque résolution de session ; expiration et révocation côté serveur.
- Écriture de `lastSeenAt` limitée à une fois toutes les cinq minutes.

## Limites explicites

Cette étape ne publie pas encore de routes HTTP et ne crée aucun compte. Les fonctions de service sont une fondation serveur, pas un parcours d'authentification utilisable en production.

Avant d'exposer une route de connexion, les lots suivants doivent être livrés et testés :

1. Limitation de débit persistante et atomique, par compte et par origine/IP, adaptée à plusieurs instances.
2. Vérification stricte de l'en-tête Origin/Fetch Metadata pour les mutations et politique CSRF documentée.
3. Routes de connexion, session courante et déconnexion avec cookie HttpOnly, SameSite=Lax, Secure en production, Path=/.
4. Création initiale du commerce et de son propriétaire par un flux contrôlé ; pas d'inscription publique implicite.
5. Tests d'intégration PostgreSQL des sessions, de la révocation, de l'isolation commerce/membership et des comptes désactivés.

Aucun jeton d'authentification ne doit être placé dans localStorage, IndexedDB, outbox ou cache Service Worker. La PWA existante et ses mécanismes hors ligne ne sont pas modifiés.

## Frontière serveur

Les modules d'authentification qui accèdent à Prisma ou aux secrets serveur importent `server-only`. Ce paquet est une dépendance de production déclarée dans `package.json` et verrouillée dans `package-lock.json` afin que la frontière serveur soit vérifiable aussi bien au build que dans les tests Node exécutés avec la condition `react-server`.
