// Notes de frais : contenu des mails (accusé de réception, statut, bureau)
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildReceiptMail, buildStatusMail, buildBureauMail } = require('../src/notifications/expenses');

const report = {
  id: 4, reference: 'NDF-2026-0004', title: 'Péage Silverstone', amount: '42.50', expense_date: '2026-11-20',
  submitter_name: 'Jeanne Martin', iban: 'FR7630006000011234567890189', iban_holder: 'Jeanne Martin', is_external: true, status: 'needs_info',
};

test('accusé de réception : référence, montant, IBAN masqué, lien de suivi', () => {
  const m = buildReceiptMail({ report, token: 'x'.repeat(32) });
  assert.match(m.subject, /NDF-2026-0004 reçue/);
  assert.match(m.text, /Bonjour Jeanne/);
  assert.match(m.text, /42,50/);
  assert.match(m.text, /FR76 •••• •••• 0189/);
  assert.doesNotMatch(m.text, /30006000011234567890/); // jamais l'IBAN complet par mail
  assert.match(m.text, /note-de-frais\/suivi\/x{32}/);
});

test('changement de statut : étape, message du bureau, bouton pour compléter', () => {
  const m = buildStatusMail({ report, token: 'y'.repeat(32), note: 'Il manque le ticket du péage retour' });
  assert.match(m.subject, /à compléter/);
  assert.match(m.text, /Message du bureau : Il manque le ticket/);
  assert.match(m.text, /Compléter ma note de frais/);
});

test('bureau : nouvelle note d’un externe', () => {
  const m = buildBureauMail({ recipient: { full_name: 'Gabriel G' }, report, completed: false });
  assert.match(m.subject, /NDF-2026-0004 à traiter/);
  assert.match(m.text, /Jeanne Martin \(externe\) a déposé/);
  assert.match(m.text, /notes-de-frais\?note=4/);
});
