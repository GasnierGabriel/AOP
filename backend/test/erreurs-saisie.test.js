const test = require('node:test');
const assert = require('node:assert');
const { TreasuryError } = require('../src/treasury');
const { OrderError } = require('../src/orders');
const { ExpenseError } = require('../src/expenses');
const { RecipientsError } = require('../src/notificationRecipients');

// Le gestionnaire d'erreurs global renvoie { error: message } avec err.status : ces erreurs de saisie doivent donner un 400
test('erreurs de saisie : statut HTTP 400', () => {
  for (const Err of [TreasuryError, OrderError, ExpenseError, RecipientsError]) {
    const err = new Err('Montant invalide');
    assert.strictEqual(err.status, 400, Err.name);
    assert.strictEqual(err.message, 'Montant invalide');
    assert.ok(err instanceof Error);
  }
});
