#!/usr/bin/env python3
"""Portail privé de l'équipe — https://equipe.primholstein.eu

- /login, /logout : connexion unique (mot de passe commun) ; le cookie de session est valable sur tous les
  sous-domaines de primholstein.eu, donc une seule connexion donne accès au portail et à toutes les applis ;
- /auth : point de contrôle appelé par Traefik (forwardAuth) devant chaque appli protégée ;
- / : page d'accueil avec un bouton par service ;
- /api/fexvet?num=<n° cheptel> : coordonnées de l'éleveur (listing Dropbox) + derniers fichiers FExVet ;
- /consult : discussion avec FExVet-Consult ; /api/consult (POST) pose la question au workflow n8n,
  /api/consult/<job> (GET) dit si la réponse est prête ;
- /fichier/<n° cheptel>/<pdf|synoptique>[/<source>] : ouvre ou télécharge ces fichiers (lus dans Dropbox) ;
  <source> (Lely, iCownect, Innoval, EDEL) pour un élevage dont chaque source a son rapport.

Configuration (variables d'environnement, jamais dans le code) :
  PORTAIL_PASSWORD_HASH, PORTAIL_SECRET      secrets (créés par portail_setup.py)
  DROPBOX_APP_KEY / _APP_SECRET / _REFRESH_TOKEN, DROPBOX_BASE (= /Rurale/Primholstein.eu)
  CONSULT_WEBHOOK_URL, CONSULT_SECRET        workflow n8n « FExVet-Consult Web » (vide = discussion non activée)
  COOKIE_DOMAIN (.primholstein.eu), PUBLIC_HOST (equipe.primholstein.eu), COOKIE_SECURE (1), SESSION_DAYS (14)
"""
import hashlib, hmac, json, os, re, secrets, sys, tempfile, threading, time
import urllib.error, urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, urlsplit

ICI = Path(__file__).resolve().parent
sys.path.insert(0, str(ICI.parent))
import dbx, maj_eleveurs  # noqa: E402

HOST = os.environ.get("HOST", "127.0.0.1")
PORT = int(os.environ.get("PORT", "8780"))
HASH = os.environ.get("PORTAIL_PASSWORD_HASH", "")
SECRET = os.environ.get("PORTAIL_SECRET", "").encode()
COOKIE = "pm_session"
COOKIE_DOMAIN = os.environ.get("COOKIE_DOMAIN", "")
COOKIE_SECURE = os.environ.get("COOKIE_SECURE", "1") == "1"
SESSION_JOURS = int(os.environ.get("SESSION_DAYS", "14"))
PUBLIC_HOST = os.environ.get("PUBLIC_HOST", "")
SITE_DOMAIN = COOKIE_DOMAIN.lstrip(".")

STATIC = {"logo_clinique.png": "image/png", "logo_fexvet.png": "image/png",
          "style.css": "text/css; charset=utf-8", "app.js": "application/javascript; charset=utf-8",
          "consult.css": "text/css; charset=utf-8", "consult.js": "application/javascript; charset=utf-8"}
MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre",
        "novembre", "décembre"]
# form-action s'applique aussi à la redirection qui suit la connexion : sans les sous-domaines du site,
# le navigateur bloque le passage du portail à l'appli demandée (idexx, vaccin, perfusion…).
CSP = ("default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; "
       "frame-ancestors 'self'; base-uri 'none'; form-action 'self'"
       + (f" https://{SITE_DOMAIN} https://*.{SITE_DOMAIN}" if SITE_DOMAIN else ""))


# ---------- mot de passe et session ----------
def mdp_ok(mdp):
    """HASH = scrypt:N:r:p:sel_hex:hash_hex (créé par portail_setup.py)."""
    try:
        _, n, r, p, sel, h = HASH.split(":")
        attendu = bytes.fromhex(h)
        calc = hashlib.scrypt(mdp.encode(), salt=bytes.fromhex(sel), n=int(n), r=int(r), p=int(p),
                              maxmem=128 * 1024 * 1024, dklen=len(attendu))
        return hmac.compare_digest(calc, attendu)
    except Exception:  # noqa: BLE001
        return False

