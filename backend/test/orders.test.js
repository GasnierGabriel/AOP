// Commandes : validation des demandes et du suivi, liens de suivi des colis, mails (logique pure)
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseOrder, trackingUrl, OrderError } = require('../src/orders');
const { buildNewOrderMail, buildStatusMail } = require('../src/notifications/orders');

test('demande : champs requis, valeurs par défaut, montants et liens', () => {
  assert.deepEqual(parseOrder({ title: '  Roulements 6205 ', estimatedAmount: '49,9', poleId: '2' }), {
    title: 'Roulements 6205',
    supplier: null,
    url: null,
    quantity: 1,
    estimated_amount: '49.90',
    pole_id: 2,
    needed_by: null,
    details: null,
  });
  assert.throws(() => parseOrder({ title: ' ' }), /Article requis/);
  assert.throws(() => parseOrder({ title: 'x', url: 'pas un lien' }), /Lien invalide/);
  assert.throws(() => parseOrder({ title: 'x', quantity: 0 }), /Quantité/);
  assert.throws(() => parseOrder({ title: 'x', estimatedAmount: '-5' }), /Montant estimé/);
  assert.throws(() => parseOrder({ title: 'x', neededBy: '2026-02-30' }), OrderError);
  // À la création, le statut et le suivi sont ignorés (la demande part « Demandée »)
  assert.equal(parseOrder({ title: 'x', status: 'delivered' }).status, undefined);
});

test('suivi : statut, transporteur, n° de suivi, seulement les champs fournis', () => {
  assert.deepEqual(parseOrder({ status: 'ordered', carrier: 'dhl', trackingNumber: ' 123 456 ', finalAmount: 52 }, { partial: true }), {
    status: 'ordered',
    carrier: 'dhl',
    tracking_number: '123 456',
    final_amount: '52.00',
  });
  assert.deepEqual(parseOrder({ carrier: '', trackingNumber: null }, { partial: true }), { carrier: null, tracking_number: null });
  assert.throws(() => parseOrder({ status: 'perdue' }, { partial: true }), /Statut/);
  assert.throws(() => parseOrder({ carrier: 'pigeon' }, { partial: true }), /Transporteur/);
});

test('liens de suivi des colis', () => {
  assert.equal(trackingUrl('laposte', '6A 123 456'), 'https://www.laposte.fr/outils/suivre-vos-envois?code=6A123456');
  assert.equal(trackingUrl('ups', '1Z999'), 'https://www.ups.com/track?loc=fr_FR&tracknum=1Z999');
  assert.equal(trackingUrl('other', 'ABC'), null);
  assert.equal(trackingUrl('', ''), null);
  assert.equal(trackingUrl('other', 'https://suivi.exemple.fr/colis/42'), 'https://suivi.exemple.fr/colis/42');
  assert.equal(trackingUrl('dhl', 'a&b'), 'https://www.dhl.com/fr-fr/home/tracking.html?tracking-id=a%26b');
});

test('mails : nouvelle demande au bureau, avancement au demandeur', () => {
  const order = { id: 7, title: 'Roulements', supplier: 'SKF', quantity: 20, estimated_amount: '49.90', pole: 'Technique', needed_by_iso: null, details: '', url: null,
    status: 'ordered', requester_name: 'Lulwa Foudah', carrier: 'dhl', tracking_number: '123', expected_iso: '2026-12-10' };
  const created = buildNewOrderMail({ recipient: { full_name: 'Gabriel G' }, actor: { full_name: 'Lulwa Foudah' }, order });
  assert.match(created.subject, /Demande de commande : Roulements/);
  assert.match(created.text, /SKF · × 20 · ≈ 49,90\s€/);
  assert.match(created.text, /commandes\?commande=7/);
  const status = buildStatusMail({ actor: { full_name: 'Gabriel G' }, order, note: 'Livraison au local' });
  assert.match(status.subject, /Roulements : commandée/);
  assert.match(status.text, /Bonjour Lulwa/);
  assert.match(status.text, /Message : Livraison au local/);
  assert.match(status.text, /DHL\) : 123 · https:\/\/www\.dhl\.com/);
});
