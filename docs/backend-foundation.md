# Fondation PostgreSQL et Prisma

## Périmètre de cette étape

Cette PR introduit le modèle de données serveur, sa migration initiale et la validation du schéma Prisma. Elle ne prétend pas livrer l'authentification ni un tableau de bord opérationnels : ceux-ci seront construits sur cette base dans des PR suivantes.

## Modèle multi-commerce

- `Commerce` : espace commercial et état de disponibilité.
- `User` : identité globale avec adresse e-mail unique et hash de mot de passe uniquement.
- `Membership` : rattachement explicite d'un utilisateur à un commerce et rôle dans ce commerce.
- `Session` : session opaque, commerce et membership ciblés, empreinte du jeton stockée plutôt que le jeton brut.
- `PasswordResetToken` : empreinte du jeton de réinitialisation, expiration et usage unique.
- `AuditLog` : journal des actions par commerce.

Les rôles initiaux sont OWNER, ADMIN, MANAGER et STAFF. Les permissions effectives seront centralisées côté serveur et testées dans la PR d'authentification ; l'interface ne sera jamais une frontière de sécurité.

## Sécurité à appliquer dans les routes

- Hachage des mots de passe Argon2id.
- Cookies de session `HttpOnly`, `Secure` en production et `SameSite=Lax`, rotation et révocation serveur.
- Jetons de session et de réinitialisation générés avec un CSPRNG ; seule leur empreinte est persistée.
- Limitation de débit sur connexion et récupération ; réponse de récupération non révélatrice de l'existence d'un compte.
- Vérification de l'état du compte, du commerce et du membership sur chaque requête.
- Validation de l'origine/CSRF pour les mutations authentifiées.
- Aucun jeton d'authentification dans localStorage, IndexedDB, outbox ou cache Service Worker.

## Migration et configuration

La migration crée uniquement les tables du socle. Elle ne crée aucun compte, aucun commerce et ne contient aucune donnée réelle. La connexion exige `DATABASE_URL` fourni dans l'environnement d'exécution ; aucun secret ni fichier .env ne doit être commité.

Appliquer la migration avec Prisma Migrate après configuration et sauvegarde de la base cible. Ne jamais exécuter `db push` sur une base de production.

## Hors ligne et tableau de bord

Les données de session restent côté serveur et dans un cookie protégé. Le cache PWA existant n'est pas étendu aux réponses authentifiées. Le futur tableau de bord affichera des états vide/chargement/erreur/hors ligne et ne présentera aucune statistique inventée. Les agrégats seront calculés sur des données du commerce autorisé.