def _signer(exp):
    return hmac.new(SECRET, f"v1.{exp}".encode(), hashlib.sha256).hexdigest()

def nouveau_cookie():
    exp = int(time.time() + SESSION_JOURS * 86400)
    return f"v1.{exp}.{_signer(exp)}"

def session_ok(entete_cookie):
    if not SECRET:
        return False
    for morceau in (entete_cookie or "").split(";"):
        k, _, v = morceau.strip().partition("=")
        if k == COOKIE:
            try:
                ver, exp, sig = v.split(".")
                return ver == "v1" and int(exp) > time.time() and hmac.compare_digest(sig, _signer(exp))
            except Exception:  # noqa: BLE001
                return False
    return False

def attributs_cookie(valeur, duree):
    a = [f"{COOKIE}={valeur}", "Path=/", f"Max-Age={duree}", "HttpOnly", "SameSite=Lax"]
    if COOKIE_SECURE:
        a.append("Secure")
    if COOKIE_DOMAIN:
        a.append(f"Domain={COOKIE_DOMAIN}")
    return "; ".join(a)

def suivant_sur(nxt):
    """Redirection après connexion : chemin local ou https vers un sous-domaine du site (jamais ailleurs)."""
    if not nxt:
        return "/"
    if nxt.startswith("/") and not nxt.startswith("//") and "\\" not in nxt:
        return nxt
    u = urlsplit(nxt)
    h = u.hostname or ""
    if u.scheme == "https" and SITE_DOMAIN and (h == SITE_DOMAIN or h.endswith("." + SITE_DOMAIN)):
        return nxt
    return "/"

_echecs = {}
def bloque(ip):
    now = time.time()
    _echecs[ip] = [t for t in _echecs.get(ip, []) if now - t < 600]
    return len(_echecs[ip]) >= 5

def noter_echec(ip):
    _echecs.setdefault(ip, []).append(time.time())


# ---------- listing des éleveurs (Dropbox) ----------
_liste = {"t": 0.0, "par_num": {}, "src": ""}
_verrou = threading.Lock()

def charger_listing(force=False):
    with _verrou:
        if not force and _liste["par_num"] and time.time() - _liste["t"] < 6 * 3600:
            return
        chemin = dbx.dernier_listing()
        if not chemin:
            raise RuntimeError("Listing des éleveurs introuvable dans Dropbox")
        with tempfile.TemporaryDirectory() as t:
            xlsx = Path(t) / "listing.xlsx"
            xlsx.write_bytes(dbx.telecharger(chemin))
            liste = maj_eleveurs.lire(xlsx)
        _liste.update(t=time.time(), par_num={o["num"]: o for o in liste}, src=chemin)

def eleveur(num):
    charger_listing()
    o = _liste["par_num"].get(num)
    if not o and time.time() - _liste["t"] > 60:   # listing peut-être mis à jour depuis : une relecture
        charger_listing(True)
        o = _liste["par_num"].get(num)
    return o

def numero(txt):
    n = re.sub(r"\D", "", str(txt or ""))
    return n if 5 <= len(n) <= 12 else ""


# ---------- fichiers FExVet (Dropbox/FExVet/<n° cheptel>/) ----------
_cache_fichiers = {}

def _date_fr(iso):
    a, m, j = iso.split("-")
    return f"{j}/{m}/{a}"

