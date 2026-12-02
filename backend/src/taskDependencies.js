// Dépendances entre tâches (« B dépend de A » : A doit être faite avant B). Logique pure, testée :
// validation de la liste envoyée et détection des boucles (A → B → A), interdites.
const MAX_DEPENDENCIES = 20;

class DependencyError extends Error {}

/** Liste d'identifiants de tâches dont dépend une tâche : entiers positifs, sans doublon, 20 au plus. */
function parseDependsOn(value) {
  if (value === null) return { ids: [] };
  if (!Array.isArray(value)) return { error: 'Dépendances invalides' };
  const ids = [];
  for (const raw of value) {
    const id = Number(raw);
    if (!Number.isInteger(id) || id <= 0 || id >= 2 ** 31) return { error: 'Dépendances invalides' };
    if (!ids.includes(id)) ids.push(id);
  }
  if (ids.length > MAX_DEPENDENCIES) return { error: `${MAX_DEPENDENCIES} dépendances au plus par tâche` };
  return { ids };
}

/**
 * Boucle créée si la tâche taskId dépendait désormais de dependsOn ? edges : [{ taskId, dependsOnId }] actuels.
 * Renvoie le chemin [taskId, …, taskId] de la boucle, ou null.
 */
function findCycle(edges, taskId, dependsOn) {
  const deps = new Map();
  for (const e of edges) {
    if (e.taskId === taskId) continue; // remplacées par la nouvelle liste
    if (!deps.has(e.taskId)) deps.set(e.taskId, []);
    deps.get(e.taskId).push(e.dependsOnId);
  }
  deps.set(taskId, [...dependsOn]);
  // Parcours en profondeur depuis taskId : revenir sur taskId = boucle
  const seen = new Set();
  const walk = (id, path) => {
    for (const next of deps.get(id) || []) {
      if (next === taskId) return [...path, next];
      if (seen.has(next)) continue;
      seen.add(next);
      const found = walk(next, [...path, next]);
      if (found) return found;
    }
    return null;
  };
  return walk(taskId, [taskId]);
}

/** Tâche bloquée : pas encore faite, et au moins une tâche dont elle dépend n'est pas faite. */
function isBlocked(task, statusById) {
  return task.status !== 'done' && (task.dependsOn || []).some((id) => statusById.get(id) && statusById.get(id) !== 'done');
}

module.exports = { MAX_DEPENDENCIES, DependencyError, parseDependsOn, findCycle, isBlocked };
