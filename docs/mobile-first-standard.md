# Norme de développement Mobile First

**Statut : obligatoire pour toute contribution frontend et tout module métier CyberGrab.**

Cette norme transforme le principe Mobile First en règle d'architecture, de conception, de réalisation et de validation. Elle s'applique aux nouvelles fonctionnalités, corrections, refontes ciblées et composants partagés. Une contrainte métier ou technique ne peut y déroger qu'avec une justification explicite documentée dans la PR.

## 1. Ordre de conception

1. Concevoir et implémenter d'abord l'expérience sur téléphone, en largeur étroite.
2. Ajouter progressivement les adaptations tablette et ordinateur avec une approche responsive.
3. Ne jamais réduire une interface desktop pour la faire tenir sur mobile : réorganiser le contenu selon les priorités et le contexte d'usage.
4. Garder les actions essentielles accessibles sans survol, sans précision de souris et sans geste complexe.
5. Réutiliser les composants, tokens et règles de navigation partagés plutôt que créer des variantes incohérentes par module.

## 2. Tailles d'écran et mise en page

- Vérifier au minimum les largeurs 320, 360, 390 et 768 px, puis un écran desktop représentatif.
- Aucun débordement horizontal global à 320 px. Une zone métier intrinsèquement tabulaire peut défiler horizontalement si cela reste nécessaire, mais doit offrir une présentation mobile alternative ou une stratégie de consultation claire.
- Utiliser des mises en page fluides, des unités relatives et des points de rupture guidés par le contenu, pas par un appareil précis.
- Les colonnes deviennent une seule colonne sur petit écran lorsque leur juxtaposition nuit à la lisibilité.
- Les en-têtes, menus, dialogues, panneaux, listes et formulaires doivent rester utilisables en orientation portrait et paysage.
- Ne pas masquer sur mobile une information ou une action nécessaire à l'exécution d'un processus métier.

## 3. Interaction tactile et accessibilité

- Les cibles tactiles doivent viser au moins 44 × 44 CSS px lorsque possible ; respecter au minimum les exigences WCAG applicables.
- Prévoir un espacement suffisant entre actions voisines et éviter les commandes dépendant uniquement du survol.
- Assurer contraste, focus clavier visible, ordre de tabulation logique, libellés explicites et messages d'erreur associés aux champs.
- Les formulaires doivent utiliser les types de saisie adaptés, une validation compréhensible et des boutons d'action faciles à atteindre.
- Ne pas communiquer un état uniquement par la couleur, l'animation ou une icône sans libellé accessible.
- Respecter `prefers-reduced-motion` et éviter les animations coûteuses ou indispensables à la compréhension.

## 4. Données métier et densité

- Sur mobile, privilégier cartes, listes compactes, sections repliables et détails à la demande plutôt que tableaux desktop compressés.
- Conserver visibles les informations nécessaires à une décision (par exemple produit, quantité, prix, statut et action).
- Les tableaux volumineux doivent définir explicitement leur comportement mobile : colonnes prioritaires, vue en cartes, détail par ligne ou défilement contenu.
- Les actions critiques (vente, commande, stock, suppression, validation) doivent être distinctes, explicites et protégées contre les activations accidentelles.
- Ne jamais sacrifier la précision des montants, quantités, unités, statuts ou identifiants pour gagner de la place.

## 5. Performance et PWA

- Réduire le JavaScript, les images et les requêtes nécessaires au premier affichage mobile.
- Dimensionner et différer les médias ; éviter les mises en page qui se déplacent brutalement au chargement.
- Vérifier l'usage sur réseau lent et appareil de capacité limitée.
- Préserver le manifeste, le Service Worker, la page de secours et les règles de cache existantes. Aucun changement de cache ne doit mettre en cache des réponses privées ou des opérations API par défaut.
- Toute nouvelle dépendance frontend doit être justifiée par son coût, sa maintenance et son impact sur le bundle.

## 6. Local-first, hors ligne et synchronisation

Le Mobile First ne doit jamais dégrader le fonctionnement local-first. Chaque module doit documenter et tester :
- les lectures et mutations autorisées hors ligne ;
- les données locales persistées et leur cloisonnement par commerce ;
- l'écriture atomique dans l'outbox, l'idempotence et l'ordre des dépendances ;
- le versionnement et les conflits, sans résolution automatique dangereuse ;
- la reprise après reconnexion, redémarrage et changement d'appareil ;
- les états visibles par l'utilisateur : local, en attente, synchronisé, conflit ou échec.

Un état hors ligne doit être compréhensible sur petit écran et ne doit pas bloquer inutilement la consultation locale. **Aucun paiement ne peut être confirmé hors ligne** ; une opération de paiement peut tout au plus être préparée et doit attendre la confirmation du serveur.

## 7. Validation obligatoire

Toute PR frontend doit fournir des preuves de validation adaptées à son périmètre :

- vérifier les largeurs 320, 360, 390, 768 px et desktop ;
- vérifier l'absence de débordement horizontal involontaire ;
- tester navigation, formulaires, dialogues, menus, listes et tableaux au tactile et au clavier ;
- vérifier les états chargement, vide, erreur, succès, hors ligne et synchronisation lorsque pertinents ;
- tester la perte réseau et la reprise si la fonctionnalité touche au local-first ou à la synchronisation ;
- ajouter ou mettre à jour des tests automatisés pour les comportements responsive et les parcours critiques lorsque techniquement pertinent ;
- joindre des captures ou résultats Playwright pour les interfaces nouvelles ou modifiées, ou expliquer précisément pourquoi cela ne s'applique pas.

La CI existante (tests, lint, TypeScript et build) reste obligatoire. Une CI verte ne remplace pas les vérifications responsive réelles.

## 8. Dérogations et revue

Une dérogation doit indiquer dans la PR : la contrainte, les écrans concernés, le risque utilisateur, la durée prévue et le plan de correction. La revue doit refuser les interfaces qui ne permettent pas d'accomplir les tâches métier essentielles sur téléphone, sauf dérogation explicitement acceptée.

## 9. Définition de terminé

Une fonctionnalité frontend est terminée uniquement si :
- l'expérience téléphone est complète et prioritaire ;
- tablette et desktop sont adaptés sans régression ;
- accessibilité et interactions tactiles sont vérifiées ;
- les états de chargement, vide, erreur et réseau sont traités ;
- les règles offline/synchronisation applicables sont respectées ;
- tests et documentation sont mis à jour ;
- aucune régression n'est introduite dans la PWA ou les parcours existants.
