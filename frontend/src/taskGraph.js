// Graphe des dépendances entre tâches (task.dependsOn = tâches à faire avant). Calculs pour le Kanban, la fenêtre
// d'une tâche et la vue « Carte ». Le serveur refuse les boucles : le graphe est toujours sans cycle.

/** Tâches qui dépendent de chaque tâche : Map(id → [ids]). */
export function dependentsMap(tasks) {
  const map = new Map(tasks.map((t) => [t.id, []]));
  for (const t of tasks) for (const id of t.dependsOn || []) map.get(id)?.push(t.id);
  return map;
}

/** Tâches pas encore faites dont celle-ci dépend (vide si elle-même est faite). */
export function blockingTasks(task, byId) {
  if (task.status === 'done') return [];
  return (task.dependsOn || []).map((id) => byId.get(id)).filter((d) => d && d.status !== 'done');
}

/** Ids qui dépendent (directement ou non) de taskId : les choisir comme prérequis créerait une boucle. */
export function downstreamOf(taskId, tasks) {
  const dependents = dependentsMap(tasks);
  const seen = new Set();
  const stack = [taskId];
  while (stack.length) {
    for (const next of dependents.get(stack.pop()) || []) {
      if (!seen.has(next)) {
        seen.add(next);
        stack.push(next);
      }
    }
  }
  return seen;
}

/**
 * Disposition en colonnes de gauche à droite : une tâche est placée à droite de toutes celles dont elle dépend.
 * tasks : tâches à dessiner (avec leurs dépendances entre elles). Renvoie { nodes, edges, width, height }.
 */
export function layoutGraph(tasks, { nodeWidth = 230, nodeHeight = 92, gapX = 70, gapY = 18 } = {}) {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const level = new Map();
  const levelOf = (t, guard = 0) => {
    if (level.has(t.id)) return level.get(t.id);
    const deps = (t.dependsOn || []).map((id) => byId.get(id)).filter(Boolean);
    const value = deps.length && guard < tasks.length ? 1 + Math.max(...deps.map((d) => levelOf(d, guard + 1))) : 0;
    level.set(t.id, value);
    return value;
  };
  tasks.forEach((t) => levelOf(t));

  // Chaînes (composantes connexes) : chacune garde ses lignes, sans se mêler aux autres
  const neighbours = new Map(tasks.map((t) => [t.id, []]));
  for (const t of tasks) {
    for (const id of t.dependsOn || []) {
      if (!byId.has(id)) continue;
      neighbours.get(t.id).push(id);
      neighbours.get(id).push(t.id);
    }
  }
  const chain = new Map();
  for (const t of tasks) {
    if (chain.has(t.id)) continue;
    const index = chain.size ? Math.max(...chain.values()) + 1 : 0;
    const stack = [t.id];
    chain.set(t.id, index);
    while (stack.length) {
      for (const next of neighbours.get(stack.pop())) {
        if (!chain.has(next)) {
          chain.set(next, index);
          stack.push(next);
        }
      }
    }
  }

  const columns = [];
  for (const t of tasks) {
    const l = level.get(t.id);
    if (!columns[l]) columns[l] = [];
    columns[l].push(t);
  }
  // Ordre de départ : statut (en cours, à faire, fait) puis échéance ; ensuite rapprocher chaque tâche de ses prérequis
  const statusRank = { doing: 0, todo: 1, done: 2 };
  for (const col of columns) {
    col.sort((a, b) => chain.get(a.id) - chain.get(b.id) || statusRank[a.status] - statusRank[b.status] || String(a.dueDate || '9').localeCompare(String(b.dueDate || '9')) || a.id - b.id);
  }
  const row = new Map();
  const chainCount = new Set(chain.values()).size;
  const place = () => {
    // Hauteur de chaque chaîne = sa plus grande colonne ; les chaînes sont empilées les unes sous les autres
    const height = Array(chainCount).fill(0);
    for (const col of columns) {
      const count = Array(chainCount).fill(0);
      for (const t of col) count[chain.get(t.id)] += 1;
      count.forEach((n, c) => { height[c] = Math.max(height[c], n); });
    }
    const start = [];
    height.reduce((sum, h, c) => { start[c] = sum; return sum + h; }, 0);
    for (const col of columns) {
      const used = Array(chainCount).fill(0);
      for (const t of col) {
        const c = chain.get(t.id);
        row.set(t.id, start[c] + used[c]);
        used[c] += 1;
      }
    }
  };
  place();
  for (let pass = 0; pass < 3; pass += 1) {
    for (const col of columns.slice(1)) {
      const center = (t) => {
        const parents = (t.dependsOn || []).filter((id) => row.has(id) && byId.has(id));
        return parents.length ? parents.reduce((s, id) => s + row.get(id), 0) / parents.length : row.get(t.id);
      };
      col.sort((a, b) => chain.get(a.id) - chain.get(b.id) || center(a) - center(b));
    }
    place();
  }

  const nodes = tasks.map((t) => ({
    task: t,
    level: level.get(t.id),
    x: level.get(t.id) * (nodeWidth + gapX),
    y: row.get(t.id) * (nodeHeight + gapY),
  }));
  const pos = new Map(nodes.map((n) => [n.task.id, n]));
  const edges = [];
  for (const t of tasks) {
    for (const id of t.dependsOn || []) {
      const from = pos.get(id);
      if (!from) continue;
      // Lien « bloquant » : le prérequis n'est pas fait alors que la tâche suivante ne l'est pas non plus
      edges.push({ from: id, to: t.id, blocking: from.task.status !== 'done' && t.status !== 'done' });
    }
  }
  const width = Math.max(0, ...nodes.map((n) => n.x)) + nodeWidth;
  const height = Math.max(0, ...nodes.map((n) => n.y)) + nodeHeight;
  return { nodes, edges, width, height, nodeWidth, nodeHeight };
}
