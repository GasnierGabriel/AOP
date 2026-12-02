// Dépendances entre tâches : validation, détection des boucles, tâche bloquée (logique pure)
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseDependsOn, findCycle, isBlocked, MAX_DEPENDENCIES } = require('../src/taskDependencies');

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

test('tâche bloquée : seulement si une dépendance n’est pas faite et qu’elle-même n’est pas faite', () => {
  const status = new Map([
    [1, 'done'],
    [2, 'doing'],
  ]);
  assert.equal(isBlocked({ status: 'todo', dependsOn: [1] }, status), false);
  assert.equal(isBlocked({ status: 'todo', dependsOn: [1, 2] }, status), true);
  assert.equal(isBlocked({ status: 'done', dependsOn: [2] }, status), false);
  assert.equal(isBlocked({ status: 'todo', dependsOn: [] }, status), false);
});
