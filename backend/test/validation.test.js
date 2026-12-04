const test = require('node:test');
const assert = require('node:assert');
const { parseId, isValidDate, optionalText } = require('../src/validation');

test('parseId : entier positif tenant dans un INTEGER', () => {
  assert.strictEqual(parseId('42'), 42);
  for (const bad of ['0', '-1', '1.5', 'abc', '', String(2 ** 31)]) assert.strictEqual(parseId(bad), null, bad);
});

test('isValidDate : AAAA-MM-JJ existante', () => {
  assert.ok(isValidDate('2024-02-29'));
  for (const bad of ['2023-02-29', '2024-02-31', '2024-13-01', '01/02/2024', '', null]) assert.ok(!isValidDate(bad), String(bad));
});

test('optionalText : null si vide, undefined si invalide ou trop long', () => {
  assert.strictEqual(optionalText('  a  ', 5), 'a');
  assert.strictEqual(optionalText('   ', 5), null);
  assert.strictEqual(optionalText(null, 5), null);
  assert.strictEqual(optionalText(undefined, 5), undefined);
  assert.strictEqual(optionalText(3, 5), undefined);
  assert.strictEqual(optionalText('abcdef', 5), undefined);
});
