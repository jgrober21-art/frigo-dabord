// Relais Frigo d'abord : garde la clé API Anthropic côté serveur et applique des quotas.
//
// Variables à définir dans Cloudflare (Settings > Variables and Secrets) :
//   ANTHROPIC_KEY    (secret)  clé sk-ant-... dédiée au relais
//   CODES            (secret)  JSON {"code": "Prénom", ...}  ex. {"marie-k7q2p":"Marie","paul-x9m4t":"Paul"}
//   MENUS_PAR_JOUR   (texte)   menus + « autre idée » par personne et par jour   (défaut 3)
//   PHOTOS_PAR_JOUR  (texte)   photos d'étagère par personne et par jour         (défaut 5)
//   TOTAL_PAR_JOUR   (texte)   toutes demandes IA confondues, pour toute la famille (défaut 10)
//   ORIGINES         (texte)   sites autorisés, séparés par des virgules (défaut https://jgrober21-art.github.io)
//   ADMIN_CLE        (secret)  mot de passe de la page de rapport : https://<adresse du relais>/rapport?cle=...
//   PRIX_ENTREE      (texte)   $ par million de jetons lus, modèle des menus    (défaut 2)
//   PRIX_SORTIE      (texte)   $ par million de jetons écrits, modèle des menus (défaut 10)
//   PRIX_RAPIDE_ENTREE / PRIX_RAPIDE_SORTIE (texte)  idem pour le modèle des étiquettes (sans valeur : coût non estimé)
// Liaison KV (Settings > Bindings) : un espace KV lié sous le nom QUOTA.

const MODELE = 'claude-sonnet-5-5';
const MODELE_RAPIDE = 'claude-haiku-5-5';
const PLAFOND_SORTIE = { menu: 12000, swap: 4000, photo: 3000, label: 300, test: 50 };
const SEAU = { menu: 'menu', swap: 'menu', photo: 'photo', label: 'label', test: 'test' };

export default {
  async fetch(req, env) {
    const origines = (env.ORIGINES || 'https://jgrober21-art.github.io').split(',').map(s => s.trim());
    const origin = req.headers.get('Origin') || '';
    const cors = {
      'Access-Control-Allow-Origin': origines.includes(origin) ? origin : origines[0],
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'content-type',
      'Vary': 'Origin',
    };
    const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...cors, 'content-type': 'application/json' } });
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (req.method === 'GET' && new URL(req.url).pathname === '/rapport') return rapport(req, env);
    if (req.method !== 'POST') return json({ error: 'Méthode non autorisée' }, 405);
    if (!origines.includes(origin)) return json({ error: 'Site non autorisé' }, 403);

    let b;
    try { b = await req.json(); } catch { return json({ error: 'Requête illisible' }, 400); }

    let codes = {};
    try { codes = JSON.parse(env.CODES || '{}'); } catch { return json({ error: 'Relais mal configuré (CODES)' }, 500); }
    const qui = typeof b.code === 'string' ? codes[b.code.trim()] : null;
    if (!qui) return json({ error: 'Code famille inconnu ou désactivé.' }, 401);

    const kind = b.kind;
    if (!SEAU[kind]) return json({ error: 'Type de demande inconnu' }, 400);
    if (kind === 'test') return json({ content: [{ type: 'text', text: '{"ok":true}' }], stop_reason: 'end_turn', qui });

    // Une seule question, texte + 4 images au plus, taille bornée
    const m = b.messages;
    if (!Array.isArray(m) || m.length !== 1 || m[0].role !== 'user' || !Array.isArray(m[0].content)) return json({ error: 'Requête refusée' }, 400);
    const imgs = m[0].content.filter(c => c.type === 'image').length;
    if (imgs > 4 || JSON.stringify(m).length > 8_000_000) return json({ error: 'Trop de photos ou photos trop lourdes' }, 413);

    // Quotas du jour
    const limites = {
      menu: +env.MENUS_PAR_JOUR || 3,
      photo: +env.PHOTOS_PAR_JOUR || 5,
      label: 20,
    };
    const total = +env.TOTAL_PAR_JOUR || 10;
    const seau = SEAU[kind];
    const jour = new Date().toISOString().slice(0, 10);
    const kQui = `${jour}:${qui}:${seau}`, kTous = `${jour}:tous`;
    const [nQui, nTous] = await Promise.all([env.QUOTA.get(kQui), env.QUOTA.get(kTous)]).then(v => v.map(x => +x || 0));
    const mots = { menu: 'menus', photo: 'photos', label: 'lectures d\'étiquette' };
    if (nQui >= limites[seau]) return json({ error: `Limite du jour atteinte : ${limites[seau]} ${mots[seau]} par personne. Réessayez demain.` }, 429);
    if (nTous >= total) return json({ error: 'Limite familiale du jour atteinte. Réessayez demain.' }, 429);
    await Promise.all([
      env.QUOTA.put(kQui, String(nQui + 1), { expirationTtl: 172800 }),
      env.QUOTA.put(kTous, String(nTous + 1), { expirationTtl: 172800 }),
    ]);

    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': env.ANTHROPIC_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: kind === 'label' ? MODELE_RAPIDE : MODELE, max_tokens: PLAFOND_SORTIE[kind], messages: m }),
    });
    const out = await r.text();
    if (r.ok) {
      try {
        const u = JSON.parse(out).usage || {};
        const rapide = kind === 'label';
        const kMois = `mois:${jour.slice(0, 7)}:${qui}`;
        const m = JSON.parse((await env.QUOTA.get(kMois)) || '{}');
        m[seau] = (m[seau] || 0) + 1;
        const pre = rapide ? 'r_' : '';
        m[pre + 'entree'] = (m[pre + 'entree'] || 0) + (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
        m[pre + 'sortie'] = (m[pre + 'sortie'] || 0) + (u.output_tokens || 0);
        await env.QUOTA.put(kMois, JSON.stringify(m), { expirationTtl: 60 * 60 * 24 * 400 });
      } catch {}
    }
    return new Response(out, { status: r.status, headers: { ...cors, 'content-type': 'application/json' } });
  },
};

