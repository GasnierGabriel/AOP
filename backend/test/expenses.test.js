// Notes de frais : IBAN, validation des demandes, justificatifs (logique pure)
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeIban, maskIban, formatIban, parseReport, sniffFile, decodeFiles, newTrackingToken, TOKEN_RE } = require('../src/expenses');

const IBAN = 'FR76 3000 6000 0112 3456 7890 189';

test('IBAN : clé de contrôle, format, masque', () => {
  assert.equal(normalizeIban(IBAN), 'FR7630006000011234567890189');
  assert.equal(normalizeIban('fr76-3000-6000-0112-3456-7890-189'), 'FR7630006000011234567890189');
  assert.equal(normalizeIban('FR76 3000 6000 0112 3456 7890 188'), null); // clé fausse
  assert.equal(normalizeIban('DE89 3704 0044 0532 0130 00'), 'DE89370400440532013000');
  assert.equal(normalizeIban('FR76'), null);
  assert.equal(normalizeIban(''), null);
  assert.equal(maskIban('FR7630006000011234567890189'), 'FR76 •••• •••• 0189');
  assert.equal(formatIban('FR7630006000011234567890189'), 'FR76 3000 6000 0112 3456 7890 189');
});

const base = { title: 'Péage Silverstone', expenseDate: '2026-11-20', amount: '42,5', iban: IBAN, ibanHolder: 'Jeanne Martin' };

test('note d’un externe : identité et mail requis, mail normalisé', () => {
  const v = parseReport({ ...base, name: ' Jeanne Martin ', email: 'Jeanne@Exemple.FR' }, { external: true });
  assert.equal(v.submitter_name, 'Jeanne Martin');
  assert.equal(v.submitter_email, 'jeanne@exemple.fr');
  assert.equal(v.amount, '42.50');
  assert.equal(v.iban, 'FR7630006000011234567890189');
  assert.equal(v.pole_id, undefined); // les externes ne choisissent pas de pôle
  assert.throws(() => parseReport({ ...base, email: 'jeanne@exemple.fr' }, { external: true }), /Nom et prénom requis/);
  assert.throws(() => parseReport({ ...base, name: 'J', email: 'pas-un-mail' }, { external: true }), /mail invalide/);
});

test('note d’un membre : montant, date, pôle, IBAN', () => {
  assert.equal(parseReport({ ...base, poleId: '3' }).pole_id, 3);
  assert.throws(() => parseReport({ ...base, amount: 0 }), /Montant/);
  assert.throws(() => parseReport({ ...base, amount: '-5' }), /Montant/);
  assert.throws(() => parseReport({ ...base, expenseDate: '20/11/2026' }), /Date/);
  assert.throws(() => parseReport({ ...base, iban: 'FR76 3000' }), /IBAN invalide/);
  assert.throws(() => parseReport({ ...base, ibanHolder: ' ' }), /Titulaire/);
});

test('justificatifs : type reconnu par le contenu, limites', () => {
  const pdf = Buffer.from('%PDF-1.7\n%âãÏÓ\n1 0 obj');
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20)]);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)]);
  const heic = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypheic'), Buffer.alloc(20)]);
  assert.equal(sniffFile(pdf), 'application/pdf');
  assert.equal(sniffFile(jpeg), 'image/jpeg');
  assert.equal(sniffFile(png), 'image/png');
  assert.equal(sniffFile(heic), 'image/heic');
  assert.equal(sniffFile(Buffer.from('<html><script>alert(1)</script>')), null);
  const files = decodeFiles([{ name: 'ticket.pdf', data: pdf.toString('base64') }, { name: '../../photo.jpg', data: `data:image/jpeg;base64,${jpeg.toString('base64')}` }]);
  assert.deepEqual(files.map((f) => [f.name, f.kind]), [['ticket.pdf', 'application/pdf'], ['.._.._photo.jpg', 'image/jpeg']]);
  assert.throws(() => decodeFiles([]), /au moins un justificatif/);
  assert.deepEqual(decodeFiles([], { required: false }), []);
  assert.throws(() => decodeFiles([{ name: 'page.html', data: Buffer.from('<html>bonjour le monde</html>').toString('base64') }]), /format non pris en charge/);
  assert.throws(() => decodeFiles(Array.from({ length: 7 }, () => ({ name: 'x.pdf', data: pdf.toString('base64') }))), /6 justificatifs/);
});

test('lien de suivi : jeton aléatoire au bon format', () => {
  const a = newTrackingToken();
  assert.match(a, TOKEN_RE);
  assert.notEqual(a, newTrackingToken());
});
