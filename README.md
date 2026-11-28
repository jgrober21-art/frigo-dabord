# Frigo d'abord

Application web pour cuisiner en priorité ce qu'on a dans le frigo, le congélateur et les placards, et n'acheter que le strict nécessaire.

Adresse : https://jgrober21-art.github.io/frigo-dabord/

## Fonctions

- Garde-manger en trois rangements (frigo, congélateur, placards), avec dates de consommation et aliments à écouler en priorité.
- Ajout par saisie rapide, par code-barres (caméra ou photo, nom du produit cherché dans Open Food Facts) ou par photo d'une étagère (reconnaissance par Claude).
- Composition de menus selon le nombre de repas, de personnes, l'occasion, le temps, l'équipement et les contraintes alimentaires, avec liste de courses réduite au nécessaire.
- Mise à jour du stock après cuisson, carnet de recettes.

## Fonctionnement

- Page statique, sans serveur. Les données restent dans le navigateur de l'appareil ; l'export et l'import (onglet Réglages) permettent de les transférer.
- La reconnaissance par photo et la composition des menus utilisent l'API Claude d'Anthropic. Chaque utilisateur saisit sa propre clé dans Réglages ; elle est gardée dans son navigateur et n'est envoyée qu'à api.anthropic.com. L'usage est facturé sur le compte Anthropic de la clé.
- Les données produits proviennent d'Open Food Facts (licence ODbL).
 
 
