# Spécification module Restaurant & QR

Spécification fonctionnelle du module **Restaurant** de CyberGrab : QR par table, prise de commandes hors ligne, écran cuisine, addition partagée et clôture.

Règle absolue rappelée : > **Un paiement n'est jamais confirmé hors ligne.**

## 1. QR individuel par table

- Chaque table dispose d'un **QR code unique et individuel** (jamais partagé entre deux tables).
- Le QR encode une URL courte pointant vers l'entrée du menu pour cette table.
- Le QR est régénéré (jeton révoqué / nouveau jeton) à la demande du gérant, sans réimpression des autres tables.
- Le plan de salle est géré par commerce : zones, tables, capacité, statut (libre, occupée, encaissée).

## 2. Scan sans installation

- Le scan s'effectue **depuis l'appareil photo natif du client ou le navigateur**, sans installation d'application.
- L'ouverture est instantanée : la carte est servie par le Service Worker depuis le cache si le réseau est dégradé.
- Aucune donnée sensible n'est exposée dans l'URL publique du QR.

## 3. Jeton opaque validé côté serveur

- Le QR contient un **jeton opaque** (aléatoire, non devinable, sans donnée métier encodée en clair) : ni `tableId`, ni prix, ni identifiant de client.
- Le jeton est **validé côté serveur** à chaque ouverture de session de table : existence, association à la table, étatus actif/révoqué.
- Le serveur renvoie le contexte minimal (identifiant de table, plan de salle, carte du jour) après validation.
- Les jetons sont révocables et journalisés ; un jeton invalide ou révoqué renvoie une erreur explicite et une redirection vers la page de table par défaut.

## 4. Plusieurs clients par table

- Une session de table peut accueillir **plusieurs clients** simultanément sur leurs propres appareils.
- Chaque appareil s'identifie par une session locale temporaire (pas de compte obligatoire).
- Chaque client est représenté par un participant distinct, avec un identifiant local stable.

## 5. Commandes communes ET individuelles simultanément

- **Commande commune** : les articles sont rattachés à la table et partagés par tous les participants (ex. entrées à partager).
- **Commande individuelle** : les articles sont rattachés à un participant précis (ex. plat nominatif).
- Les deux modes **coexistent en permanence** sur la même table et sur la même session.
- Chaque ligne de commande porte : `tableId`, `type` (`shared` | `individual`), `participantId` (obligatoire si `individual`), `idempotencyKey`.

## 6. Commandes successives

- Plusieurs commandes peuvent être passées **au cours de la même session**, sans limite tant que la table n'est pas clôturée.
- Chaque commande est horodatée, numérotée et rattachée à l'historique de table.
- Les commandes passées hors ligne sont mises en file d'attente idempotente et transmises au retour du réseau, **dans l'ordre** de création.

## 7. Demandes de service

- Actions rapides par table : appeler le serveur, demander l'addition, demander l'eau, demander l'addition finale.
- Chaque demande est horodatée, assignée à un serveur et accusée réception par l'équipe.
- Les demandes fonctionnent hors ligne : elles sont mises en file d'attente puis transmises.

## 8. Écran cuisine (KDS)

- Écran cuisine temps réel affichant les commandes par file : nouvelles, en préparation, prêtes, servies.
- Regroupement par poste (chaud, froid, bar) et par table.
- Mise en évidence des modifications apportées à une commande déjà envoyée.
- Fonctionnement hors ligne : la réception des commandes peut être mise en cache pour le poste cuisine du commerce (périmètre limité à ce commerce).

## 9. Modifications traçables

- Toute modification (ajout, retrait, remplacement, annulation) génère une **entrée d'audit** : auteur, horodatage, avant/après, motif optionnel.
- Les modifications d'une commande envoyée en cuisine sont notifiées immédiatement au KDS.
- Les annulations après envoi nécessitent une justification et sont signalementées au service.

## 10. Addition partagée

- Répartition possible **par participant**, **par part égale** ou **par article** pour les commandes individuelles.
- Les commandes communes peuvent être réparties entre participants ou laissées à la charge de la table.
- Les remises et articles offerts sont ventilés explicitement sur l'addition.
- Chaque participant peut voir sa part ; la vue complète reste accessible au personnel autorisé.

## 11. Clôture après confirmation des paiements

Séquence de clôture **obligatoire** :

1. Vérification que toutes les lignes de l'addition sont servies ou annulées tracé.
2. Encaissement de chaque moyen de paiement **avec confirmation serveur** (montant, référence, horodatage serveur).
3. Confirmation que le total encaissé = total de l'addition (écart affiché et résolu avant clôture).
4. Marquage de l'addition comme payée et de la table comme libre.
5. Génération du ticket / du reçu et de l'écriture comptable récapitulative.
6. Réinitialisation du jeton de session de table pour la session suivante.

> **Aucune clôture n'est possible sans confirmation des paiements par le serveur.** Hors ligne, l'écran de clôture est verrouillé et affiche l'état « en attente de confirmation réseau ».

## 12. Exigences hors ligne du module

| Fonction | Hors ligne |
| --- | --- |
| Ouverture d'une session de table | Oui si le jeton est déjà validé/en cache, sinon non |
| Consultation de la carte | Oui (cache) |
| Commandes communes / individuelles | Oui, via file d'attente idempotente |
| Demandes de service | Oui, via file d'attente idempotente |
| Écran cuisine | Oui (cache local au commerce) |
| Paiement / encaissement | **Non — jamais** |
| Clôture d'addition | **Non — jamais** |

## 13. Isolation multi-commerce

Chaque QR et chaque table sont strictement rattachés à un `commerceId`. Un scan ne peut jamais exposer ni modifier les données d'un autre commerce, même depuis le même appareil.
