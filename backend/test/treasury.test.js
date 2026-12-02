// Trésorerie : montants en centimes, validation des opérations, comptes et catégories (logique pure)
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseCents, centsToSql, sqlToCents, isValidDate, parseOperation, parseAccount, parseCategory, seasonOf, TreasuryError } = require('../src/treasury');

test('montants : formats français, signe, arrondis refusés, garde-fou', () => {
  assert.equal(parseCents('1 234,56'), 123456);
  assert.equal(parseCents('1 234,5 €'), 123450);
  assert.equal(parseCents('-12.5'), -1250);
  assert.equal(parseCents('+40'), 4000);
  assert.equal(parseCents(42), 4200);
  assert.equal(parseCents(1.15), 115); // 1.15 * 100 = 114.999… en flottant
  assert.equal(parseCents(-0.1), -10);
  assert.equal(parseCents(12.345), null); // pas de fraction de centime
  assert.equal(parseCents('12,345'), null);
  assert.equal(parseCents('abc'), null);
  assert.equal(parseCents('1e3'), null);
  assert.equal(parseCents(''), null);
  assert.equal(parseCents(null), null);
  assert.equal(parseCents(Infinity), null);
  assert.equal(parseCents('200000000'), null); // plus de 100 M€
  assert.equal(centsToSql(-1250), '-12.50');
  assert.equal(sqlToCents('1234.56'), 123456);
  assert.equal(sqlToCents(null), 0);
});

test('dates : format et existence', () => {
  assert.equal(isValidDate('2026-02-28'), true);
  assert.equal(isValidDate('2026-02-30'), false);
  assert.equal(isValidDate('28/02/2026'), false);
  assert.equal(isValidDate(undefined), false);
});

test('opération : création complète, montant signé non nul, champs facultatifs', () => {
  const op = parseOperation({ accountId: '3', date: '2026-12-01', label: '  Virement   Safran ', amount: '1500', categoryId: 2, sponsorId: '', reconciled: 1 });
  assert.deepEqual(op, {
    account_id: 3,
    op_date: '2026-12-01',
    label: 'Virement Safran',
    amount: '1500.00',
    category_id: 2,
    pole_id: null,
    sponsor_id: null,
    reconciled: true,
    notes: null,
  });
  assert.throws(() => parseOperation({ accountId: 1, date: '2026-12-01', label: 'x', amount: 0 }), /nul/);
  assert.throws(() => parseOperation({ accountId: 1, date: '2026-12-01', label: ' ', amount: 5 }), /Libellé requis/);
  assert.throws(() => parseOperation({ date: '2026-12-01', label: 'x', amount: 5 }), /compte/);
  assert.throws(() => parseOperation({ accountId: 1, date: '2026-13-01', label: 'x', amount: 5 }), TreasuryError);
  assert.throws(() => parseOperation({ accountId: 1, date: '2026-12-01', label: 'x', amount: 5, poleId: 'abc' }), /Pôle invalide/);
});

test('opération : modification partielle (seuls les champs fournis)', () => {
  assert.deepEqual(parseOperation({ reconciled: true }, { partial: true }), { reconciled: true });
  assert.deepEqual(parseOperation({ amount: '-35,90', categoryId: null }, { partial: true }), { amount: '-35.90', category_id: null });
  assert.deepEqual(parseOperation({}, { partial: true }), {});
});

test('compte et catégorie', () => {
  assert.deepEqual(parseAccount({ name: 'Compte courant', bank: 'Crédit Mutuel', openingBalance: '8 250,40', openingDate: '2026-09-01' }), {
    name: 'Compte courant',
    bank: 'Crédit Mutuel',
    opening_balance: '8250.40',
    opening_date: '2026-09-01',
  });
  assert.equal(parseAccount({ name: 'Livret', openingDate: '2026-09-01' }).opening_balance, '0.00');
  assert.throws(() => parseAccount({ name: 'Livret', openingBalance: 'x', openingDate: '2026-09-01' }), /Solde de départ/);
  assert.deepEqual(parseAccount({ archived: true }, { partial: true }), { archived: true });
  assert.deepEqual(parseCategory({ name: 'Pièces', kind: 'out', color: '#e8590c' }), { name: 'Pièces', kind: 'out', color: '#e8590c' });
  assert.throws(() => parseCategory({ name: 'X', kind: 'autre' }), /Type/);
});

test('saison de l’asso : du 1er septembre au 31 août', () => {
  assert.deepEqual(seasonOf('2026-12-02'), { start: '2026-09-01', end: '2027-08-31', label: '2026-2027' });
  assert.deepEqual(seasonOf('2027-08-31'), { start: '2026-09-01', end: '2027-08-31', label: '2026-2027' });
  assert.equal(seasonOf('2026-09-01').label, '2026-2027');
});
