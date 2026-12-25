# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

# Projet : iCowIdexx_Couchee — bilan sanguin d'une vache couchée (résultats IDEXX → rapport éleveur)

Petite appli locale (une page HTML + un serveur Python minimal) : on charge le compte rendu IDEXX Catalyst One d'une vache couchée (PDF/photo, minimum Ca + P ; CK, PT, ALB facultatifs), l'appli lit les valeurs, retrouve l'éleveur dans le listing, calcule le rapport albumine/globulines (AGR) et produit un rapport PDF de 2 pages pour l'éleveur.

Langue du projet : français (interface, commentaires, textes du rapport). Auteur : Dr Cédric Debattice, SAS Vétérinaires de l'Arguenon (Plancoët).

## Commandes

```bash
# Double-clic macOS : crée .venv au premier lancement, régénère eleveurs.js, lance le serveur et ouvre le navigateur
./Lancer_Bilan.command

# Équivalent manuel
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt && playwright install chromium   # une fois
python3 maj_eleveurs.py          # listing Excel -> eleveurs.js (à relancer quand le listing change)
python3 serveur.py               # http://127.0.0.1:8770  (--no-browser pour ne pas ouvrir le navigateur)
```

Il n'y a ni tests automatisés ni linter. Pour vérifier un changement : lancer `serveur.py`, charger `Archives/Gaec La vIlle TANET - Vache 2662.pdf` et contrôler Ca 51 mg/L → 1,27 mmol/L, P 29,24 mg/L → 0,94, CK 6233, PT 84, ALB 31, AGR 0,58, élevage GAEC LA VILLE TANET (EDE 22323097), puis générer le rapport.

## Organisation

