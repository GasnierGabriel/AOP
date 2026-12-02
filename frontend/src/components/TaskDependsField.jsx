import { useId, useMemo, useState } from 'react';
import { TASK_STATUSES } from '../taskConfig';
import { dependentsMap, downstreamOf } from '../taskGraph';

const STATUS_LABEL = Object.fromEntries(TASK_STATUSES.map((s) => [s.key, s.label]));
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const MAX_RESULTS = 8;

/**
 * « Dépend de » : tâches à faire avant celle-ci (recherche par titre), et rappel des tâches qu'elle débloque.
 * Les tâches qui attendent déjà celle-ci ne sont pas proposées : elles créeraient une boucle.
 */
export default function TaskDependsField({ taskId, value, onChange, tasks }) {
  const [query, setQuery] = useState('');
  const listId = useId();
  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const forbidden = useMemo(() => (taskId ? downstreamOf(taskId, tasks) : new Set()), [taskId, tasks]);
  const unlocks = taskId ? (dependentsMap(tasks).get(taskId) || []).map((id) => byId.get(id)).filter(Boolean) : [];

  const results = useMemo(() => {
    const q = norm(query.trim());
    if (!q) return [];
    return tasks
      .filter((t) => t.id !== taskId && !value.includes(t.id) && !forbidden.has(t.id) && norm(t.title).includes(q))
      .sort((a, b) => (a.status === 'done') - (b.status === 'done') || a.title.localeCompare(b.title, 'fr'))
      .slice(0, MAX_RESULTS);
  }, [query, tasks, taskId, value, forbidden]);

  const add = (id) => {
    onChange([...value, id]);
    setQuery('');
  };

  return (
    <div className="field depends-field">
      <span className="field-label">Dépend de</span>
      <p className="field-hint muted small">Tâches à terminer avant celle-ci. Elle apparaîtra « bloquée » tant qu’elles ne sont pas faites.</p>
      {value.length > 0 && (
        <ul className="depends-list">
          {value.map((id) => {
            const t = byId.get(id);
            return (
              <li key={id} className={`depends-chip status-${t?.status || 'todo'}`}>
                <span className="depends-status">{t ? STATUS_LABEL[t.status] : '?'}</span>
                <span className="depends-title">{t ? t.title : `Tâche ${id}`}</span>
                <button type="button" onClick={() => onChange(value.filter((x) => x !== id))} aria-label={`Ne plus dépendre de « ${t?.title || id} »`} title="Retirer">
                  ×
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <input
        type="search"
        className="depends-search"
        placeholder="+ Rechercher une tâche à faire avant…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault(); // ne valide pas le formulaire
            if (results[0]) add(results[0].id);
          }
        }}
        aria-label="Rechercher une tâche dont celle-ci dépend"
        aria-controls={listId}
        aria-autocomplete="list"
      />
      {query.trim() && (
        <ul id={listId} className="depends-results" aria-label="Tâches proposées">
          {results.length === 0 ? (
            <li className="muted small depends-none">Aucune tâche trouvée{forbidden.size ? ' (les tâches qui attendent celle-ci sont exclues)' : ''}</li>
          ) : (
            results.map((t) => (
              <li key={t.id}>
                <button type="button" onClick={() => add(t.id)}>
                  <span className={`depends-status status-${t.status}`}>{STATUS_LABEL[t.status]}</span> {t.title}
                </button>
              </li>
            ))
          )}
        </ul>
      )}
      {unlocks.length > 0 && (
        <p className="depends-unlocks small">
          <span className="muted">Débloque : </span>
          {unlocks.map((t) => t.title).join(' · ')}
        </p>
      )}
    </div>
  );
}
