// Rétention des copies chiffrées de la base dans le Drive : 30 jours, plus le 1er du mois gardé un an
const test = require('node:test');
const assert = require('node:assert/strict');
const { keep } = require('../src/scripts/backup-to-drive');

test('rétention des sauvegardes du Drive', () => {
  const now = new Date('2026-12-04T02:30:00Z');
  const k = (date) => keep(`arece_db-${date}-033001.sql.gz.gpg`, now);
  assert.equal(k('20261204'), true); // du jour
  assert.equal(k('20261104'), true); // 30 jours
  assert.equal(k('20261103'), false); // 31 jours
  assert.equal(k('20261101'), true); // mensuelle
  assert.equal(k('20260101'), true); // mensuelle de moins d'un an
  assert.equal(k('20251201'), false); // mensuelle d'un an et 3 jours
  assert.equal(k('20251101'), false); // mensuelle de plus d'un an
  assert.equal(keep('autre fichier.pdf', now), true); // jamais touché
});
