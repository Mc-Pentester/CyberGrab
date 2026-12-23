# Fondation du service d'authentification

## Périmètre livré dans cette étape

- Client Prisma unique côté serveur, réutilisé en développement pour éviter les connexions multiples lors du rechargement.
- Hachage et vérification des mots de passe Argon2id (19 MiB, 2 itérations, parallélisme 1).
- Normalisation des e-mails et politique de mot de passe de 12 à 128 caractères Unicode.
- Jetons de session aléatoires de 256 bits ; seule l'empreinte SHA-256 est persistée dans sessions.
- Sessions limitées à 12 heures, liées à un utilisateur, un commerce et un membership précis.
- Vérification de l'état utilisateur, commerce et membership à chaque résolution de session ; expiration et révocation côté serveur.
- Écriture de lastSeenAt limitée à une fois toutes les cinq minutes.

## Limitation persistante des tentatives

Le compteur login_rate_limits est stocké dans PostgreSQL et partagé entre toutes les instances. Les incréments utilisent INSERT ... ON CONFLICT DO UPDATE dans une transaction : les requêtes concurrentes ne peuvent pas contourner le seuil.

Valeurs par défaut :
- 5 tentatives par identifiant de compte sur 15 minutes ;
- 20 tentatives par adresse IP sur 15 minutes.

Les identifiants sont HMAC-SHA-256 avec un secret serveur distinct. Aucune adresse IP ni adresse e-mail brute n'est enregistrée dans cette table. Le secret LOGIN_RATE_LIMIT_SECRET doit contenir au moins 32 octets aléatoires ; le service échoue explicitement si le secret est absent ou trop court.

Le futur endpoint doit fournir l'adresse IP issue d'un proxy/ingress de confiance. Le service ne lit volontairement pas X-Forwarded-For ni aucun en-tête client. Ne jamais faire confiance à ces en-têtes sans configuration explicite des proxies de confiance.

Le service consomme les deux compteurs dans une même transaction et renvoie la dimension bloquante ainsi que le délai de réessai. Le nettoyage des lignes expirées est disponible via pruneExpiredLoginRateLimits ; il devra être planifié côté exploitation.

## Limites explicites

Cette étape ne publie pas encore de routes HTTP et ne crée aucun compte. Les fonctions de service sont une fondation serveur, pas un parcours d'authentification utilisable en production.

Avant d'exposer une route de connexion, les lots suivants doivent être livrés et testés :
1. Appeler la limitation de débit depuis la route avec une IP obtenue d'un proxy de confiance.
2. Vérification stricte de l'en-tête Origin/Fetch Metadata pour les mutations et politique CSRF documentée.
3. Routes de connexion, session courante et déconnexion avec cookie HttpOnly, SameSite=Lax, Secure en production, Path=/.
4. Création initiale du commerce et de son propriétaire par un flux contrôlé ; pas d'inscription publique implicite.
5. Tests d'intégration PostgreSQL des sessions, de la révocation, de l'isolation commerce/membership et des comptes désactivés.

Aucun jeton d'authentification ne doit être placé dans localStorage, IndexedDB, outbox ou cache Service Worker. La PWA existante et ses mécanismes hors ligne ne sont pas modifiés.

## Frontière serveur

Les modules d'authentification qui accèdent à Prisma ou aux secrets serveur importent server-only. Ce paquet est une dépendance de production déclarée dans package.json et verrouillée dans package-lock.json afin que la frontière serveur soit vérifiable aussi bien au build que dans les tests Node exécutés avec la condition react-server.
