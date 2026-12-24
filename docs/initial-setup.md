# Initialisation contrôlée du premier commerce

## Objectif

Créer le premier commerce CyberGrab et son propriétaire sans exposer d'inscription publique ni de route HTTP de création de compte.

## Prérequis

1. Utiliser une base PostgreSQL dédiée à CyberGrab.
2. Configurer `DATABASE_URL` pour cette base uniquement.
3. Installer les dépendances et générer Prisma Client.
4. Appliquer les migrations avec `npm run db:migrate:deploy`.
5. Exécuter la commande depuis un terminal interactif sécurisé.

Ne réutilisez jamais la base d'un autre projet. La commande ne choisit ni ne démarre un service PostgreSQL et n'applique aucune migration.

## Exécution

```bash
npm run db:bootstrap-owner
```

La commande affiche l'hôte, le port et le nom de la base ciblée (sans afficher les identifiants de connexion). Elle demande ensuite le nom du commerce, son slug, le nom du propriétaire et son adresse e-mail. Avant toute écriture, l'opérateur doit saisir exactement `INITIALISER`. Le mot de passe est saisi deux fois sans affichage à l'écran.

Le mot de passe respecte la politique CyberGrab : 12 à 128 caractères Unicode. Il est haché avec Argon2id avant stockage. Il n'est jamais passé en argument de ligne de commande ni écrit dans les journaux.

## Garanties

- Refus si la base contient déjà au moins un commerce ou un utilisateur.
- Confirmation explicite de l'opérateur avant toute tentative d'écriture.
- Création atomique du commerce, du compte et du membership `OWNER`, avec une entrée d'audit.
- Transaction PostgreSQL au niveau d'isolation `Serializable` pour éviter deux initialisations concurrentes.
- Aucun compte, mot de passe ou jeton de session n'est créé côté navigateur.
- Aucune inscription publique ni endpoint HTTP de bootstrap.
- La commande ne supprime, ne modifie et ne réinitialise aucune donnée existante.

## Après l'initialisation

Une fois l'interface de connexion `/connexion` déployée, le propriétaire pourra se connecter avec le slug du commerce, son adresse e-mail et le mot de passe défini. La création ultérieure d'autres commerces et de leurs utilisateurs devra passer par un parcours d'administration authentifié, avec permissions et audit.

## Limite

Cette commande est un outil d'installation initiale, pas un mécanisme d'inscription destiné aux utilisateurs finaux. Elle doit être exécutée uniquement par l'opérateur qui administre la base CyberGrab.
