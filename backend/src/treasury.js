// Trésorerie (bureau seulement) : validation des montants, opérations et comptes (logique pure, testée)
// Les montants sont manipulés en centimes (entiers) pour éviter les erreurs d'arrondi, et stockés en NUMERIC(12,2).

const MAX_CENTS = 100_000_000_00; // 100 M€ : garde-fou contre les fautes de frappe
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

class TreasuryError extends Error {}

// « 1 234,56 », « -12.5 », 42 → centimes ; null si invalide
function parseCents(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    const cents = Math.round(value * 100);
    return Math.abs(cents - value * 100) < 1e-6 && Math.abs(cents) <= MAX_CENTS ? cents : null;
  }
  if (typeof value !== 'string') return null;
  const s = value.replace(/[\s  €]/g, '').replace(',', '.');
  const m = s.match(/^([+-]?)(\d+)(?:\.(\d{1,2}))?$/);
  if (!m) return null;
  const cents = Number(m[2]) * 100 + Number((m[3] || '').padEnd(2, '0'));
  if (cents > MAX_CENTS) return null;
  return m[1] === '-' ? -cents : cents;
}

const centsToNumber = (cents) => cents / 100;
const centsToSql = (cents) => (cents / 100).toFixed(2);
// NUMERIC renvoyé par pg sous forme de texte → centimes
const sqlToCents = (value) => (value === null || value === undefined ? 0 : Math.round(Number(value) * 100));

function isValidDate(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

const optionalId = (value, label) => {
  if (value === null || value === '' || value === undefined) return null;
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new TreasuryError(`${label} invalide`);
  return id;
};

const text = (value, max, label, { required = false } = {}) => {
  if (value === null || value === undefined) {
    if (required) throw new TreasuryError(`${label} requis`);
    return null;
  }
  if (typeof value !== 'string') throw new TreasuryError(`${label} invalide`);
  const v = value.trim().replace(/[ \t]+/g, ' ');
  if (required && !v) throw new TreasuryError(`${label} requis`);
  if (v.length > max) throw new TreasuryError(`${label} trop long (${max} caractères max)`);
  return v || null;
};

/**
 * Corps d'une opération → colonnes. partial : seuls les champs présents (modification).
 * amount : montant signé (positif = entrée, négatif = sortie), jamais nul.
 */
function parseOperation(body = {}, { partial = false } = {}) {
  const has = (field) => body[field] !== undefined || !partial;
  const values = {};
  if (has('accountId')) {
    values.account_id = optionalId(body.accountId, 'Compte');
    if (values.account_id === null) throw new TreasuryError('Choisis le compte');
  }
  if (has('date')) {
    if (!isValidDate(body.date)) throw new TreasuryError('Date invalide (AAAA-MM-JJ)');
    values.op_date = body.date;
  }
  if (has('label')) values.label = text(body.label, 300, 'Libellé', { required: true });
  if (has('amount')) {
    const cents = parseCents(body.amount);
    if (cents === null) throw new TreasuryError('Montant invalide (ex : 120,50 ; négatif pour une dépense)');
    if (cents === 0) throw new TreasuryError('Le montant ne peut pas être nul');
    values.amount = centsToSql(cents);
  }
  if (has('categoryId')) values.category_id = optionalId(body.categoryId, 'Catégorie');
  if (has('poleId')) values.pole_id = optionalId(body.poleId, 'Pôle');
  if (has('sponsorId')) values.sponsor_id = optionalId(body.sponsorId, 'Partenaire');
  if (has('reconciled')) values.reconciled = Boolean(body.reconciled);
  if (has('notes')) values.notes = text(body.notes ?? null, 2000, 'Notes');
  return values;
}

function parseAccount(body = {}, { partial = false } = {}) {
  const has = (field) => body[field] !== undefined || !partial;
  const values = {};
  if (has('name')) values.name = text(body.name, 100, 'Nom du compte', { required: true });
  if (has('bank')) values.bank = text(body.bank ?? null, 100, 'Banque');
  if (has('openingBalance')) {
    const cents = parseCents(body.openingBalance ?? 0);
    if (cents === null) throw new TreasuryError('Solde de départ invalide');
    values.opening_balance = centsToSql(cents);
  }
  if (has('openingDate')) {
    if (!isValidDate(body.openingDate)) throw new TreasuryError('Date du solde de départ invalide (AAAA-MM-JJ)');
    values.opening_date = body.openingDate;
  }
  if (body.archived !== undefined) values.archived = Boolean(body.archived);
  return values;
}

const CATEGORY_KINDS = ['in', 'out', 'both'];
const COLOR_RE = /^#[0-9a-f]{6}$/i;

function parseCategory(body = {}, { partial = false } = {}) {
  const has = (field) => body[field] !== undefined || !partial;
  const values = {};
  if (has('name')) values.name = text(body.name, 80, 'Nom de la catégorie', { required: true });
  if (has('kind')) {
    values.kind = body.kind ?? 'both';
    if (!CATEGORY_KINDS.includes(values.kind)) throw new TreasuryError('Type de catégorie invalide');
  }
  if (has('color')) {
    values.color = body.color || null;
    if (values.color !== null && !COLOR_RE.test(values.color)) throw new TreasuryError('Couleur invalide');
  }
  return values;
}

// Saison de l'asso : du 1er septembre au 31 août
function seasonOf(isoDate) {
  const [y, m] = isoDate.split('-').map(Number);
  const start = m >= 9 ? y : y - 1;
  return { start: `${start}-09-01`, end: `${start + 1}-08-31`, label: `${start}-${start + 1}` };
}

module.exports = {
  TreasuryError,
  parseCents,
  centsToNumber,
  centsToSql,
  sqlToCents,
  isValidDate,
  parseOperation,
  parseAccount,
  parseCategory,
  seasonOf,
  CATEGORY_KINDS,
};
