'use strict';
/* Discussion FExVet-Consult : envoie la question au portail (/api/consult), puis attend la réponse.
   Les recherches et leurs réponses restent sur cet appareil (localStorage) : les revoir ne coûte rien. */
(function () {
  const $ = (s) => document.querySelector(s);
  const fil = $('#fil'), zone = $('main'), q = $('#q'), envoyer = $('#envoyer'), accueil = $('#accueil');
  const actif = document.body.dataset.actif === '1';
  const HISTO = 'fexvet-consult-historique', CAS = 'fexvet-consult-cas', ANCIEN = 'fexvet-consult';
  const MAX = 100, VISIBLES = 10;                    // recherches gardées ; affichées avant « Voir les autres »
  /* cas : { s: session, e: [{ q: question, t: date, r: réponse, tr: date de réponse, job: recherche en cours }] }
     tour : invalide une attente abandonnée */
  let cas = null, tour = 0, enCours = null, memoire = [], tout = false;
  const ouverts = new Map(), blocs = new WeakMap();  // cas déjà chargés ; échange → son bloc dans la page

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

  /* ---- historique de l'appareil ---- */
  function lire() {
    try {
      const h = JSON.parse(localStorage.getItem(HISTO));
      if (Array.isArray(h)) memoire = h.filter((c) => c && c.s && Array.isArray(c.e) && c.e.length);
    } catch (e) { /* stockage indisponible : l'historique vit le temps de la page */ }
    return memoire;
  }
  const dernier = (c) => c.e[c.e.length - 1].t;
  function ecrire(c) {                               // relit avant d'écrire : un autre onglet a pu ajouter des recherches
    let h = lire().filter((x) => x.s !== c.s);
    if (c.e.length) h.push(c);
    h.sort((a, b) => dernier(b) - dernier(a));
    let n = 0; h = h.filter((x) => x === c || (n += x.e.length) <= MAX);
    memoire = h;
    while (h.length) {
      try { localStorage.setItem(HISTO, JSON.stringify(h)); return; } catch (e) { h = h.slice(0, -1); }   // plein : on retire le plus ancien
    }
    try { localStorage.removeItem(HISTO); } catch (e) { /* rien */ }
  }
  function charger(s) {
    if (!ouverts.has(s)) { const c = lire().find((x) => x.s === s); if (!c) return null; ouverts.set(s, c); }
    return ouverts.get(s);
  }
  function noterCas(s) { try { if (s) sessionStorage.setItem(CAS, s); else sessionStorage.removeItem(CAS); } catch (e) { /* rien */ } }
  function recherches() {                            // toutes les questions, de la plus récente à la plus ancienne
    return lire().flatMap((c) => c.e.map((x) => ({ s: c.s, x }))).sort((a, b) => b.x.t - a.x.t);
  }
  const cle = (t) => t.toLowerCase().replace(/[\s.?!…]+/g, ' ').trim();
  function quand(t) {
    const d = new Date(t), h = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }).replace(':', ' h ');
    const jour = new Date().toDateString() === d.toDateString() ? "aujourd'hui" : 'le ' + d.toLocaleDateString('fr-FR');
    return jour + ' à ' + h;
  }
  function croix(titre, action) {
    const b = el('button', 'suppr'); b.type = 'button'; b.title = titre; b.setAttribute('aria-label', titre);
    b.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
    b.addEventListener('click', action); return b;
  }
  function oublier(s, t) {                           // supprime une question et sa réponse de l'historique
    const c = charger(s); if (!c) return;
    c.e = c.e.filter((x) => x.t !== t); ecrire(c);
  }
  function montrerHistorique() {
    const l = recherches(), ul = $('#histo');
    $('#recentes').hidden = !l.length; $('#modeles').hidden = !!l.length;
    ul.replaceChildren(...(tout ? l : l.slice(0, VISIBLES)).map(({ s, x }) => {
      const li = el('li'), b = el('button', 'revoir'); b.type = 'button';
      b.append(el('span', 'texte', x.q), el('small', '', x.r ? quand(x.t) : x.job ? 'Recherche en cours' : 'Sans réponse'));
      b.addEventListener('click', () => ouvrir(s, x.t));
      li.append(b, croix('Supprimer cette recherche', () => { oublier(s, x.t); montrerHistorique(); }));
      return li;
    }));
    const plus = $('#plus'); plus.hidden = tout || l.length <= VISIBLES;
    plus.textContent = 'Voir les ' + (l.length - VISIBLES) + ' autres';
  }
  function allerAccueil() {
    tour++; enCours = null; cas = { s: nouvelleSession(), e: [] }; ouverts.set(cas.s, cas); noterCas('');
    fil.replaceChildren(); montrerHistorique(); accueil.hidden = false; occuper(false); zone.scrollTop = 0;
  }
  function ouvrir(s, t) {                            // réaffiche un cas enregistré, sans nouvelle recherche
    const c = charger(s); if (!c || !c.e.length) { montrerHistorique(); return; }
    tour++; enCours = null; cas = c; noterCas(s); occuper(false);
    accueil.hidden = true; fil.replaceChildren();
    for (const x of c.e) {
      montrerQuestion(x);
      if (x.r) montrerReponse(x);
      else if (x.job && !enCours) suivre(x, false);
      else montrerErreur(x, 'Cette question est restée sans réponse.');
    }
    const cible = c.e.find((x) => x.t === t) || c.e[c.e.length - 1];
    blocs.get(cible).scrollIntoView({ block: 'start' });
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
  function montrerQuestion(x) {
    const b = el('section', 'ech'), l = el('div', 'lq');
    l.append(el('div', 'q', x.q), croix('Supprimer cette recherche', () => supprimer(x)));
    b.append(l); fil.append(b); blocs.set(x, b);
  }
  function nommerCroix(x) {
    const b = blocs.get(x).querySelector('.suppr'), t = enCours === x ? 'Annuler cette recherche' : 'Supprimer cette recherche';
    b.title = t; b.setAttribute('aria-label', t);
  }
  /* Croix : retire la question et sa réponse ; si la recherche est en cours, on cesse de l'attendre. */
  function supprimer(x) {
    if (enCours === x) { tour++; enCours = null; occuper(false); }
    blocs.get(x).remove(); oublier(cas.s, x.t);
    if (!cas.e.length) allerAccueil();               // plus rien dans ce cas : l'assistant l'oublie aussi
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
    const n = el('button', 'lien', 'Refaire la recherche'); n.type = 'button'; n.title = 'Pose de nouveau la question (recherche facturée)';
    n.addEventListener('click', () => { if (!enCours) poser(x.q); });
    pied.append(el('span', 'date', 'Réponse enregistrée ' + quand(x.tr || x.t)), n, c); r.append(pied); blocs.get(x).append(r);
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
    const monTour = ++tour, c = cas;
    enCours = x; occuper(true); nommerCroix(x);
    const finir = attente(x);
    try {
      if (lancer) {
        const j = await appel('/api/consult', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ session: c.s, question: x.q }) });
        x.job = j.job;
        if (c.e.includes(x)) ecrire(c);              // même si on est passé à un autre cas : la réponse reste récupérable
        if (monTour !== tour) return;
      }
      const rep = await attendre(x.job, monTour);
      if (monTour !== tour) return;
      finir();
      x.job = ''; x.r = rep; x.tr = Date.now(); ecrire(c);
      montrerReponse(x); blocs.get(x).scrollIntoView({ block: 'start' });
    } catch (e) {
      if (monTour !== tour || e.message === 'session') return;
      finir(); x.job = ''; ecrire(c);
      montrerErreur(x, e.clair ? e.message : 'Connexion interrompue : vérifiez votre réseau.');
    } finally {
      finir();
      if (monTour === tour) { enCours = null; occuper(false); nommerCroix(x); }
    }
  }
  function poser(question) {
    const x = { q: question, t: Date.now() };
    accueil.hidden = true; cas.e.push(x); ecrire(cas); noterCas(cas.s); montrerQuestion(x); suivre(x, true);
  }
  function demander(question) {                      // depuis l'accueil, une question déjà posée est réaffichée au lieu d'être refacturée
    const deja = !cas.e.length && recherches().find(({ x }) => x.r && cle(x.q) === cle(question));
    if (deja) ouvrir(deja.s, deja.x.t); else poser(question);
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
    q.value = ''; ajuster(); demander(t);
  });
  $('#exemples').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    q.value = b.textContent; ajuster(); q.focus();
  });
  $('#nouveau').addEventListener('click', () => { allerAccueil(); q.focus(); });
  $('#plus').addEventListener('click', () => { tout = true; montrerHistorique(); });
  addEventListener('storage', (e) => { if (e.key === HISTO && !accueil.hidden) montrerHistorique(); });

  /* ---- ouverture ---- */
  if (!actif) { $('#inactif').hidden = false; accueil.hidden = true; q.disabled = true; $('#nouveau').disabled = true; occuper(true); return; }
  try {                                              // reprise des échanges d'avant l'historique (25/12/2026)
    const a = JSON.parse(sessionStorage.getItem(ANCIEN)); sessionStorage.removeItem(ANCIEN);
    if (a && a.session && a.echanges.length) {
      const t = Date.now() - a.echanges.length;
      ecrire({ s: a.session, e: a.echanges.map((x, i) => ({ q: x.q, r: x.r, job: x.job || '', t: t + i })) });
    }
  } catch (e) { /* rien à reprendre */ }
  let precedent = '';
  try { precedent = sessionStorage.getItem(CAS); } catch (e) { /* rien */ }
  allerAccueil();
  if (precedent) ouvrir(precedent);
  if (!matchMedia('(pointer:coarse)').matches) q.focus({ preventScroll: true });
})();