async function rapport(req, env) {
  const html = (body, s = 200) => new Response(`<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Rapport Frigo d'abord</title><style>body{font:16px/1.5 system-ui,sans-serif;margin:24px;color:#1d1a17}h1{font-size:24px}h2{font-size:19px;margin-top:28px}table{border-collapse:collapse;width:100%;max-width:820px}th,td{padding:8px 10px;border-bottom:1px solid #e6e0d9;text-align:right;white-space:nowrap}th:first-child,td:first-child{text-align:left}th{background:#f3f3f3}tr.t td{font-weight:600}p{color:#6b625a;max-width:70ch}.w{overflow-x:auto}</style></head><body>${body}</body></html>`, { status: s, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
  const cle = new URL(req.url).searchParams.get('cle') || '';
  if (!env.ADMIN_CLE || cle !== env.ADMIN_CLE) return html('<h1>Accès refusé</h1>', 403);
  const esc = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = v => (v === undefined || v === '' || isNaN(+v)) ? null : +v;
  const pE = num(env.PRIX_ENTREE) ?? 2, pS = num(env.PRIX_SORTIE) ?? 10;
  const rE = num(env.PRIX_RAPIDE_ENTREE), rS = num(env.PRIX_RAPIDE_SORTIE);
  const lignes = [];
  let cursor;
  do {
    const l = await env.QUOTA.list({ prefix: 'mois:', cursor });
    for (const k of l.keys) {
      const [, mois, ...q] = k.name.split(':');
      const m = JSON.parse((await env.QUOTA.get(k.name)) || '{}');
      lignes.push({ mois, qui: q.join(':'), ...m });
    }
    cursor = l.list_complete ? null : l.cursor;
  } while (cursor);
  if (!lignes.length) return html("<h1>Rapport Frigo d'abord</h1><p>Aucune utilisation enregistrée pour l'instant.</p>");
  const fmt = n => n.toLocaleString('fr-FR');
  const cout = m => {
    let c = ((m.entree || 0) * pE + (m.sortie || 0) * pS) / 1e6, sur = true;
    if ((m.r_entree || m.r_sortie)) { if (rE === null || rS === null) sur = false; else c += ((m.r_entree || 0) * rE + (m.r_sortie || 0) * rS) / 1e6; }
    return { c, sur };
  };
  const mois = [...new Set(lignes.map(l => l.mois))].sort().reverse();
  let body = `<h1>Rapport Frigo d'abord</h1><p>Utilisations réussies de l'IA par personne et par mois, et coût estimé en dollars aux tarifs indiqués dans les réglages du relais (${pE} $ et ${pS} $ par million de jetons lus et écrits). L'estimation est à rapprocher des dépenses affichées sur la console Anthropic.</p>`;
  for (const mo of mois) {
    const L = lignes.filter(l => l.mois === mo).sort((a, b) => a.qui.localeCompare(b.qui));
    const tot = { menu: 0, photo: 0, label: 0, entree: 0, sortie: 0, c: 0, sur: true };
    const rows = L.map(m => {
      const { c, sur } = cout(m);
      tot.menu += m.menu || 0; tot.photo += m.photo || 0; tot.label += m.label || 0;
      tot.entree += (m.entree || 0) + (m.r_entree || 0); tot.sortie += (m.sortie || 0) + (m.r_sortie || 0); tot.c += c; tot.sur = tot.sur && sur;
      return `<tr><td>${esc(m.qui)}</td><td>${m.menu || 0}</td><td>${m.photo || 0}</td><td>${m.label || 0}</td><td>${fmt((m.entree || 0) + (m.r_entree || 0))}</td><td>${fmt((m.sortie || 0) + (m.r_sortie || 0))}</td><td>${sur ? '' : '≥ '}${c.toFixed(2).replace('.', ',')} $</td></tr>`;
    }).join('');
    body += `<h2>${esc(mo)}</h2><div class="w"><table><tr><th>Personne</th><th>Menus</th><th>Photos</th><th>Étiquettes</th><th>Jetons lus</th><th>Jetons écrits</th><th>Coût estimé</th></tr>${rows}<tr class="t"><td>Total</td><td>${tot.menu}</td><td>${tot.photo}</td><td>${tot.label}</td><td>${fmt(tot.entree)}</td><td>${fmt(tot.sortie)}</td><td>${tot.sur ? '' : '≥ '}${tot.c.toFixed(2).replace('.', ',')} $</td></tr></table></div>`;
  }
  body += `<p>« ≥ » : le coût des lectures d'étiquette n'est pas compté, faute de tarif renseigné (PRIX_RAPIDE_ENTREE et PRIX_RAPIDE_SORTIE). Les données sont gardées environ 13 mois.</p>`;
  return html(body);
}
