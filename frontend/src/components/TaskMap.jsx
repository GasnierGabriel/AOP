import { useMemo, useState } from 'react';
import { TASK_STATUSES, assigneeName, dueState } from '../taskConfig';
import { blockingTasks, dependentsMap, layoutGraph } from '../taskGraph';
import { formatDate } from '../utils';
import Avatar from './Avatar';

const STATUS_LABEL = Object.fromEntries(TASK_STATUSES.map((s) => [s.key, s.label]));

/**
 * Carte des dépendances : les tâches liées par des dépendances, de gauche (à faire d'abord) à droite.
 * tasks : toutes les tâches ; visibleIds : tâches retenues par les filtres (une chaîne est montrée si l'une de ses
 * tâches l'est ; les autres tâches de la chaîne apparaissent estompées).
 */
export default function TaskMap({ tasks, visibleIds, onOpen }) {
  const [hideDone, setHideDone] = useState(false);
  const [hovered, setHovered] = useState(null);

  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const dependents = useMemo(() => dependentsMap(tasks), [tasks]);

  // Chaînes (composantes connexes) contenant au moins une tâche retenue par les filtres
  const shown = useMemo(() => {
    const linked = tasks.filter((t) => (t.dependsOn || []).length || (dependents.get(t.id) || []).length);
    const component = new Map();
    for (const t of linked) {
      if (component.has(t.id)) continue;
      const stack = [t.id];
      component.set(t.id, t.id);
      while (stack.length) {
        const id = stack.pop();
        for (const next of [...(byId.get(id)?.dependsOn || []), ...(dependents.get(id) || [])]) {
          if (!component.has(next) && byId.has(next)) {
            component.set(next, t.id);
            stack.push(next);
          }
        }
      }
    }
    const keep = new Set(linked.filter((t) => visibleIds.has(t.id)).map((t) => component.get(t.id)));
    return linked.filter((t) => keep.has(component.get(t.id)) && !(hideDone && t.status === 'done'));
  }, [tasks, dependents, byId, visibleIds, hideDone]);

  const graph = useMemo(() => layoutGraph(shown), [shown]);
  const pos = new Map(graph.nodes.map((n) => [n.task.id, n]));
  const W = graph.nodeWidth;
  const H = graph.nodeHeight;
  const neighbours = hovered
    ? new Set([hovered, ...(byId.get(hovered)?.dependsOn || []), ...(dependents.get(hovered) || [])])
    : null;

  if (shown.length === 0) {
    return (
      <div className="task-map-empty card">
        <h2>Aucune dépendance à afficher</h2>
        <p className="muted">
          Ouvre une tâche et renseigne « Dépend de » pour indiquer ce qui doit être fait avant. Les chaînes de tâches
          apparaîtront ici, de gauche (à faire d’abord) à droite.
        </p>
      </div>
    );
  }

  return (
    <div className="task-map-wrap">
      <div className="task-map-toolbar">
        <p className="task-map-legend small">
          <span className="legend-line is-blocking" aria-hidden="true" /> bloque encore la suite
          <span className="legend-line" aria-hidden="true" /> prérequis fait
          <span className="muted"> · de gauche (à faire d’abord) à droite · {shown.length} tâches</span>
        </p>
        <label className="task-map-toggle small">
          <input type="checkbox" checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} /> Masquer les tâches faites
        </label>
      </div>
      <div className="task-map" role="region" aria-label="Carte des dépendances entre tâches" tabIndex={0}>
        <div className="task-map-canvas" style={{ width: graph.width, height: graph.height }}>
          <svg className="task-map-edges" width={graph.width} height={graph.height} aria-hidden="true">
            <defs>
              <marker id="task-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" className="task-map-arrow" />
              </marker>
              <marker id="task-arrow-blocking" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" className="task-map-arrow is-blocking" />
              </marker>
            </defs>
            {graph.edges.map((e) => {
              const a = pos.get(e.from);
              const b = pos.get(e.to);
              const x1 = a.x + W;
              const y1 = a.y + H / 2;
              const x2 = b.x - 2;
              const y2 = b.y + H / 2;
              const dx = Math.max(30, (x2 - x1) / 2);
              const lit = neighbours && neighbours.has(e.from) && neighbours.has(e.to) && (e.from === hovered || e.to === hovered);
              return (
                <path
                  key={`${e.from}-${e.to}`}
                  d={`M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`}
                  className={`task-map-edge${e.blocking ? ' is-blocking' : ''}${lit ? ' is-lit' : ''}${neighbours && !lit ? ' is-dim' : ''}`}
                  markerEnd={e.blocking ? 'url(#task-arrow-blocking)' : 'url(#task-arrow)'}
                />
              );
            })}
          </svg>
          {graph.nodes.map(({ task: t, x, y }) => {
            const blockers = blockingTasks(t, byId);
            const due = dueState(t);
            const after = (dependents.get(t.id) || []).map((id) => byId.get(id)?.title).filter(Boolean);
            const before = (t.dependsOn || []).map((id) => byId.get(id)?.title).filter(Boolean);
            return (
              <button
                key={t.id}
                type="button"
                className={`task-map-node status-${t.status}${blockers.length ? ' is-blocked' : ''}${visibleIds.has(t.id) ? '' : ' is-filtered'}${
                  neighbours && !neighbours.has(t.id) ? ' is-dim' : ''
                }`}
                style={{ left: x, top: y, width: W, height: H }}
                onClick={() => onOpen(t)}
                onMouseEnter={() => setHovered(t.id)}
                onMouseLeave={() => setHovered(null)}
                onFocus={() => setHovered(t.id)}
                onBlur={() => setHovered(null)}
              >
                <span className="task-map-node-head">
                  <span className="task-map-status">{STATUS_LABEL[t.status]}</span>
                  {blockers.length > 0 && <span className="task-map-blocked">⛓ bloquée</span>}
                  {t.dueDate && (
                    <span className={`task-map-due ${due ? `task-due-${due}` : ''}`}>{formatDate(t.dueDate)}</span>
                  )}
                </span>
                <span className="task-map-title">{t.title}</span>
                <span className="task-map-people" aria-hidden="true">
                  {t.assignees.slice(0, 4).map((a) => (
                    <Avatar
                      key={a.userId ? `u${a.userId}` : `n${a.name}`}
                      url={a.avatarUrl}
                      name={assigneeName(a)}
                      className={`task-avatar ${a.userId ? '' : 'is-external'}`}
                    />
                  ))}
                </span>
                <span className="sr-only">
                  {before.length ? ` Dépend de : ${before.join(', ')}.` : ''}
                  {after.length ? ` Débloque : ${after.join(', ')}.` : ''}
                  {blockers.length ? ` Bloquée par : ${blockers.map((b) => b.title).join(', ')}.` : ''}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
