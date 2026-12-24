# Fondation du service d'authentification

## Services et sessions

- Client Prisma unique côté serveur.
- Hachage et vérification des mots de passe Argon2id (19 MiB, 2 itérations, parallélisme 1).
- Normalisation des e-mails et politique de mot de passe de 12 à 128 caractères Unicode.
- Jetons de session aléatoires de 256 bits ; seule l'empreinte SHA-256 est persistée dans PostgreSQL.
- Sessions limitées à 12 heures, liées à un utilisateur, un commerce et un membership précis.
- Vérification de l'état utilisateur, commerce et membership à chaque résolution de session ; expiration et révocation côté serveur.
- Cookie `cybergrab_session` HttpOnly, SameSite=Lax, Path=/ et Secure en production.
- Aucun jeton d'authentification dans localStorage, IndexedDB, outbox ou cache Service Worker.

## Limitation persistante des tentatives

Le compteur `login_rate_limits` est stocké dans PostgreSQL et partagé entre toutes les instances. Les incréments utilisent `INSERT ... ON CONFLICT DO UPDATE` dans une transaction.

Valeurs par défaut :
- 5 tentatives par identifiant de compte sur 15 minutes ;
- 20 tentatives par adresse IP sur 15 minutes.

Les identifiants sont HMAC-SHA-256 avec un secret serveur distinct. Aucune adresse IP ni adresse e-mail brute n'est enregistrée. `LOGIN_RATE_LIMIT_SECRET` doit contenir au moins 32 octets aléatoires. Les adresses IPv6 sont normalisées avant calcul du compteur.

Le nettoyage borné des lignes expirées est disponible via `pruneExpiredLoginRateLimits` ; il devra être planifié côté exploitation.

## Protections des mutations HTTP

Les routes de connexion et de déconnexion exigent :
1. un en-tête `Origin` présent et égal à l'origine canonique de l'application ;
2. si `Sec-Fetch-Site` est présent, sa valeur doit être `same-origin` ou `none` ;
3. pour la connexion, un corps JSON uniquement, limité à 16 Kio ;
4. des réponses avec `Cache-Control: no-store`.

Une origine absente, invalide ou différente est rejetée en HTTP 403. Les requêtes cross-site et same-site provenant d'une autre origine sont également rejetées. Cette protection s'applique à la connexion et à la déconnexion ; la consultation de session est un GET sans mutation et n'expose jamais le jeton.

En production, `APP_ORIGIN` doit être configuré avec l'origine publique exacte, sans chemin, par exemple `https://app.example.com`. L'application refuse le parcours de mutation si cette configuration manque ou est invalide.

## Adresse IP et proxy de confiance

Le runtime Next.js ne fournit pas directement l'adresse distante du socket dans un handler App Router. La route de connexion n'utilise donc jamais `X-Forwarded-For`. En production, `TRUSTED_CLIENT_IP_HEADER` doit désigner l'un des en-têtes autorisés : `x-real-ip`, `cf-connecting-ip` ou `true-client-ip`.

**Condition impérative :** le proxy/ingress en amont doit supprimer toute valeur entrante de cet en-tête et injecter lui-même l'adresse IP réelle du client. Ne configurez pas ce paramètre si cette garantie n'est pas assurée. Une valeur absente, multiple ou invalide provoque un refus fermé (HTTP 503), plutôt que de désactiver la limite IP. En développement non-production, l'adresse de boucle locale est utilisée si aucun en-tête de confiance n'est configuré.

## Routes exposées

- `POST /api/auth/login` : reçoit `email`, `password`, `commerceSlug` en JSON ; renvoie les informations publiques de session et pose le cookie HttpOnly. Le jeton n'est jamais inclus dans le JSON. Échecs : 400, 401, 403, 415, 429 (avec `Retry-After`) ou 503.
- `GET /api/auth/session` : renvoie l'état de session, sans cache ; une session invalide entraîne la suppression du cookie.
- `POST /api/auth/logout` : révoque la session côté serveur et supprime le cookie ; mutation protégée par Origin/Fetch Metadata.

Aucune inscription publique ni création de commerce/propriétaire n'est exposée dans ce lot.

## Limites et prochaines étapes

