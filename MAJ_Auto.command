#!/bin/bash
# Mise à jour automatique du site depuis GitHub (portail + Idexx), à activer une seule fois.
#   ./MAJ_Auto.command          active : le serveur vérifie GitHub toutes les 5 minutes
#   ./MAJ_Auto.command arret    arrête
CLE="$HOME/.ssh/id_ed25519_primholstein"
SERVEUR="root@77.37.120.95"
OPTION="--installer"; [ "${1:-}" = "arret" ] && OPTION="--desinstaller"
ssh -i "$CLE" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o BatchMode=yes -o ConnectTimeout=15 "$SERVEUR" \
  "bash /opt/apps/icowidexx/deploy/maj-serveur.sh $OPTION" \
  || echo "✘ Rien n'a été changé : serveur injoignable depuis ce réseau, ou Deployer.command pas encore lancé."
read -n 1 -s -r -p "Appuyez sur une touche pour fermer…"; echo
