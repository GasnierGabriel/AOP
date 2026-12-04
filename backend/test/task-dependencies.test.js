// Dépendances entre tâches : validation, détection des boucles (logique pure)
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseDependsOn, findCycle, MAX_DEPENDENCIES, DependencyError } = require('../src/taskDependencies');

test('liste de dépendances : entiers positifs, doublons retirés, limite', () => {
  assert.deepEqual(parseDependsOn([3, '5', 3]), { ids: [3, 5] });
  assert.deepEqual(parseDependsOn(null), { ids: [] });
  assert.ok(parseDependsOn('3').error);
  assert.ok(parseDependsOn([0]).error);
  assert.ok(parseDependsOn([1.5]).error);
  assert.ok(parseDependsOn(Array.from({ length: MAX_DEPENDENCIES + 1 }, (_, i) => i + 1)).error);
});

test('boucles : directe, indirecte, et liens qui n’en créent pas', () => {
  // 2 dépend de 1, 3 dépend de 2
  const edges = [
    { taskId: 2, dependsOnId: 1 },
    { taskId: 3, dependsOnId: 2 },
  ];
  assert.deepEqual(findCycle(edges, 1, [2]), [1, 2, 1]); // 1 → 2 → 1
  assert.deepEqual(findCycle(edges, 1, [3]), [1, 3, 2, 1]); // 1 → 3 → 2 → 1
  assert.equal(findCycle(edges, 3, [1]), null); // raccourci, pas une boucle
  assert.equal(findCycle(edges, 4, [3, 1]), null); // nouvelle tâche en bout de chaîne
  // Remplacer les dépendances de 2 retire l'ancien lien 2 → 1 avant de vérifier
  assert.equal(findCycle(edges, 2, []), null);
  assert.deepEqual(findCycle([...edges, { taskId: 1, dependsOnId: 4 }], 4, [3]), [4, 3, 2, 1, 4]);
});

test('erreur de dépendance : 400 avec son message (gestionnaire d’erreurs global)', () => {
  const err = new DependencyError('Une des tâches choisies n’existe plus');
  assert.equal(err.status, 400);
  assert.equal(err.message, 'Une des tâches choisies n’existe plus');
});