- `bilan-vache-couchee.html` : toute l'appli (HTML + CSS + JS vanilla, sans build). Bibliothèques par CDN : pdf.js 3.11.174, Tesseract.js 5.1.1 (langue `fra`), SheetJS 0.18.5 → **connexion Internet requise** au chargement.
- `serveur.py` : sert la page et `eleveurs.js` sur 127.0.0.1:8770 ; `POST /sauver` génère le PDF (Playwright/Chromium, A4, `print_background`) dans `Output/<n° EDE>/Bilan_vache_<animal>_<date>.pdf`. `GET /ping` sert à la page pour savoir si le bouton « Enregistrer dans Output » doit apparaître (ouverte en `file://`, seule l'impression navigateur est possible).
- `maj_eleveurs.py` : lit `Listing complet éleveurs - BSE 2026.xlsx` et écrit `eleveurs.js` (`window.ELEVEURS=[{num,nom,commune,tel,mail}]`).
- `Output/<EDE>/` : rapports générés. `Archives/` : comptes rendus IDEXX d'origine. Ces deux dossiers, le listing Excel et `eleveurs.js` (données personnelles) sont **ignorés par git**.

## Listing éleveurs

Colonnes du listing : A n° d'atelier (EDE), B Établissement, C Commune de l'atelier, D Catégorie d'atelier, E Téléphone 1, F Téléphone 2, G Email. Un élevage a parfois plusieurs ateliers (même EDE, lignes multiples) → une seule entrée par EDE. Téléphone retenu : **un portable (06/07) en priorité**, sinon le fixe. Pas d'adresse postale dans le listing (le rapport affiche EDE, commune, téléphone, mail).

**Piège** : le « Client : LA VILLE TANET (38654272) » du compte rendu IDEXX est le n° client IDEXX, **pas** le n° EDE (La Ville Tanet = EDE 22323097). L'élevage est donc retrouvé par le **nom** (mots du libellé IDEXX, hors EARL/GAEC/SCEA…) ; plusieurs correspondances → liste à choisir, aucune → recherche manuelle.

## Architecture de l'appli (JS)

- Lecture : `fileToCanvas` (PDF → canvas via pdf.js ; texte du PDF si présent, sinon OCR) → `prep` (recadrage colonne gauche 6–52 % de la largeur, niveaux de gris + autocontraste 2 %) → Tesseract `fra`, PSM 6 → `parseText` (par code d'analyse PT/TP, CK, PHOS/IP, Ca, ALB, Mg, AST, GGT, GLU, CREA, CHOL, TBIL : **première** valeur + unité après le code ; les intervalles imprimés par IDEXX, calibrés cheval, sont ignorés). Le n° de l'animal est manuscrit : saisie manuelle. L'utilisateur vérifie toujours le tableau des valeurs.
- `PARAMS` : paramètres, unités acceptées et facteurs de conversion vers mmol/L (Ca mg/L ÷ 40,08 ; P mg/L ÷ 30,97 ; etc.).
- `level(k,x,v)` : seuils BoviLab / Rumexperts (aide-mémoire V2) : Ca < 2,15 bas (≤ 1,5 très bas) ; P < 1,3 ; Mg < 0,65 bas / 0,65–0,8 limite ; CK 40–180 U/L ; PT 68–88 ; ALB 30–43 ; globulines 31–47 ; AGR normal 0,84–0,94, < 0,7 bas (inflammation), > 1,2 élevé.
- `gen()` : génère les textes (résumé, interprétation AGR, analyse, actions vétérinaire/élevage, pronostic) ; champs éditables, `state.dirty` empêche d'écraser une modification manuelle, « Régénérer » force.
- `buildReport()` : rapport A4 dans `#paper` (table `thead`/`tfoot` répétés par page ; ordre voulu par l'utilisateur : identité → contexte → **Résultats** (ligne AGR surlignée) → Lecture du rapport A/G (jauge) → Interprétation des indicateurs → **À retenir** → Plan d'action (vétérinaire / élevage) → pronostic ; 2 pages A4). Impression navigateur (`window.print`) ou serveur.
- Base éleveurs : `eleveurs.js` chargé par `<script>` ; à défaut, import manuel d'un .xlsx (SheetJS, colonnes détectées par en-tête, modifiables) mémorisé en `localStorage`.
- Réglages cabinet (nom, vétérinaire, adresse, téléphone de l'en-tête) en `localStorage`.

## Conventions

- Sauvegarde : après chaque modification significative, commiter (message clair, en français) et pousser sur GitHub (`origin` = https://github.com/cDebat/icowidexx-couchee, branche `main`). `./Sauvegarder.command "message"` (ou double-clic) fait `git add -A`, commit et push. Claude Code doit commiter à chaque lot de modifications, puis lancer le push ou rappeler à l'utilisateur de le faire.
- Valeurs de référence : toujours celles du référentiel BoviLab / Rumexperts (jamais les intervalles imprimés par IDEXX).
- Les textes du rapport sont indicatifs et à valider par le vétérinaire ; analyse d'un seul animal, à croiser avec l'examen clinique.

## Déploiement serveur (VPS Hostinger, https://idexx.primholstein.eu)
- `Dockerfile` + `deploy/docker-compose.yml` : conteneur `icowidexx` derrière le Traefik du VPS (HTTPS Let's Encrypt, résolveur `mytlschallenge`), mot de passe commun via basic-auth Traefik (`IDEXX_BASICAUTH` dans `deploy/.env`, jamais sur GitHub).
- Mode serveur : `SERVER_MODE=1`, `HOST`, `PORT`, `DATA_DIR` (volume `/data`), `NO_SANDBOX=1`. Le bouton « Quitter » n'arrête pas l'appli en mode serveur.
- `dbx.py` (stdlib) : envoi des PDF dans `DROPBOX_BASE/Output/<EDE>/` et lecture du listing `Listing complet*.xlsx` dans `DROPBOX_BASE` (synchro au démarrage puis toutes les 6 h ; `GET /maj-eleveurs` pour forcer). Secrets `DROPBOX_APP_KEY/SECRET/REFRESH_TOKEN` : `/opt/apps/secrets/dropbox.env` sur le VPS (root, 600), jamais dans le dépôt.
- Bouton « Rapports enregistrés » (barre du haut) : fenêtre qui demande le n° de cheptel et liste les PDF de `Output/<EDE>/` (Dropbox si actif, sinon disque local), du plus récent au plus ancien. Routes : `GET /api/rapports?num=<EDE>` (JSON) et `GET /rapport/<EDE>/<fichier.pdf>[?dl=1]` (ouvrir / télécharger). Seuls les noms `[A-Za-z0-9_.-]+.pdf` sont acceptés (anti-traversée de dossier) ; les sous-dossiers sont ignorés.
- Dépôt cloné sur le VPS dans `/opt/apps/icowidexx` (clé de déploiement GitHub en lecture seule). Mise à jour, sur le serveur : `bash /opt/apps/icowidexx/deploy/maj-serveur.sh --forcer` (pull, reconstruction, attente des conteneurs « healthy »).
- **Mise en ligne en un geste** : `./Deployer.command "message"` depuis le dossier du projet sur le Mac : commit + push GitHub, puis `maj-serveur.sh --forcer` par SSH (`root@77.37.120.95`, clé `~/.ssh/id_ed25519_primholstein`), puis vérification (Idexx répond 200/302/401 **et** `https://equipe.primholstein.eu/version` = commit envoyé). Si le réseau bloque le port 22, le script attend que le serveur se mette à jour seul. Claude dépose les fichiers dans le dossier ; l'utilisateur lance `Deployer.command` lui-même.
- **Mise à jour automatique** (24/12/2026) : minuterie systemd `icowidexx-maj.timer` sur le VPS, activée une fois par `./MAJ_Auto.command` (`./MAJ_Auto.command arret` pour l'arrêter) : toutes les 5 min, le serveur compare avec GitHub et se met à jour s'il y a un nouveau commit sur `main`. **Donc tout push sur `main` est mis en ligne**, y compris par `Sauvegarder.command` : ne pousser que du code testé. Après 3 échecs sur un même commit, il attend le suivant. Suivi : `journalctl -u icowidexx-maj -n 50` ; état dans `/var/lib/icowidexx-maj`.
- `maj_eleveurs.convertir(xlsx, dest)` est réutilisé par le serveur ; le script reste utilisable en ligne de commande.

## Portail privé de l'équipe (https://equipe.primholstein.eu) — dossier `portail/`
- Page de connexion unique (mot de passe commun) puis page d'accueil avec un bouton par service (logos clinique + Fovéa Expert). Les applis protégées utilisent le middleware Traefik `sso` (forwardAuth vers `http://primholstein-portail:8780/auth`) : le cookie `pm_session` est posé sur `.primholstein.eu`, donc **une seule connexion** vaut pour le portail et toutes les applis. Pour protéger une nouvelle appli : label `traefik.http.routers.<nom>.middlewares=sso` dans `deploy/docker-compose.yml`.
- Services : « Rapport FExVet » (fenêtre : n° de cheptel → coordonnées lues dans `Listing complet*.xlsx` de Dropbox `/Rurale/Primholstein.eu/`, puis dernier PDF `FExVet_<EDE>_DU_<MM>-<AAAA>_<horodatage>.pdf` (ou `UBROSCAN_…` pour les anciens) et dernière `Vue_Synoptique_<EDE>_<date>.png` du dossier `/Rurale/Primholstein.eu/FExVet/<EDE>/` ; élevage à un rapport par source (11/12/2026, application FExVet) : `FExVet_<EDE>_<Source>_DU_…pdf` et `Vue_Synoptique_<EDE>_<Source>_<date>.png` (Source = Lely, iCownect, Innoval, EDEL) → un bloc « Données <Source> » par source, le plus récent en premier, routes `/fichier/<EDE>/<pdf|synoptique>/<Source>` ; un ancien fichier sans source est alors ignoré ; sous-dossiers `Archives`, `_a_supprimer` et copies en conflit ignorés) et « Rapport Idexx » (lien vers idexx.primholstein.eu) et « Campagnes vaccination veaux » (lien vers vaccin.primholstein.eu : formulaire iVaccin_BIF, conteneur `ivaccin-form` lancé par le script d'installation du projet iVaccin_BIF, protégé par `sso`).
- Mot de passe : `python3 /opt/apps/icowidexx/portail/portail_setup.py` sur le serveur (saisie au clavier ; seule l'empreinte scrypt est stockée dans `/opt/apps/secrets/portail.env`, hors GitHub). Changer le mot de passe déconnecte tout le monde ; relancer `docker compose up -d portail`.
- Le listing des éleveurs est unique, dans `/Rurale/Primholstein.eu/` (variable `DROPBOX_LISTING_DIR` pour l'appli Idexx). `maj_eleveurs.py` lit les colonnes par leur titre (colonne « Adresse » acceptée).
- **FExVet-Consult** (24/12/2026, projet `../ChatBot_FExVet_Consult`) : la tuile ouvre `/consult`, discussion avec l'assistant documentaire sans Telegram (la connexion au portail suffit). `pages/consult.html`, `static/consult.css`, `static/consult.js` (Markdown rendu en éléments de page, jamais en HTML injecté ; voir Historique ci-dessous).
  - Circuit : `POST /api/consult` {session, question} → tâche en arrière-plan dans `serveur.py` → webhook n8n `/webhook/fexvet-consult-web` (workflow « FExVet-Consult Web (portail équipe) », en-tête `X-FExVet-Secret`) ; la page interroge `GET /api/consult/<job>` toutes les 1,5 s (une réponse peut dépasser la minute, délai max `CONSULT_TIMEOUT` = 180 s).
  - **Historique « Vos recherches »** (25/12/2026) : liste à l'accueil de `/consult`, gardée sur l'appareil (`localStorage` `fexvet-consult-historique`, 100 recherches ; rien sur le serveur, pas de synchronisation entre appareils, visible par tous sur un poste partagé). Un clic réaffiche la réponse enregistrée sans rien facturer ; une question identique retapée depuis l'accueil aussi. « Refaire la recherche » la repose (facturé). Une recherche quittée en cours est récupérée si on la rouvre dans les 30 min. Les exemples ne s'affichent que si l'historique est vide.
  - Croix (liste et discussion) : supprime la question et sa réponse, ou annule la recherche en cours (déjà partie, donc facturée). « Nouveau cas » : retour à l'accueil et nouvelle session (mémoire de l'assistant vide), sans effacer l'historique.
  - `__V__` dans `consult.html` = commit en service (`VERSION`) : une nouvelle version recharge aussitôt le JS et le CSS.
  - Garde-fous de coût pour toute l'équipe : 5 questions simultanées, 80 par heure (`CONSULT_SIMULTANES`, `CONSULT_PAR_HEURE`).
  - Clé `CONSULT_SECRET` : dans `deploy/.env` sur le serveur (hors GitHub), créée par `Activer_Consult.command` (qui la copie dans le presse-papiers sans l'afficher) et collée dans l'identifiant n8n « FExVet Web ». Sans elle, la page affiche « pas encore activée ».
  - Le bot Telegram reste à part : accès par sa liste blanche dans n8n.
- « Rapport bactériologie du lait » (iMilk_Analysis, 24/12/2026) : tuile d'annonce « Bientôt disponible », sans lien (`.attente-tuile`). À l'ouverture de l'outil : remplacer le `<div>` par un lien `<a class="card lait" href=…>` avec « Ouvrir », et protéger l'appli par `sso`.
- « Perfusion veau » (24/12/2026, projet `../iCalf_Perf`, dépôt et déploiement séparés) : la tuile ouvre `https://perfusion.primholstein.eu/`, appli protégée par `sso`.
- Connexion demandée depuis une appli (`/login?next=https://…`) : la CSP du portail doit autoriser les sous-domaines du site dans `form-action`, sinon Chrome bloque la redirection après le mot de passe et la page de connexion reste affichée sans message (corrigé le 24/12/2026).
- **Bandeau commun** (25/12/2026) à toutes les pages de l'équipe : bloc `.logos-eq` en haut à gauche, logo de la clinique puis logo Fovéa Expert, mêmes mesures partout (46 px, marge gauche 20 px, bandeau de 72 px ; téléphone : 38 px, 14 px, 62 px). Un clic sur le logo de la clinique ramène à https://equipe.primholstein.eu/. Le reprendre tel quel dans toute nouvelle appli. Idexx et vaccination demandent confirmation si une saisie est en cours.
- Ajouter un service = une tuile dans `portail/pages/accueil.html` (+ une appli derrière `sso` si besoin).
