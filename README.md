# Visas Kairnial

Suivi collaboratif des visas Kairnial, à partir de l'outil « Recap visas » d'Hubert Magne.

Page : https://ab-ing.github.io/visas/ (connexion avec un compte du bureau)

## Ce qui change par rapport au fichier HTML d'Hubert

| Avant (un fichier HTML) | Maintenant (page en ligne + base Supabase) |
|---|---|
| Données en dur dans le fichier (1,5 Mo) | Données dans la base, importées depuis le fichier d'Hubert (« Importer une version… ») |
| Coches et commentaires dans le navigateur, puis « Enregistrer la page » et remplacer le fichier | Coches et commentaires enregistrés dans la base dès la saisie, visibles en direct par tous |
| Dernier qui enregistre le fichier écrase les autres | Une ligne par plan et indice, fusionnée champ par champ : deux personnes sur le même plan (l'une commente, l'autre change le responsable) ne s'écrasent pas |
| Aucune trace de qui a coché quoi | Journal de chaque saisie (auteur, heure) dans `visas_suivi_journal` |
| Liens PDF vers le OneDrive local (`file:///C:/Users/…`) | PDF déposés dans la base (liens valables partout), sinon lien de la pièce jointe Kairnial |

L'affichage et la logique d'Hubert (onglets, filtres, exports Excel, dictée) sont repris tels quels.

## Fichiers

- `index.html`, `hubert.js` : produits par `outils/convertir.py` à partir du fichier d'Hubert. Ne pas les modifier à la main.
- `app.js` : connexion, lecture et écriture dans la base, temps réel, import, PDF.
- `config.js` : adresse de la base et clé publique (faite pour être dans la page).
- `supabase/schema.sql` : tables, droits, seau des PDF, fonction de saisie. Se rejoue sans risque dans le SQL Editor.
  **À rejouer avant de publier une nouvelle version de `app.js`** : tant que `visas_suivi_maj` manque, la page
  revient à l'ancien enregistrement (état complet) et l'écrasement entre collègues reste possible.
- `outils/convertir.py`, `outils/gabarit.html` : conversion du fichier d'Hubert.

## Mettre à jour

- **Nouvelles données** (nouvel export Kairnial, nouveaux PDF lus) : Hubert produit son fichier comme avant, puis
  « Importer une version… » dans la page. Les coches du fichier plus récentes que celles de la base sont reprises.
- **Nouvelle version de la logique d'Hubert** (nouvel onglet, nouveau filtre) :
  `python3 outils/convertir.py FGH_Recap_visas_Karnial_AAMMJJ.html`, vérifier, pousser.
- **PDF de réponse** : page « Tous les commentaires », « Déposer des PDF de visa… », sélectionner les PDF `_reponse`.
- **Backup** : bouton « Backup des tables » dans la barre du haut. Télécharge un fichier
  `visas_backup_AAAAMMJJ_HHMM.json` avec toutes les lignes de toutes les tables de l'outil (tous projets :
  projets, relevés, suivi, journal, liens Kairnial) et la liste des PDF déposés (noms et tailles, pas les
  PDF eux-mêmes). À ranger sur le serveur du bureau.
- **Lire un backup** : bouton « Lire un backup » dans la barre du haut (nouvel onglet), choisir un fichier
  `visas_backup_….json`. L'outil s'affiche tel qu'il était au moment du backup pour le projet de la page
  (dernier relevé importé, suivi, liens Kairnial) : onglets, filtres et exports Excel fonctionnent, mais
  rien n'est enregistré (une saisie est annulée aussitôt) et le temps réel est coupé. Pour un autre projet
  du fichier : `?p=<projet>&backup`. Pas de restauration dans la base depuis ce mode.

## Fonctionnement du suivi partagé

- Une saisie n'envoie que les champs modifiés (fonction `visas_suivi_maj` dans la base), appliqués sur la
  version de la base. Les trois champs de la coche (fait, non traité, en cours) vont toujours ensemble.
- L'ordre des saisies est celui de l'horloge du serveur (`maj_le`), pas celle des postes.
- Après une coupure du temps réel (veille du PC, réseau, onglet laissé en arrière-plan), la page relit les
  lignes modifiées entre-temps.
- « Ouvrir le PDF » sur une copie déposée : le lien pointe vers la page (`?pdf=…`), qui demande un lien
  signé au moment du clic. Ces liens ne périment plus et peuvent être copiés ou envoyés à un collègue
  (il lui faut un compte).

## Comptes

Les inscriptions libres sont fermées : un compte n'existe que si un administrateur l'a créé, et tout compte créé a accès.
Créer un compte : Supabase, projet `ab-ing-outils`, Authentication > Users > Add user > Create new user,
cocher « Auto Confirm User », mot de passe provisoire à transmettre à la personne ; elle le change ensuite
avec le bouton « Mot de passe » de la page.

## Base

Projet Supabase `ab-ing-outils` (organisation ab-ing, région Zurich), partagé avec les autres outils du bureau :
toutes les tables de cet outil commencent par `visas_`.

Le projet est sur l'offre gratuite de Supabase, mise en pause après 7 jours sans activité. La tâche GitHub
« Veille Supabase » (`.github/workflows/veille-supabase.yml`) appelle tous les 5 jours la fonction
`visas_veille()`, qui ne lit ni n'écrit aucune donnée. Le dépôt étant public, GitHub suspend les tâches
planifiées après 60 jours sans activité dans le dépôt : la réactiver alors dans l'onglet Actions.

## Tests

Les tests tournent sur GitHub (onglet Actions, « Tests ») à chaque envoi, en trois parties :

| Partie | Ce qui est vérifié | Base |
|---|---|---|
| Logique et page | fusion des saisies, horloge serveur, temps réel, rattrapage, lien PDF signé au clic, `?pdf=`, backup, lecture d'un backup en lecture seule, aucune erreur JS | simulée, données fictives |
| Schéma SQL | `schema.sql` rejoué deux fois, fusion `visas_suivi_maj`, signature, journal, droits `anon` | PostgreSQL 17 vierge |
| Vraie base | deux navigateurs connectés : saisies simultanées sur le même plan, temps réel, rattrapage après coupure, PDF signé, backup | `ab-ing-outils`, projet `essai` uniquement |

La partie « vraie base » n'écrit que dans le projet `essai` (relevé et PDF fictifs, plans `ESSAI-…`) et
ne touche jamais `fgh`. Chaque passage ajoute une dizaine de lignes au journal du projet `essai`.

Secrets à créer une fois (GitHub, dépôt > Settings > Secrets and variables > Actions) :

- `VISAS_TEST_MAIL_A`, `VISAS_TEST_MDP_A` : un compte de test créé dans Supabase comme les autres
  (sans la métadonnée `mdp_a_changer`). `VISAS_TEST_MAIL_B`, `VISAS_TEST_MDP_B` : second compte, facultatif.
- `SUPABASE_DB_URL` : pour le workflow « Appliquer le schéma Supabase » (lancement manuel, taper
  APPLIQUER). Chaîne « Session pooler » de Supabase > Connect, avec le mot de passe de la base.

En local : `npm ci`, `npx playwright install chromium`, puis `npm test` ; `npm run test:sql` avec les
variables `PGHOST`, `PGUSER`… d'un PostgreSQL de test ; `npm run test:reel` avec les variables ci-dessus.
