// Historique du sponsoring des saisons passées : lecture pour la page « Historique » et import idempotent
// depuis un fichier JSON (reconstitué depuis le Drive ; jamais versionné car il contient des coordonnées).
const { query, pool } = require('./db');

const STATUSES = ['signed', 'negotiation', 'contacted', 'declined', 'to_contact'];
const CONTRIBUTIONS = ['money', 'material', 'service', 'mixed'];
const CONFIDENCES = ['document', 'suivi', 'deduit'];
const SEASON_RE = /^S\d{2}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const text = (value, max) => {
  const v = String(value ?? '').trim();
  return v ? v.slice(0, max) : null;
};
const isUrl = (u) => typeof u === 'string' && /^https:\/\/(drive|docs)\.google\.com\//.test(u);

const sources = (list) =>
  (Array.isArray(list) ? list : [])
    .filter((s) => s && isUrl(s.url))
    .map((s) => ({ title: text(s.title, 200) || 'Fichier du Drive', url: s.url.slice(0, 500) }))
    .slice(0, 20);

const contacts = (list) =>
  (Array.isArray(list) ? list : [])
    .map((c) => ({ name: text(c?.name, 200), role: text(c?.role, 200), email: text(c?.email, 255), phone: text(c?.phone, 50) }))
    .filter((c) => c.name || c.email || c.phone)
    .slice(0, 20);

/** Fiche d'import validée et nettoyée (lève une erreur lisible si elle est inexploitable). */
function parseEntry(raw, seasonCodes) {
  const name = text(raw?.name, 200);
  if (!name) throw new Error('Partenaire sans nom');
  if (!seasonCodes.has(raw.season)) throw new Error(`${name} : saison inconnue « ${raw.season} »`);
  if (!STATUSES.includes(raw.status)) throw new Error(`${name} : statut inconnu « ${raw.status} »`);
  const amount = raw.amount === null || raw.amount === undefined || raw.amount === '' ? null : Number(raw.amount);
  if (amount !== null && !(Number.isFinite(amount) && amount >= 0)) throw new Error(`${name} : montant invalide`);
  return {
    season: raw.season,
    name,
    status: raw.status,
    tier: text(raw.tier, 40),
    contributionType: CONTRIBUTIONS.includes(raw.contributionType) ? raw.contributionType : null,
    amount,
    amountDetails: text(raw.amountDetails, 2000),
    contacts: contacts(raw.contacts),
    counterparts: (Array.isArray(raw.counterparts) ? raw.counterparts : []).map((c) => text(c, 300)).filter(Boolean).slice(0, 30),
    owner: text(raw.owner, 200),
    origin: text(raw.origin, 200),
    firstContact: DATE_RE.test(raw.firstContact || '') ? raw.firstContact : null,
    notes: text(raw.notes, 4000),
    confidence: CONFIDENCES.includes(raw.confidence) ? raw.confidence : 'suivi',
    sources: sources(raw.sources),
  };
}

/** Chiffres d'une saison : fiches, signés, montant connu des signés, répartition par statut et par rang. */
function seasonStats(entries) {
  const byStatus = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  const byTier = {};
  let amount = 0;
  let withAmount = 0;
  for (const e of entries) {
    byStatus[e.status] += 1;
    if (e.status !== 'signed') continue;
    if (e.tier) byTier[e.tier] = (byTier[e.tier] || 0) + 1;
    if (e.amount !== null && e.amount !== undefined) {
      amount += Number(e.amount);
      withAmount += 1;
    }
  }
  return { count: entries.length, signed: byStatus.signed, amountSigned: Math.round(amount * 100) / 100, signedWithAmount: withAmount, byStatus, byTier };
}

const formatEntry = (r) => ({
  id: r.id,
  season: r.season,
  name: r.name,
  status: r.status,
  tier: r.tier,
  contributionType: r.contribution_type,
  amount: r.amount === null ? null : Number(r.amount),
  amountDetails: r.amount_details || '',
  contacts: r.contacts,
  counterparts: r.counterparts,
  owner: r.owner || '',
  origin: r.origin || '',
  firstContact: r.first_contact,
  notes: r.notes || '',
  confidence: r.confidence,
  sources: r.sources,
});

/** Saisons (les plus récentes d'abord) avec leurs chiffres, et toutes les fiches. */
async function listHistory() {
  const [seasons, rows] = await Promise.all([
    query('SELECT code, label, period, sources, notes FROM sponsor_history_seasons ORDER BY code DESC'),
    query('SELECT * FROM sponsor_history ORDER BY season DESC, LOWER(name)'),
  ]);
  const entries = rows.rows.map(formatEntry);
  return {
    seasons: seasons.rows.map((s) => ({
      code: s.code,
      label: s.label,
      period: s.period,
      sources: s.sources,
      notes: s.notes || '',
      stats: seasonStats(entries.filter((e) => e.season === s.code)),
    })),
    entries,
  };
}

/**
 * Import (ou mise à jour) depuis { seasons: { S24: { label, period, sources } }, entries: [...] }.
 * Idempotent : une fiche par partenaire et par saison, mise à jour si elle existe ; rien n'est supprimé.
 */
async function importHistory(data) {
  const seasonEntries = Object.entries(data?.seasons || {});
  for (const [code] of seasonEntries) if (!SEASON_RE.test(code)) throw new Error(`Code de saison invalide : ${code}`);
  const codes = new Set(seasonEntries.map(([code]) => code));
  const entries = (data?.entries || []).map((e) => parseEntry(e, codes));
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const [code, s] of seasonEntries) {
      await client.query(
        `INSERT INTO sponsor_history_seasons (code, label, period, sources, notes) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (code) DO UPDATE SET label = EXCLUDED.label, period = EXCLUDED.period, sources = EXCLUDED.sources,
           notes = COALESCE(EXCLUDED.notes, sponsor_history_seasons.notes), updated_at = NOW()`,
        [code, text(s.label, 80) || code, text(s.period, 20) || '', JSON.stringify(sources(s.sources)), text(s.notes, 4000)]
      );
    }
    let inserted = 0;
    let updated = 0;
    for (const e of entries) {
      const { rows } = await client.query(
        `INSERT INTO sponsor_history (season, name, status, tier, contribution_type, amount, amount_details, contacts, counterparts,
                                      owner, origin, first_contact, notes, confidence, sources)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
         ON CONFLICT (season, LOWER(name)) DO UPDATE SET
           name = EXCLUDED.name, status = EXCLUDED.status, tier = EXCLUDED.tier, contribution_type = EXCLUDED.contribution_type,
           amount = EXCLUDED.amount, amount_details = EXCLUDED.amount_details, contacts = EXCLUDED.contacts,
           counterparts = EXCLUDED.counterparts, owner = EXCLUDED.owner, origin = EXCLUDED.origin,
           first_contact = EXCLUDED.first_contact, notes = EXCLUDED.notes, confidence = EXCLUDED.confidence,
           sources = EXCLUDED.sources, updated_at = NOW()
         RETURNING (xmax = 0) AS inserted`,
        [
          e.season, e.name, e.status, e.tier, e.contributionType, e.amount, e.amountDetails, JSON.stringify(e.contacts),
          JSON.stringify(e.counterparts), e.owner, e.origin, e.firstContact, e.notes, e.confidence, JSON.stringify(e.sources),
        ]
      );
      if (rows[0].inserted) inserted += 1;
      else updated += 1;
    }
    await client.query('COMMIT');
    return { seasons: seasonEntries.length, inserted, updated };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { parseEntry, seasonStats, listHistory, importHistory };
