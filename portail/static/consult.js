'use strict';
/* Discussion FExVet-Consult : envoie la question au portail (/api/consult), puis attend la réponse.
   L'échange reste dans l'onglet (sessionStorage) : fermé, il disparaît du poste. */
(function () {
  const $ = (s) => document.querySelector(s);
  const fil = $('#fil'), zone = $('main'), q = $('#q'), envoyer = $('#envoyer'), accueil = $('#accueil');
  const CLE = 'fexvet-consult';
  const actif = document.body.dataset.actif === '1';
  /* echanges : [{ q: question, r: réponse, job: recherche en cours }] ; tour : invalide une attente abandonnée */
  let etat = { session: '', echanges: [] }, tour = 0, enCours = null;
  const blocs = new WeakMap();                       // échange → son bloc dans la page

  function el(tag, cls, txt) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt != null) e.textContent = txt;
    return e;
  }
  function nouvelleSession() {
    const a = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(a, (x) => x.toString(16).padStart(2, '0')).join('');
  }
  function garder() { try { sessionStorage.setItem(CLE, JSON.stringify(etat)); } catch (e) { /* sans importance */ } }
  function relire() {
    try {
      const j = JSON.parse(sessionStorage.getItem(CLE));
      if (j && j.session && Array.isArray(j.echanges)) etat = { session: j.session, echanges: j.echanges };
    } catch (e) { /* rien de gardé */ }
    if (!etat.session) etat.session = nouvelleSession();
  }

  /* ---- Markdown simple → éléments de page (jamais de HTML injecté) ---- */
  function enLigne(parent, txt) {
    const rx = /\*\*(.+?)\*\*|__(.+?)__|`([^`\n]+)`|\*(?!\s)([^*\n]+?)\*|(\[[^\]\n]*\b(?:p|pp)\.\s?[^\]\n]*\])/g;
    let i = 0, m;
    while ((m = rx.exec(txt))) {
      if (m.index > i) parent.append(txt.slice(i, m.index));
      if (m[1] || m[2]) { const b = el('strong'); enLigne(b, m[1] || m[2]); parent.append(b); }
      else if (m[3]) parent.append(el('code', '', m[3]));
      else if (m[4]) { const it = el('em'); enLigne(it, m[4]); parent.append(it); }
      else parent.append(el('span', 'src', m[5]));
      i = rx.lastIndex;
    }
    if (i < txt.length) parent.append(txt.slice(i));
  }
  function markdown(txt) {
    const racine = document.createDocumentFragment();
    let pile = [], para = null;                       // pile : listes ouvertes [{ret, liste}]
    for (const brut of String(txt).replace(/\r/g, '').split('\n')) {
      const ligne = brut.replace(/\t/g, '    ');
      const t = ligne.trim();
      if (!t) { para = null; continue; }
      if (/^(\*{3,}|-{3,}|_{3,})$/.test(t)) { para = null; pile = []; continue; }
      const titre = t.match(/^#{1,6}\s*(.+)$/) || t.match(/^\*\*([^*]+)\*\*\s*:?$/);
      if (titre && ligne === ligne.trimStart()) {
        const h = el('h3'); enLigne(h, titre[1].replace(/\*\*/g, '')); racine.append(h); para = null; pile = []; continue;
      }
      const p = ligne.match(/^(\s*)(?:([-*•◦])|(\d+)[.)])\s+(.*)$/);
      if (p) {
        const ret = p[1].length;
        while (pile.length && pile[pile.length - 1].ret > ret) pile.pop();
        let haut = pile[pile.length - 1];
        if (!haut || haut.ret < ret) {
          const liste = el(p[3] ? 'ol' : 'ul');
          if (p[3] && p[3] !== '1') liste.start = +p[3];
          (haut && haut.liste.lastElementChild || racine).append(liste);
          haut = { ret, liste }; pile.push(haut);
        }
        const li = el('li'); enLigne(li, p[4]); haut.liste.append(li); para = null; continue;
      }
      if (pile.length && /^\s/.test(ligne)) {          // suite d'une puce
        const li = pile[pile.length - 1].liste.lastElementChild; li.append(el('br')); enLigne(li, t); continue;
      }
      pile = [];
      if (para) para.append(el('br')); else { para = el('p'); racine.append(para); }
      enLigne(para, t);
    }
    return racine;
  }

  /* ---- affichage ---- */
  const enBas = () => { zone.scrollTop = zone.scrollHeight; };
  function montrerQuestion(x) {
    const bloc = el('section', 'ech'), l = el('div', 'lq'), b = el('button', 'suppr'); b.type = 'button';
    b.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
    b.addEventListener('click', () => supprimer(x));
    l.append(el('div', 'q', x.q), b); bloc.append(l); fil.append(bloc); blocs.set(x, bloc); nommerCroix(x);
  }
  function nommerCroix(x) {
    const b = blocs.get(x).querySelector('.suppr'), t = enCours === x ? 'Annuler cette recherche' : 'Supprimer cette recherche';
    b.title = t; b.setAttribute('aria-label', t);
  }
  /* Croix : retire la question et sa réponse ; si la recherche est en cours, on cesse de l'attendre. */
  function supprimer(x) {
    if (enCours === x) { tour++; enCours = null; occuper(false); }
    blocs.get(x).remove();
    etat.echanges = etat.echanges.filter((y) => y !== x);
    if (!etat.echanges.length) { etat.session = nouvelleSession(); accueil.hidden = false; zone.scrollTop = 0; }   // plus rien : l'assistant oublie aussi
    garder();
    if (!matchMedia('(pointer:coarse)').matches) q.focus();
  }
  function montrerReponse(x) {
    const txt = x.r;
    const r = el('article', 'r'); r.append(markdown(txt));
    const pied = el('div', 'pied'), c = el('button', 'lien', 'Copier la réponse'); c.type = 'button';
    c.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(txt); c.textContent = 'Copié'; } catch (e) { c.textContent = 'Copie impossible'; }
      setTimeout(() => { c.textContent = 'Copier la réponse'; }, 1800);
    });
    pied.append(c); r.append(pied); blocs.get(x).append(r);
  }
  function montrerErreur(x, txt) {
    const e = el('div', 'msg err', txt); e.setAttribute('role', 'alert');
    const b = el('button', 'lien', 'Renvoyer la question'); b.type = 'button';
    b.addEventListener('click', () => { if (enCours) return; e.remove(); suivre(x, true); });
    e.append(b); blocs.get(x).append(e); e.scrollIntoView({ block: 'nearest' });
  }
  function attente(x) {
    const a = el('div', 'attente'), s = el('span', 'spin'); s.setAttribute('aria-hidden', 'true');
    const t = el('span', '', 'Recherche dans la base documentaire…');
    a.append(s, t); blocs.get(x).append(a); a.scrollIntoView({ block: 'nearest' });
    const m = setTimeout(() => { t.textContent = 'Toujours en cours : une réponse détaillée peut prendre une minute.'; }, 25000);
    return () => { clearTimeout(m); a.remove(); };
  }
  function occuper(oui) { envoyer.disabled = oui || !actif; }

  /* ---- échange avec le portail ---- */
  async function appel(url, opt) {
    const r = await fetch(url, Object.assign({ credentials: 'same-origin', cache: 'no-store' }, opt));
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) { location.href = '/login?next=' + encodeURIComponent('/consult'); throw new Error('session'); }
    if (!r.ok || !j.ok) { const e = new Error(j.error || 'Réponse impossible pour le moment : réessayez.'); e.clair = true; throw e; }
    return j;
  }
  async function attendre(job, monTour) {
    let rates = 0;
    for (;;) {
      await new Promise((f) => setTimeout(f, 1500));
      if (monTour !== tour) return null;
      try {
        const j = await appel('/api/consult/' + job);
        rates = 0;
        if (j.fini) return j.reponse;
      } catch (e) {
        if (e.clair || e.message === 'session' || ++rates > 8) throw e;   // coupure réseau brève : on insiste
      }
    }
  }
  async function suivre(x, lancer) {
    const monTour = ++tour;
    enCours = x; occuper(true); nommerCroix(x);
    const finir = attente(x);
    try {
      if (lancer) {
        const j = await appel('/api/consult', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ session: etat.session, question: x.q }) });
        if (monTour !== tour) return;
        x.job = j.job; garder();
      }
      const rep = await attendre(x.job, monTour);
      if (monTour !== tour) return;
      finir();
      x.job = ''; x.r = rep; garder();
      montrerReponse(x); blocs.get(x).scrollIntoView({ block: 'start' });
    } catch (e) {
      if (monTour !== tour || e.message === 'session') return;
      finir(); x.job = ''; garder();
      montrerErreur(x, e.clair ? e.message : 'Connexion interrompue : vérifiez votre réseau.');
    } finally {
      finir();
      if (monTour === tour) { enCours = null; occuper(false); nommerCroix(x); }
    }
  }
  function poser(question) {
    const x = { q: question };
    accueil.hidden = true; etat.echanges.push(x); garder(); montrerQuestion(x); suivre(x, true);
  }

  function ajuster() { q.style.height = 'auto'; q.style.height = Math.min(q.scrollHeight + 3, 180) + 'px'; }
  q.addEventListener('input', ajuster);
  q.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !matchMedia('(pointer:coarse)').matches) {
      e.preventDefault(); $('#saisie').requestSubmit();
    }
  });
  $('#saisie').addEventListener('submit', (e) => {
    e.preventDefault();
    const t = q.value.trim();
    if (!t || envoyer.disabled) return;
    q.value = ''; ajuster(); poser(t);
  });
  $('#exemples').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    q.value = b.textContent; ajuster(); q.focus();
  });
  $('#nouveau').addEventListener('click', () => {
    tour++; enCours = null; etat = { session: nouvelleSession(), echanges: [] }; garder();
    fil.replaceChildren(); accueil.hidden = false; occuper(false); zone.scrollTop = 0; q.focus();
  });

  /* ---- ouverture ---- */
  relire();
  if (!actif) { $('#inactif').hidden = false; accueil.hidden = true; q.disabled = true; $('#nouveau').disabled = true; occuper(true); return; }
  if (etat.echanges.length) {
    accueil.hidden = true;
    for (const x of etat.echanges) {
      montrerQuestion(x);
      if (x.r) montrerReponse(x);
      else if (x.job && !enCours) suivre(x, false);
      else montrerErreur(x, 'Cette question est restée sans réponse.');
    }
    enBas();
  }
  garder();
  if (!matchMedia('(pointer:coarse)').matches) q.focus();
})();
