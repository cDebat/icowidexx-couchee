#!/bin/bash
# Mise à jour du serveur (portail + Idexx) à partir de GitHub. S'exécute SUR LE VPS, en root.
#   bash deploy/maj-serveur.sh              met à jour seulement s'il y a du nouveau (lancé toutes les 5 min)
#   bash deploy/maj-serveur.sh --forcer     met à jour tout de suite (lancé par Deployer.command)
#   bash deploy/maj-serveur.sh --installer | --desinstaller     active / arrête la mise à jour automatique
# Suivi : journalctl -u icowidexx-maj -n 50
set -u
REPO="${REPO:-/opt/apps/icowidexx}"
ETAT="${ETAT:-/var/lib/icowidexx-maj}"
UNITES="${UNITES:-/etc/systemd/system}"
CONTENEURS="primholstein-portail icowidexx"
ESSAIS_MAX=3          # au-delà, on attend un nouveau commit au lieu de reconstruire sans fin

essais() {            # nombre d'échecs déjà notés pour ce commit
  local c="" n=0
  [ -f "$ETAT/echec" ] && read -r c n < "$ETAT/echec"
  [ "$c" = "$1" ] && echo "$n" || echo 0
}

echec() {             # echec <commit> <message>
  local n=$(( $(essais "$1") + 1 ))
  echo "$1 $n" > "$ETAT/echec"
  echo "✘ $2 (essai $n)"
}

attendre_sante() {    # les conteneurs doivent se déclarer « healthy » (90 s au plus)
  local c i s
  for c in $CONTENEURS; do
    for i in $(seq 1 45); do
      s=$(docker inspect -f '{{.State.Health.Status}}' "$c" 2>/dev/null)
      [ "$s" = healthy ] && continue 2
      sleep "${PAUSE:-2}"
    done
    echo "  $c : ${s:-absent}"
    return 1
  done
}

maj() {
  local forcer="$1" cible journal
  mkdir -p "$ETAT"
  exec 9>"$ETAT/verrou"
  if [ "$forcer" = 1 ]; then flock -w 600 9 || { echo "✘ Une autre mise à jour est encore en cours."; return 1; }
  else flock -n 9 || return 0; fi

  cd "$REPO" || return 1
  git fetch -q origin main || { echo "✘ GitHub injoignable depuis le serveur."; return 1; }
  cible=$(git rev-parse origin/main)
  if [ "$forcer" = 0 ]; then
    [ "$(cat "$ETAT/faite" 2>/dev/null)" = "$cible" ] && return 0
    [ "$(essais "$cible")" -ge "$ESSAIS_MAX" ] && return 0
  fi
  echo "→ Mise à jour vers : $(git log -1 --format='%h %s' "$cible")"
  git merge -q --ff-only "$cible" || { echec "$cible" "Fusion impossible : fichiers modifiés sur le serveur ?"; return 1; }
  journal="$ETAT/construction.log"
  export VERSION="${cible:0:12}"
  (cd deploy && docker compose up -d --build) > "$journal" 2>&1 \
    || { tail -15 "$journal"; echec "$cible" "Reconstruction impossible"; return 1; }
  attendre_sante || { echec "$cible" "Un conteneur n'a pas démarré correctement"; return 1; }
  echo "$cible" > "$ETAT/faite"
  rm -f "$ETAT/echec"
  echo "✔ Serveur à jour."
}

installer() {
  cat > "$UNITES/icowidexx-maj.service" <<FIN
[Unit]
Description=Mise à jour du portail et d'Idexx depuis GitHub
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=oneshot
Environment=HOME=/root
ExecStart=/bin/bash $REPO/deploy/maj-serveur.sh
TimeoutStartSec=1200
FIN
  cat > "$UNITES/icowidexx-maj.timer" <<FIN
[Unit]
Description=Vérifie GitHub toutes les 5 minutes

[Timer]
OnCalendar=*:0/5
AccuracySec=20s

[Install]
WantedBy=timers.target
FIN
  systemctl daemon-reload && systemctl enable --now icowidexx-maj.timer \
    && echo "✔ Mise à jour automatique activée (vérification toutes les 5 minutes)."
}

desinstaller() {
  systemctl disable --now icowidexx-maj.timer
  rm -f "$UNITES/icowidexx-maj.service" "$UNITES/icowidexx-maj.timer"
  systemctl daemon-reload
  echo "✔ Mise à jour automatique arrêtée."
}

main() {
  case "${1:-}" in
    "") maj 0 ;;
    --forcer) maj 1 ;;
    --installer) installer ;;
    --desinstaller) desinstaller ;;
    *) echo "Option inconnue : $1"; return 2 ;;
  esac
}
main "$@"; exit $?    # tout est lu avant d'agir : ce fichier peut être remplacé par la mise à jour elle-même
