# Relais familial

Le relais garde la clé API Anthropic hors de l'appli et applique des quotas. Chaque proche reçoit un code personnel, à saisir dans Réglages > Code famille.

## Quotas par défaut

- 3 menus par personne et par jour (« Autre idée » compte comme un menu)
- 5 photos d'étagère par personne et par jour
- 20 lectures d'étiquette par personne et par jour
- 10 demandes au total par jour pour toute la famille

Les compteurs repartent à zéro chaque jour à minuit UTC. Pour changer un quota, modifier la variable correspondante dans Cloudflare, sans toucher au code.

## Installation sur Cloudflare (gratuit)

1. Créer un compte sur cloudflare.com.
2. Storage & Databases > KV > Create : nommer l'espace `frigo-quota`.
3. Workers & Pages > Create > Worker, modèle « Hello World », nom `frigo-relais`, Deploy.
4. Edit code : remplacer tout le contenu par celui de `worker.js`, puis Deploy.
5. Settings > Bindings > Add > KV namespace : nom de variable `QUOTA`, espace `frigo-quota`.
6. Settings > Variables and Secrets, ajouter :
   - `ANTHROPIC_KEY`, type Secret : une clé créée exprès pour le relais sur console.anthropic.com
   - `CODES`, type Secret : par exemple `{"marie-e6twj":"Marie","paul-qa67n":"Paul"}`
   - facultatif, type Text : `MENUS_PAR_JOUR`, `PHOTOS_PAR_JOUR`, `TOTAL_PAR_JOUR`
7. Noter l'adresse du Worker et la reporter dans `index.html`, constante `RELAY`. Adresse actuelle : `https://frigo.jgrober21.workers.dev`.

## Suivi par personne

Le relais garde, pour chaque personne et chaque mois, le nombre de menus, de photos et de lectures d'étiquette réussis, et les jetons consommés (environ 13 mois d'historique).

Pour le consulter : ajouter un secret `ADMIN_CLE` (mot de passe au choix), puis ouvrir `https://frigo.jgrober21.workers.dev/rapport?cle=<ADMIN_CLE>`.

Le coût est estimé en dollars avec `PRIX_ENTREE` et `PRIX_SORTIE` (défaut 2 et 10 $ par million de jetons). Pour inclure les lectures d'étiquette, renseigner `PRIX_RAPIDE_ENTREE` et `PRIX_RAPIDE_SORTIE` d'après la page tarifs d'Anthropic.

## Gestion

- Retirer quelqu'un : supprimer sa ligne dans `CODES`.
- Tout couper : supprimer la clé `ANTHROPIC_KEY` sur console.anthropic.com.
- Le plafond absolu reste le crédit prépayé du compte Anthropic, à condition de ne pas activer la recharge automatique.