def fichiers(num):
    """Dernier PDF et dernière vue synoptique du dossier FExVet/<num> (sous-dossiers et copies en conflit ignorés),
    pour chaque source : FExVet_<num>_<Source>_DU_… / Vue_Synoptique_<num>_<Source>_<date>.png quand l'élevage a
    un rapport par source (Lely, iCownect…), source « » pour les noms sans source.
    Renvoie None si le dossier n'existe pas ; sinon {source: {'pdf': {...}|None, 'img': {...}|None}},
    sources du rapport le plus récent au plus ancien."""
    c = _cache_fichiers.get(num)
    if c and time.time() - c[0] < 30:
        return c[1]
    try:
        entrees = dbx.lister(f"FExVet/{num}")
    except RuntimeError as e:
        if "not_found" in str(e):
            _cache_fichiers[num] = (time.time(), None)
            return None
        raise
    rx_pdf = re.compile(rf"^(?:FExVet|UBROSCAN)_{num}(?:_(?!DU_)([A-Za-z]+))?_DU_(\d{{2}})-(\d{{4}})_(\d{{12}})\.pdf$", re.I)
    rx_img = re.compile(rf"^Vue_Synoptique_{num}(?:_([A-Za-z]+))?_(\d{{4}}-\d{{2}}-\d{{2}})\.png$", re.I)
    pdfs, imgs = {}, {}
    for e in entrees:
        if e.get(".tag") != "file":
            continue
        m = rx_pdf.match(e["name"])
        if m:
            pdfs.setdefault(m.group(1) or "", []).append(
                ((m.group(3) + m.group(2), m.group(4), e.get("server_modified", "")), m, e))
            continue
        m = rx_img.match(e["name"])
        if m:
            imgs.setdefault(m.group(1) or "", []).append(((m.group(2), e.get("server_modified", "")), m, e))
    sources = set(pdfs) | set(imgs)
    if len(sources) > 1:
        sources.discard("")      # rapports par source : un ancien rapport sans source n'est plus le bon
    res = {}
    for src in sources:
        r = {"pdf": None, "img": None, "_cle": ""}
        if pdfs.get(src):
            cle, m, e = max(pdfs[src], key=lambda x: x[0])
            ts = m.group(4)   # aammjjhhmmss
            r["pdf"] = {"nom": e["name"], "chemin": e["path_display"],
                        "periode": f"{MOIS[int(m.group(2)) - 1]} {m.group(3)}",
                        "edite": f"{ts[4:6]}/{ts[2:4]}/20{ts[0:2]} à {ts[6:8]}h{ts[8:10]}"}
            r["_cle"] = cle[0] + cle[1]
        if imgs.get(src):
            _, m, e = max(imgs[src], key=lambda x: x[0])
            r["img"] = {"nom": e["name"], "chemin": e["path_display"], "date": _date_fr(m.group(2))}
        res[src] = r
    res = dict(sorted(res.items(), key=lambda x: x[1]["_cle"], reverse=True))
    _cache_fichiers[num] = (time.time(), res)
    return res


# ---------- FExVet-Consult (discussion, relais vers n8n) ----------
CONSULT_URL = os.environ.get("CONSULT_WEBHOOK_URL", "").strip()
CONSULT_SECRET = os.environ.get("CONSULT_SECRET", "").strip()
CONSULT_ATTENTE = int(os.environ.get("CONSULT_TIMEOUT", "180"))
CONSULT_SIMULTANES, CONSULT_PAR_HEURE = 5, 80      # garde-fous de coût, pour toute l'équipe
_jobs, _jobs_verrou, _consult_heures = {}, threading.Lock(), []

def consult_actif():
    return bool(CONSULT_URL and CONSULT_SECRET)

def consult_lancer(session, question):
    """Démarre la question en arrière-plan (une réponse peut dépasser la minute). Renvoie (job, erreur)."""
    now = time.time()
    with _jobs_verrou:
        for k in [k for k, j in _jobs.items() if now - j["t"] > 1800]:
            del _jobs[k]
        _consult_heures[:] = [t for t in _consult_heures if now - t < 3600]
        if sum(1 for j in _jobs.values() if not j["fini"]) >= CONSULT_SIMULTANES:
            return None, "Plusieurs questions sont déjà en cours : réessayez dans une minute."
        if len(_consult_heures) >= CONSULT_PAR_HEURE:
            return None, "Beaucoup de questions ont été posées cette heure-ci : réessayez un peu plus tard."
        _consult_heures.append(now)
        job = secrets.token_hex(16)
        _jobs[job] = {"t": now, "fini": False, "reponse": "", "erreur": ""}
    threading.Thread(target=_consult_travail, args=(job, session, question), daemon=True).start()
    return job, ""