- Le déploiement doit renseigner `APP_ORIGIN`, `LOGIN_RATE_LIMIT_SECRET`, `DATABASE_URL` et un `TRUSTED_CLIENT_IP_HEADER` correctement injecté par l'ingress avant d'activer la connexion en production.
- La création initiale du commerce et de son propriétaire doit passer par un flux contrôlé, non public.
- Les tests d'intégration PostgreSQL doivent couvrir création/résolution/révocation des sessions, isolation commerce/membership et comptes désactivés.
- Ajouter ensuite l'interface de connexion mobile-first et les parcours de changement/réinitialisation de mot de passe.

La PWA, son Service Worker, IndexedDB et l'outbox ne sont pas modifiés. Le Service Worker exclut déjà les chemins `/api/` de son cache.

## Gestion des utilisateurs et des permissions

Les adhésions sont strictement limitées au commerce de la session courante. Les comptes utilisateurs peuvent être communs à plusieurs commerces, mais chaque rôle et état actif est porté par une adhésion distincte. Les réponses API ne contiennent jamais de hash de mot de passe.

### Matrice des rôles

| Rôle de l'acteur | Peut attribuer | Peut gérer les adhésions |
| --- | --- | --- |
| OWNER | ADMIN, MANAGER, STAFF | ADMIN, MANAGER, STAFF et autres OWNER |
| ADMIN | MANAGER, STAFF | MANAGER, STAFF |
| MANAGER | STAFF | STAFF |
| STAFF | aucun | aucune |

Aucun rôle ne peut créer ou attribuer OWNER depuis l'interface. Un propriétaire ne peut pas se désactiver lui-même et le dernier propriétaire actif ne peut pas être désactivé. Les utilisateurs ne peuvent pas modifier leur propre adhésion.

### API et sécurité

- `GET /api/users` : liste uniquement les adhésions du commerce de la session.
- `POST /api/users` : crée un compte ou rattache un compte existant actif à ce commerce ; les doublons d'adhésion sont refusés.
- `PATCH /api/users/:membershipId` : modifie le rôle et/ou l'état actif dans le commerce courant.
- `POST /api/auth/change-password` : exige le mot de passe actuel, valide le nouveau (12 à 128 caractères Unicode), le hache avec Argon2id, révoque toutes les sessions de l'utilisateur et supprime le cookie courant.

Toutes les mutations vérifient Origin/Fetch Metadata et utilisent des corps JSON bornés. Les autorisations sont revalidées en base dans la transaction ; un identifiant d'adhésion d'un autre commerce n'est jamais modifiable. Les changements de rôle ou désactivations révoquent les sessions associées. Les créations, changements de rôle, désactivations et changements de mot de passe sont consignés dans AuditLog sans secret.

### Limites explicites

La création d'un nouveau compte demande un mot de passe initial que l'administrateur doit transmettre de manière sécurisée. Si l'adresse existe déjà, ce mot de passe fourni n'est pas utilisé et le mot de passe existant reste inchangé. Les invitations e-mail, réinitialisations autonomes et synchronisation offline des comptes ne sont pas incluses. Les opérations de sécurité nécessitent le serveur en ligne.

## Journal d'audit

- `GET /api/audit-logs` expose uniquement la lecture paginée des événements du commerce lié à la session.
- La permission `audit.read` est réservée aux rôles OWNER et ADMIN. Le contrôle est effectué dans la page et revalidé côté service sur l'adhésion active en base.
- Filtres disponibles : recherche sur action/type/identifiant d'entité, action exacte, type d'entité, date de début et date de fin.
- Les événements sont triés du plus récent au plus ancien. Le service impose une pagination bornée (25 par défaut, 100 maximum).
- Le modèle AuditLog existant est réutilisé : aucune migration ni changement de schéma n'est nécessaire.
- Les métadonnées sont filtrées avant réponse ; les clés liées aux mots de passe, jetons, secrets, empreintes, cookies, autorisations et identifiants API ne sont jamais exposées.
- Les entrées ne disposent d'aucune route de mutation ou suppression dans l'interface. Le journal est disponible en ligne uniquement et n'est pas mis en cache par le Service Worker.
- Les services enregistrent également la création et la révocation des sessions. Les événements de gestion d’accès et de changement de mot de passe sont conservés dans la même table et filtrés par commerce.
- Les informations d’acteur sont résolues uniquement si cet utilisateur possède aussi une adhésion au commerce courant.
