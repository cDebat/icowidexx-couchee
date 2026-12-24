#!/bin/bash
# Double-clic (macOS), une seule fois : prépare la clé partagée entre le portail et n8n (discussion FExVet-Consult).
# La clé est créée SUR LE SERVEUR (deploy/.env, hors GitHub) puis copiée dans le presse-papiers du Mac, sans s'afficher.
# Relancer ce script ne change pas la clé : il la recopie seulement.
CLE="$HOME/.ssh/id_ed25519_primholstein"
SERVEUR="root@77.37.120.95"
fin() { read -n 1 -s -r -p "Appuyez sur une touche pour fermer…"; echo; exit "${1:-0}"; }

SECRET=$(ssh -i "$CLE" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o BatchMode=yes -o ConnectTimeout=15 "$SERVEUR" '
  set -e
  cd /opt/apps/icowidexx/deploy
  touch .env; chmod 600 .env
  if ! grep -q "^CONSULT_SECRET=." .env; then
    if [ -s .env ] && [ -n "$(tail -c1 .env)" ]; then echo >> .env; fi
    echo "CONSULT_SECRET=$(openssl rand -hex 32)" >> .env
  fi
  grep "^CONSULT_SECRET=" .env | tail -1 | cut -d= -f2
') || { echo "✘ Serveur injoignable : rien n'a été copié."; fin 1; }
[ ${#SECRET} -eq 64 ] || { echo "✘ Clé inattendue : rien n'a été copié."; fin 1; }
printf %s "$SECRET" | pbcopy
echo "✔ Clé prête, et copiée dans le presse-papiers (elle n'est pas affichée)."
echo "→ Dans n8n, collez-la (Cmd+V) dans le champ « Value » de l'identifiant « FExVet Web »."
fin 0