def _consult_travail(job, session, question):
    reponse, erreur = "", ""
    try:
        req = urllib.request.Request(
            CONSULT_URL, data=json.dumps({"session": session, "question": question}).encode(), method="POST",
            headers={"Content-Type": "application/json", "X-FExVet-Secret": CONSULT_SECRET,
                     "User-Agent": "Portail-Arguenon"})
        with urllib.request.urlopen(req, timeout=CONSULT_ATTENTE) as r:
            j = json.loads(r.read().decode("utf-8", "replace") or "{}")
        if isinstance(j, list):
            j = j[0] if j else {}
        reponse = str(j.get("reponse") or "").strip()
        if not reponse:
            erreur = "L'assistant n'a pas renvoyé de réponse : reformulez ou réessayez."
    except urllib.error.HTTPError as e:
        print("Consult : n8n répond", e.code, flush=True)     # jamais la question ni le secret dans les journaux
        erreur = ("L'assistant est mal configuré (accès refusé par n8n) : prévenez Cédric." if e.code in (401, 403) else
                  "L'assistant n'est pas publié dans n8n : prévenez Cédric." if e.code == 404 else
                  "L'assistant a rencontré une erreur : réessayez dans un instant.")
    except TimeoutError:
        erreur = "La réponse prend trop de temps : réessayez avec une question plus précise."
    except Exception as e:  # noqa: BLE001
        print("Consult :", type(e).__name__, flush=True)
        erreur = "L'assistant est injoignable pour le moment : réessayez dans un instant."
    with _jobs_verrou:
        if job in _jobs:
            _jobs[job].update(fini=True, reponse=reponse, erreur=erreur)


# ---------- serveur HTTP ----------
PAGES = {}
def page(nom):
    if nom not in PAGES:
        PAGES[nom] = (ICI / "pages" / nom).read_text(encoding="utf-8")
    return PAGES[nom]

