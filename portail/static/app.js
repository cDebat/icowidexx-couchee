'use strict';
(function () {
  const $ = (s) => document.querySelector(s);
  const dlg = $('#dlg'), frm = $('#frm'), num = $('#num'), out = $('#out'), go = $('#go');

  function el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else e.setAttribute(k, v);
    }
    for (const c of kids) if (c != null) e.append(c);
    return e;
  }
  const msg = (kind, text) => el('div', { class: 'msg ' + kind, role: kind === 'err' ? 'alert' : 'status', text });

  function ouvrir(valeur) {
    out.replaceChildren();
    if (typeof valeur === 'string') num.value = valeur;
    if (!dlg.open) dlg.showModal();
    setTimeout(() => { num.focus(); num.select(); }, 30);
  }
  function fermer() { dlg.close(); history.replaceState(null, '', location.pathname); }

  $('#open-fexvet').addEventListener('click', () => ouvrir());
  $('#dlg-x').addEventListener('click', fermer);
  dlg.addEventListener('click', (e) => { if (e.target === dlg) fermer(); });   // clic sur le fond
  dlg.addEventListener('cancel', () => history.replaceState(null, '', location.pathname));

  const ligne = (dt, valeur, lien) => {
    const dd = el('dd');
    if (valeur) dd.append(lien ? el('a', { href: lien, text: valeur }) : valeur);
    else dd.append(el('span', { class: 'none', text: 'non renseigné' }));
    return [el('dt', { text: dt }), dd];
  };

  function carteEleveur(o) {
    const dl = el('dl');
    const tel = (o.tel || '').replace(/[^\d+]/g, '');
    for (const n of [
      ...ligne('Adresse', o.adresse),
      ...ligne('Commune', o.commune),
      ...ligne('Téléphone', o.tel, tel ? 'tel:' + tel : ''),
      ...ligne('E-mail', o.mail, o.mail ? 'mailto:' + o.mail : ''),
    ]) dl.append(n);
    return el('section', { class: 'farm', 'aria-label': 'Coordonnées de l\'éleveur' },
      el('h3', { text: o.nom || '—' }),
      el('p', { class: 'sub', text: 'N° de cheptel ' + o.num }),
      dl);
  }

  function carteFichier(titre, info, dlLabel, ouvrirLabel, miniature) {
    if (!info) {
      return el('div', { class: 'file vide' }, el('div', { text: titre + ' : aucun fichier trouvé dans Dropbox.' }));
    }
    const acts = el('div', { class: 'acts' },
      el('a', { class: 'btn', href: info.url, target: '_blank', rel: 'noopener', text: ouvrirLabel }),
      el('a', { class: 'btn sec', href: info.url + '?dl=1', text: dlLabel }));
    const meta = el('p', { class: 'meta', text: info.periode
      ? 'Période : ' + info.periode + ' · édité le ' + info.edite
      : 'Vue du ' + info.date });
    const kids = [el('h4', { text: titre }), meta];
    if (miniature) {
      kids.push(el('a', { class: 'thumb', href: info.url, target: '_blank', rel: 'noopener', 'aria-label': 'Voir la vue synoptique en grand' },
        el('img', { src: info.url, alt: 'Vue synoptique', loading: 'lazy' })));
    }
    if (!miniature) kids.push(el('div', { class: 'docico', 'aria-hidden': 'true' }, el('span', { text: 'PDF' })));
    kids.push(acts);
    return el('div', { class: 'file' }, ...kids);
  }

  async function chercher(brut) {
    const n = brut.replace(/\D/g, '');
    out.replaceChildren();
    if (!n) { out.append(msg('err', 'Saisissez un numéro de cheptel (chiffres uniquement).')); num.focus(); return; }
    go.disabled = true; go.replaceChildren(el('span', { class: 'spin', 'aria-hidden': 'true' }), ' Recherche…');
    try {
      const r = await fetch('/api/fexvet?num=' + encodeURIComponent(n), { credentials: 'same-origin', cache: 'no-store' });
      const j = await r.json().catch(() => ({}));
      if (r.status === 401) { location.href = '/login?next=' + encodeURIComponent('/'); return; }
      if (!r.ok || !j.ok) { out.append(msg('err', j.error || 'Recherche impossible : réessayez.')); return; }
      history.replaceState(null, '', '#fexvet=' + j.eleveur.num);
      const res = el('div', { class: 'res' }, carteEleveur(j.eleveur));
      const rapports = (j.rapports || []).filter((r) => r.pdf || r.img);
      if (!rapports.length) {
        res.append(msg('info', j.dossier
          ? 'Le dossier FExVet de cet élevage existe dans Dropbox, mais il ne contient ni rapport PDF ni vue synoptique reconnus.'
          : 'Aucun rapport FExVet dans Dropbox pour cet élevage (dossier FExVet/' + j.eleveur.num + ' introuvable).'));
      } else {
        // un bloc par source (Lely, iCownect…) quand l'élevage a un rapport par source
        for (const r of rapports) {
          const suffixe = r.source ? ' · ' + r.source : '';
          if (r.source) res.append(el('h3', { class: 'source', text: 'Données ' + r.source }));
          res.append(el('div', { class: 'files' },
            carteFichier('Rapport FExVet' + suffixe, r.pdf, 'Télécharger', 'Ouvrir le rapport', false),
            carteFichier('Vue synoptique' + suffixe, r.img, 'Télécharger', 'Voir en grand', true)));
        }
      }
      out.append(res);
    } catch (e) {
      out.append(msg('err', 'Connexion impossible : vérifiez votre réseau et réessayez.'));
    } finally {
      go.disabled = false; go.replaceChildren('Rechercher');
    }
  }

  frm.addEventListener('submit', (e) => { e.preventDefault(); chercher(num.value); });

  // lien direct : https://equipe.primholstein.eu/#fexvet=22014108
  const m = location.hash.match(/^#fexvet=(\d{5,12})$/);
  if (m) { ouvrir(m[1]); chercher(m[1]); }
})();
