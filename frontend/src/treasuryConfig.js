// Trésorerie : formats et calculs pour la page (soldes, courbe, répartition par catégorie). Montants en euros,
// calculs en centimes pour éviter les erreurs d'arrondi.

const euro = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const euroRound = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
export const formatMoney = (amount) => euro.format(amount || 0);
export const formatMoneyShort = (amount) => euroRound.format(amount || 0);
// Montant signé : « +1 500,00 € » / « −35,90 € » (vrai signe moins)
export const formatSigned = (amount) => `${amount > 0 ? '+' : amount < 0 ? '−' : ''}${euro.format(Math.abs(amount))}`;

export const toCents = (amount) => Math.round(amount * 100);

// Couleurs des entrées / sorties (validées pour la lisibilité et le daltonisme sur fond clair)
export const IN_COLOR = '#0b9a6d';
export const OUT_COLOR = '#d9480f';
export const BALANCE_COLOR = '#1971c2';

export const CATEGORY_KIND_LABEL = { in: 'Entrées', out: 'Sorties', both: 'Entrées et sorties' };

/** Saison de l'asso (1er septembre → 31 août) contenant une date AAAA-MM-JJ. */
export function seasonOf(isoDate) {
  const [y, m] = isoDate.split('-').map(Number);
  const start = m >= 9 ? y : y - 1;
  return { start: `${start}-09-01`, end: `${start + 1}-08-31`, label: `${start}-${start + 1}`, key: String(start) };
}

/** Saisons présentes dans les opérations (plus récente d'abord), plus la saison en cours. */
export function seasonsOf(operations, today) {
  const keys = new Map([[seasonOf(today).key, seasonOf(today)]]);
  for (const o of operations) {
    const s = seasonOf(o.date);
    keys.set(s.key, s);
  }
  return [...keys.values()].sort((a, b) => b.start.localeCompare(a.start));
}

/** Solde de chaque compte juste après chaque opération : Map(id d'opération → solde du compte). */
export function runningBalances(accounts, operations) {
  const result = new Map();
  const byAccount = new Map(accounts.map((a) => [a.id, toCents(a.openingBalance)]));
  const sorted = [...operations].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
  for (const o of sorted) {
    const next = (byAccount.get(o.accountId) ?? 0) + toCents(o.amount);
    byAccount.set(o.accountId, next);
    result.set(o.id, next / 100);
  }
  return result;
}

/**
 * Courbe du solde (des comptes donnés) jour par jour entre from et to : [{ date, balance }].
 * Un point par jour où le solde change, plus les deux extrémités. Avant la date de départ d'un compte, il ne compte pas.
 */
export function balanceSeries(accounts, operations, from, to) {
  if (accounts.length === 0) return [];
  const ids = new Set(accounts.map((a) => a.id));
  const ops = operations.filter((o) => ids.has(o.accountId)).sort((a, b) => a.date.localeCompare(b.date));
  const start = from;
  // Variation par jour : opérations + soldes de départ (comptés à leur date de départ)
  const deltas = new Map();
  const add = (date, cents) => deltas.set(date, (deltas.get(date) || 0) + cents);
  for (const a of accounts) add(a.openingDate, toCents(a.openingBalance));
  for (const o of ops) add(o.date, toCents(o.amount));
  const dates = [...deltas.keys()].sort();
  let balance = 0;
  for (const d of dates) if (d < start) balance += deltas.get(d);
  const points = [{ date: start, balance: balance / 100 }];
  for (const d of dates) {
    if (d < start || d > to) continue;
    balance += deltas.get(d);
    if (d === start) points[0].balance = balance / 100;
    else points.push({ date: d, balance: balance / 100 });
  }
  if (points[points.length - 1].date < to) points.push({ date: to, balance: points[points.length - 1].balance });
  return points;
}

/** Entrées et sorties par catégorie (hors virements entre comptes) : { in: [...], out: [...], totalIn, totalOut }. */
export function byCategory(operations, categories) {
  const names = new Map(categories.map((c) => [c.id, c]));
  const groups = { in: new Map(), out: new Map() };
  let totalIn = 0;
  let totalOut = 0;
  for (const o of operations) {
    if (o.transferGroup) continue;
    const side = o.amount > 0 ? 'in' : 'out';
    const cents = Math.abs(toCents(o.amount));
    if (side === 'in') totalIn += cents;
    else totalOut += cents;
    const key = o.categoryId ?? 'none';
    const row = groups[side].get(key) || { key, category: names.get(o.categoryId) || null, cents: 0, count: 0 };
    row.cents += cents;
    row.count += 1;
    groups[side].set(key, row);
  }
  const list = (m) => [...m.values()].sort((a, b) => b.cents - a.cents).map((r) => ({ ...r, amount: r.cents / 100 }));
  return { in: list(groups.in), out: list(groups.out), totalIn: totalIn / 100, totalOut: totalOut / 100 };
}

/** Montant saisi (« 1 234,56 ») → nombre, ou null. */
export function parseAmountInput(value) {
  const s = String(value ?? '').replace(/[\s  €]/g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const n = Number(s);
  return n > 0 ? n : null;
}
