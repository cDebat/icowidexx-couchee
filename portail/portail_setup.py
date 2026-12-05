#!/usr/bin/env python3
"""Crée (ou change) le mot de passe commun de l'équipe pour le portail et toutes les applis.

À lancer SUR LE SERVEUR, une seule fois, puis à chaque changement de mot de passe :
    python3 /opt/apps/icowidexx/portail/portail_setup.py
Le mot de passe est saisi au clavier (rien ne s'affiche) ; seul son empreinte (scrypt) est enregistrée,
dans /opt/apps/secrets/portail.env (réservé à root). Il n'apparaît ni dans GitHub ni dans les journaux.
Changer le mot de passe déconnecte tout le monde (nouvelle clé de session) : relancer ensuite
    cd /opt/apps/icowidexx/deploy && docker compose up -d portail
"""
import getpass, hashlib, os, secrets, sys
from pathlib import Path

FICHIER = Path(os.environ.get("PORTAIL_ENV", "/opt/apps/secrets/portail.env"))
N, R, P = 16384, 8, 1

def main():
    mdp = getpass.getpass("Nouveau mot de passe commun de l'équipe : ")
    if len(mdp) < 10:
        sys.exit("Trop court : 10 caractères minimum (une phrase de passe est idéale). Rien n'a été modifié.")
    if getpass.getpass("Retapez-le pour confirmer : ") != mdp:
        sys.exit("Les deux saisies diffèrent. Rien n'a été modifié.")
    sel = secrets.token_bytes(16)
    h = hashlib.scrypt(mdp.encode(), salt=sel, n=N, r=R, p=P, maxmem=128 * 1024 * 1024, dklen=32)
    FICHIER.parent.mkdir(parents=True, exist_ok=True)
    FICHIER.write_text(f"PORTAIL_PASSWORD_HASH=scrypt:{N}:{R}:{P}:{sel.hex()}:{h.hex()}\n"
                       f"PORTAIL_SECRET={secrets.token_hex(32)}\n", encoding="utf-8")
    os.chmod(FICHIER, 0o600)
    print(f"OK : mot de passe enregistré dans {FICHIER}.")

if __name__ == "__main__":
    main()