class H(BaseHTTPRequestHandler):
    server_version = "Portail"
    sys_version = ""

    # -- réponses
    def _envoyer(self, code, corps=b"", ctype="text/plain; charset=utf-8", extra=None, cache="no-store"):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(corps)))
        self.send_header("Cache-Control", cache)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "same-origin")
        if ctype.startswith("text/html"):
            self.send_header("Content-Security-Policy", CSP)
            self.send_header("X-Frame-Options", "SAMEORIGIN")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(corps)

    def _json(self, code, obj):
        self._envoyer(code, json.dumps(obj, ensure_ascii=False).encode(), "application/json; charset=utf-8")

    def _rediriger(self, url, extra=None):
        h = {"Location": url}
        h.update(extra or {})
        self._envoyer(303 if self.command == "POST" else 302, b"", extra=h)

    def _ip(self):
        return (self.headers.get("X-Forwarded-For", "") or self.client_address[0]).split(",")[0].strip()

    def _connecte(self):
        return session_ok(self.headers.get("Cookie"))

    def _page_login(self, nxt, erreur="", code=200):
        h = (page("login.html").replace("__NEXT__", _attr(nxt)).replace("__ERREUR__", _txt(erreur)))
        self._envoyer(code, h.encode(), "text/html; charset=utf-8")

    # -- GET / HEAD
    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        u = urlsplit(self.path)
        chemin, q = u.path, parse_qs(u.query)
        if chemin == "/ping":
            return self._envoyer(200, b"portail-ok")
        if chemin == "/version":          # lu par Deployer.command pour savoir si la mise à jour est en service
            return self._envoyer(200, os.environ.get("VERSION", "").encode())
        if chemin.startswith("/static/"):
            nom = chemin[8:]
            if nom not in STATIC:
                return self._envoyer(404)
            return self._envoyer(200, (ICI / "static" / nom).read_bytes(), STATIC[nom], cache="public, max-age=300")
        if chemin == "/auth":
            return self._auth()
        if chemin == "/login":
            if self._connecte():
                return self._rediriger(suivant_sur((q.get("next") or [""])[0]))
            return self._page_login(suivant_sur((q.get("next") or [""])[0]))
        if chemin == "/logout":
            return self._rediriger("/login", {"Set-Cookie": attributs_cookie("", 0)})
        # --- tout le reste exige une session
        if not self._connecte():
            if chemin.startswith(("/api/", "/fichier/")):
                return self._json(401, {"ok": False, "login": "/login", "error": "Session expirée : reconnectez-vous."})
            return self._rediriger("/login?next=" + quote(self.path, safe=""))
        if chemin == "/":
            return self._envoyer(200, page("accueil.html").encode(), "text/html; charset=utf-8")
        if chemin == "/consult":
            h = page("consult.html").replace("__ACTIF__", "1" if consult_actif() else "0")
            h = h.replace("__V__", _attr(os.environ.get("VERSION", "")))   # nouvelle version = fichiers rechargés aussitôt
            return self._envoyer(200, h.encode(), "text/html; charset=utf-8")
        m = re.match(r"^/api/consult/([0-9a-f]{32})$", chemin)
        if m:
            return self._consult_etat(m.group(1))
        if chemin == "/api/fexvet":
            return self._api_fexvet((q.get("num") or [""])[0])
        m = re.match(r"^/fichier/(\d+)/(pdf|synoptique)(?:/([A-Za-z]+))?$", chemin)
        if m:
            return self._fichier(m.group(1), m.group(2), (q.get("dl") or [""])[0] == "1", m.group(3) or "")
        self._envoyer(404, "Page introuvable.".encode())

    def _auth(self):
        """Appelé par Traefik avant chaque requête vers une appli protégée."""
        if self._connecte():
            return self._envoyer(200, b"ok", extra={"X-Auth-User": "equipe"})
        if self.headers.get("X-Forwarded-Method", "GET") not in ("GET", "HEAD"):
            return self._json(401, {"ok": False, "error": "Session expirée : rechargez la page et reconnectez-vous."})
        hote, uri = self.headers.get("X-Forwarded-Host"), self.headers.get("X-Forwarded-Uri", "/")
        nxt = f"{self.headers.get('X-Forwarded-Proto', 'https')}://{hote}{uri}" if hote else "/"
        base = f"https://{PUBLIC_HOST}" if PUBLIC_HOST else ""
        self._envoyer(302, b"", extra={"Location": f"{base}/login?next={quote(nxt, safe='')}"})

    def _api_fexvet(self, brut):
        num = numero(brut)
        if not num:
            return self._json(400, {"ok": False, "error": "Saisissez un numéro de cheptel (chiffres uniquement)."})
        try:
            o = eleveur(num)
            if not o:
                return self._json(404, {"ok": False, "code": "inconnu",
                                        "error": f"Le numéro {num} ne figure pas dans le listing des éleveurs."})
            f = fichiers(num)
        except Exception as e:  # noqa: BLE001
            print("Dropbox :", e, flush=True)
            return self._json(502, {"ok": False, "error": "Dropbox est momentanément inaccessible : réessayez dans un instant."})
        sortie = {"ok": True, "eleveur": {k: o.get(k, "") for k in ("num", "nom", "adresse", "commune", "tel", "mail")},
                  "dossier": f is not None, "pdf": None, "img": None, "rapports": []}
        for src, r in (f or {}).items():
            suffixe = f"/{src}" if src else ""
            sortie["rapports"].append({
                "source": src,
                "pdf": r["pdf"] and {"periode": r["pdf"]["periode"], "edite": r["pdf"]["edite"],
                                     "url": f"/fichier/{num}/pdf{suffixe}"},
                "img": r["img"] and {"date": r["img"]["date"], "url": f"/fichier/{num}/synoptique{suffixe}"}})
        if sortie["rapports"]:            # rapport le plus récent (compatibilité)
            sortie["pdf"], sortie["img"] = sortie["rapports"][0]["pdf"], sortie["rapports"][0]["img"]
        self._json(200, sortie)

    def _fichier(self, num, genre, telecharger, source=""):
        try:
            if not eleveur(num):
                return self._envoyer(404, "Cheptel inconnu.".encode())
            f = fichiers(num)
            r = f and (f.get(source) if source else next(iter(f.values()), None))
            info = r and r["pdf" if genre == "pdf" else "img"]
            if not info:
                return self._envoyer(404, "Fichier introuvable.".encode())
            octets = dbx.telecharger(info["chemin"])
        except Exception as e:  # noqa: BLE001
            print("Dropbox :", e, flush=True)
            return self._envoyer(502, "Dropbox est momentanément inaccessible.".encode())
        ctype = "application/pdf" if genre == "pdf" else "image/png"
        mode = "attachment" if telecharger else "inline"
        self._envoyer(200, octets, ctype, extra={"Content-Disposition": f'{mode}; filename="{info["nom"]}"'},
                      cache="private, max-age=60")

    # -- FExVet-Consult
    def _consult_etat(self, job):
        with _jobs_verrou:
            j = dict(_jobs.get(job) or {})
        if not j:
            return self._json(404, {"ok": False, "error": "Cette question n'est plus en mémoire : renvoyez-la."})
        if j["erreur"]:
            return self._json(502, {"ok": False, "error": j["erreur"]})
        self._json(200, {"ok": True, "fini": j["fini"], "reponse": j["reponse"]})

    def _consult_poser(self):
        if not self._connecte():
            return self._json(401, {"ok": False, "login": "/login", "error": "Session expirée : reconnectez-vous."})
        if not (self.headers.get("Content-Type") or "").startswith("application/json"):
            return self._json(415, {"ok": False, "error": "Format non accepté."})
        if not consult_actif():
            return self._json(503, {"ok": False, "error": "La discussion en ligne n'est pas encore activée."})
        try:
            taille = int(self.headers.get("Content-Length", 0) or 0)
            if not 0 < taille <= 40000:
                raise ValueError
            d = json.loads(self.rfile.read(taille).decode("utf-8"))
            session, question = str(d["session"]), str(d["question"]).strip()
        except (ValueError, KeyError, TypeError):
            return self._json(400, {"ok": False, "error": "Question illisible : réessayez."})
        if not re.fullmatch(r"[0-9a-f]{32}", session) or not question:
            return self._json(400, {"ok": False, "error": "Question vide ou illisible."})
        if len(question) > 4000:
            return self._json(400, {"ok": False, "error": "Question trop longue (4 000 caractères au maximum)."})
        job, erreur = consult_lancer(session, question)
        if erreur:
            return self._json(429, {"ok": False, "error": erreur})
        self._json(202, {"ok": True, "job": job})

    # -- POST
    def do_POST(self):
        u = urlsplit(self.path)
        if u.path == "/auth":
            return self._auth()
        if u.path == "/api/consult":
            return self._consult_poser()
        if u.path != "/login":
            return self._envoyer(404)
        ip = self._ip()
        brut = self.rfile.read(min(int(self.headers.get("Content-Length", 0) or 0), 4096)).decode("utf-8", "replace")
        f = parse_qs(brut)
        nxt = suivant_sur((f.get("next") or [""])[0])
        if bloque(ip):
            return self._page_login(nxt, "Trop de tentatives : patientez 10 minutes avant de réessayer.", 429)
        if mdp_ok((f.get("password") or [""])[0]):
            _echecs.pop(ip, None)
            return self._rediriger(nxt, {"Set-Cookie": attributs_cookie(nouveau_cookie(), SESSION_JOURS * 86400)})
        noter_echec(ip)
        print(f"Connexion refusée depuis {ip}", flush=True)
        time.sleep(0.6)
        self._page_login(nxt, "Mot de passe incorrect.", 401)

    def log_message(self, *a):
        pass


def _txt(s):
    return str(s).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

def _attr(s):
    return _txt(s).replace('"', "&quot;")


def main():
    if not (HASH and SECRET):
        sys.exit("PORTAIL_PASSWORD_HASH / PORTAIL_SECRET manquants : lancer portail_setup.py")
    srv = ThreadingHTTPServer((HOST, PORT), H)
    print(f"Portail : http://{HOST}:{PORT}/", flush=True)
    if dbx.actif():   # préchauffe le listing sans bloquer le démarrage
        threading.Thread(target=lambda: _essai(charger_listing), daemon=True).start()
    srv.serve_forever()

def _essai(f):
    try:
        f()
    except Exception as e:  # noqa: BLE001
        print("Préchargement du listing impossible :", e, flush=True)


if __name__ == "__main__":
    main()
