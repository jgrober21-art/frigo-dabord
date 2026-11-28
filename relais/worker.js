// Relais Frigo d'abord : garde la clé API Anthropic côté serveur et applique des quotas.
//
// Variables à définir dans Cloudflare (Settings > Variables and Secrets) :
//   ANTHROPIC_KEY    (secret)  clé sk-ant-... dédiée au relais
//   CODES            (secret)  JSON {"code": "Prénom", ...}  ex. {"marie-k7q2p":"Marie","paul-x9m4t":"Paul"}
//   MENUS_PAR_JOUR   (texte)   menus + « autre idée » par personne et par jour   (défaut 3)
//   PHOTOS_PAR_JOUR  (texte)   photos d'étagère par personne et par jour         (défaut 5)
//   TOTAL_PAR_JOUR   (texte)   toutes demandes IA confondues, pour toute la famille (défaut 10)
//   ORIGINES         (texte)   sites autorisés, séparés par des virgules (défaut https://jgrober21-art.github.io)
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
    return new Response(out, { status: r.status, headers: { ...cors, 'content-type': 'application/json' } });
  },
};
