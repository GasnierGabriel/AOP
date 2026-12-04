// Année académique (annuaire, /auth/me) : bascule le 1er septembre à l'heure de Paris, pas en UTC
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.JWT_SECRET ||= 'secret_de_test';
const { getCurrentAcademicYear } = require('../src/auth');

test('année académique à l\'heure de Paris', () => {
  assert.equal(getCurrentAcademicYear(new Date('2026-08-31T22:30:00Z')).label, '2026-2027'); // 22 h 30 UTC le 31/08 = 0 h 30 le 1er/09 à Paris
  assert.equal(getCurrentAcademicYear(new Date('2026-08-31T20:00:00Z')).label, '2025-2026');
  assert.equal(getCurrentAcademicYear(new Date('2027-01-15T12:00:00Z')).label, '2026-2027');
});
