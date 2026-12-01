// Historique du sponsoring : validation des fiches importées et chiffres par saison (logique pure)
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseEntry, seasonStats } = require('../src/sponsorHistory');

const seasons = new Set(['S24']);

test('fiche importée : nettoyée, champs inconnus ignorés, liens limités au Drive', () => {
  const e = parseEntry(
    {
      season: 'S24',
      name: '  MTB ',
      status: 'signed',
      tier: 'Platine',
      contributionType: 'money',
      amount: '25000',
      contacts: [{ name: 'Elodie Blais', email: 'e.blais@mtb.fr' }, { role: 'seulement un rôle' }],
      counterparts: ['Logo sur la voiture', ''],
      firstContact: '28/03/2024',
      confidence: 'document',
      sources: [{ title: 'Reçu fiscal', url: 'https://drive.google.com/file/d/abc/view' }, { title: 'Ailleurs', url: 'https://exemple.fr/x' }],
      inconnu: 'ignoré',
    },
    seasons
  );
  assert.equal(e.name, 'MTB');
  assert.equal(e.amount, 25000);
  assert.deepEqual(e.contacts, [{ name: 'Elodie Blais', role: null, email: 'e.blais@mtb.fr', phone: null }]);
  assert.deepEqual(e.counterparts, ['Logo sur la voiture']);
  assert.equal(e.firstContact, null); // date non ISO : ignorée
  assert.deepEqual(e.sources, [{ title: 'Reçu fiscal', url: 'https://drive.google.com/file/d/abc/view' }]);
  assert.equal('inconnu' in e, false);
});

test('fiche inexploitable : erreur lisible', () => {
  assert.throws(() => parseEntry({ season: 'S24', name: '', status: 'signed' }, seasons), /sans nom/);
  assert.throws(() => parseEntry({ season: 'S99', name: 'X', status: 'signed' }, seasons), /saison inconnue/);
  assert.throws(() => parseEntry({ season: 'S24', name: 'X', status: 'gagné' }, seasons), /statut inconnu/);
  assert.throws(() => parseEntry({ season: 'S24', name: 'X', status: 'signed', amount: -5 }, seasons), /montant invalide/);
});

test('chiffres d’une saison : montant des seuls signés, répartition par statut et par rang', () => {
  const stats = seasonStats([
    { status: 'signed', tier: 'Platine', amount: 25000 },
    { status: 'signed', tier: 'Or', amount: 5000 },
    { status: 'signed', tier: 'Bronze', amount: null },
    { status: 'negotiation', tier: null, amount: 9999 },
    { status: 'declined', tier: null, amount: null },
  ]);
  assert.equal(stats.count, 5);
  assert.equal(stats.signed, 3);
  assert.equal(stats.amountSigned, 30000);
  assert.equal(stats.signedWithAmount, 2);
  assert.deepEqual(stats.byTier, { Platine: 1, Or: 1, Bronze: 1 });
  assert.equal(stats.byStatus.negotiation, 1);
  assert.equal(stats.byStatus.to_contact, 0);
});
