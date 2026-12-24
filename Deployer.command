#!/bin/bash
# Double-clic (macOS) : sauvegarde sur GitHub PUIS met à jour le serveur Hostinger (portail equipe.primholstein.eu et Idexx).
# Si le réseau bloque la connexion au serveur, attend que celui-ci se mette à jour seul (voir MAJ_Auto.command).
# Usage en ligne de commande : ./Deployer.command "message de commit clair"
cd "$(dirname "$0")" || exit 1
CLE="$HOME/.ssh/id_ed25519_primholstein"
SERVEUR="root@77.37.120.95"
URL="https://idexx.primholstein.eu/"
PORTAIL="https://equipe.primholstein.eu"
fin() { read -n 1 -s -r -p "Appuyez sur une touche pour fermer…"; exit "${1:-0}"; }

# 0) Première utilisation : création de la clé SSH (une seule fois)
if [ ! -f "$CLE" ]; then
  mkdir -p "$HOME/.ssh" && chmod 700 "$HOME/.ssh"
  ssh-keygen -t ed25519 -N "" -C "mac-cedric-deploiement" -f "$CLE" >/dev/null
  echo "Clé SSH créée. Voici la clé PUBLIQUE à transmettre à Claude (sans danger à partager) :"
  echo; cat "$CLE.pub"; echo
  echo "→ Copiez la ligne ci-dessus dans la conversation, puis relancez ce script quand Claude confirme."
  fin 0
fi

# 1) Sauvegarde GitHub
rm -f .git/stale-* 2>/dev/null
if [ -z "$(git status --porcelain)" ]; then
  echo "Rien de nouveau à commiter."
else
  MSG="${1:-Mise à jour $(date '+%d/%m/%Y %H:%M')}"
  git add -A && git commit -m "$MSG" || fin 1
fi
git push -u origin "$(git branch --show-current)" || { echo "✘ Push GitHub impossible : serveur non mis à jour."; fin 1; }
echo "✔ Sauvegardé sur GitHub."

# 2) Mise à jour du serveur
VERSION="$(git rev-parse HEAD | cut -c1-12)"
version_en_ligne() { curl -s --max-time 10 "$PORTAIL/version"; }
echo "→ Mise à jour du serveur : comptez 1 à 3 minutes (rien ne s'affiche pendant ce temps, c'est normal)…"
ssh -i "$CLE" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o BatchMode=yes -o ConnectTimeout=10 "$SERVEUR" \
  'cd /opt/apps/icowidexx && { [ -f deploy/maj-serveur.sh ] || git pull --ff-only; } && bash deploy/maj-serveur.sh --forcer'
RETOUR=$?
if [ "$RETOUR" = 255 ]; then
  # Connexion directe bloquée (port 22 fermé sur certains réseaux) : le serveur va chercher la mise à jour lui-même
  echo "  Ce réseau bloque la connexion directe au serveur."
  echo "→ Attente de la mise à jour automatique (jusqu'à 9 minutes, vous pouvez fermer cette fenêtre)…"
  FIN=$((SECONDS + 540))
  until [ "$(version_en_ligne)" = "$VERSION" ]; do
    if [ $SECONDS -ge $FIN ]; then
      echo "✘ Le site n'a pas été mis à jour. La mise à jour automatique est-elle activée (MAJ_Auto.command) ?"
      echo "  Sinon, relancez ce script depuis un autre réseau (partage de connexion du téléphone)."
      fin 1
    fi
    sleep 10
  done
elif [ "$RETOUR" != 0 ]; then
  echo "✘ Le serveur a signalé une erreur (voir ci-dessus) : le site n'est peut-être pas à jour."; fin 1
fi

# 3) Vérification : le site met quelques secondes à redémarrer, on lui laisse jusqu'à 90 s
FIN=$((SECONDS + 90))
while :; do
  CODE=$(curl -s -o /dev/null -w "%{http_code}" --max-time 15 "$URL")
  case "$CODE" in 200|302|401) [ "$(version_en_ligne)" = "$VERSION" ] && { echo "✔ Site en ligne et à jour ($PORTAIL)."; fin 0; } ;; esac
  [ $SECONDS -ge $FIN ] && break
  sleep 4
done
echo "⚠ Le site ne répond pas comme prévu (Idexx : code $CODE) : à vérifier."
fin 1
