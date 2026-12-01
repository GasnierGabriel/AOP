import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import api, { API_BASE, errorMessage } from '../api';
import TagPill from '../components/TagPill';
import { STATUS_LABEL as SPONSOR_STATUS_LABEL, formatEuro } from '../sponsoringConfig';
import { PRIORITY_LABEL } from '../taskConfig';
import { timeAgo } from '../utils';

// Tableau de bord de l'asso : page d'arrivée après connexion. Chaque bloc n'est renvoyé par l'API (GET /api/accueil)
// que si le membre y a droit ailleurs dans Périclès (tâches, wiki, galerie, sponsoring, bureau).

const nf = new Intl.NumberFormat('fr-FR');
const n = (value) => nf.format(value || 0);
const plural = (count, one, many = `${one}s`) => `${n(count)} ${count > 1 ? many : one}`;

// 'AAAA-MM-JJ' → Date locale (pas de décalage UTC)
const toDate = (iso) => {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d);
};
const dayDiff = (iso, today) => Math.round((toDate(iso) - toDate(today)) / 86400000);

function longDate(iso) {
  const text = toDate(iso).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// Échéance lisible : « aujourd'hui », « demain », « dans 5 j », « en retard de 3 j »
function dueLabel(iso, today) {
  const diff = dayDiff(iso, today);
  if (diff === 0) return "aujourd'hui";
  if (diff === 1) return 'demain';
  if (diff > 1) return `dans ${diff} j`;
  return diff === -1 ? 'en retard depuis hier' : `en retard de ${-diff} j`;
}

const monthName = (iso) => toDate(iso).toLocaleDateString('fr-FR', { month: 'long' });

// Petit pavé de date (jour + mois) pour la liste chronologique
function DateChip({ iso, state }) {
  const d = toDate(iso);
  return (
    <time dateTime={iso} className={`accueil-datechip${state ? ` is-${state}` : ''}`}>
      <span className="accueil-datechip-day">{d.getDate()}</span>
      <span className="accueil-datechip-month">{d.toLocaleDateString('fr-FR', { month: 'short' }).replace('.', '')}</span>
    </time>
  );
}

function BlockUnavailable() {
  return <p className="muted small">Ce bloc est indisponible pour le moment : recharge la page dans un instant.</p>;
}

/* ---------- Blocs ---------- */

function Banner({ data }) {
  const mine = data.myTasks?.counts;
  const late = mine ? mine.overdue + mine.today : 0;
  let summary = "Voici ce qui se passe dans l'asso.";
  if (mine) {
    if (late > 0) summary = `${n(late)} ${late > 1 ? 'de tes tâches sont' : 'de tes tâches est'} en retard ou à rendre aujourd'hui.`;
    else if (mine.open > 0) summary = `Tu as ${plural(mine.open, 'tâche ouverte', 'tâches ouvertes')}, rien en retard.`;
    else summary = "Aucune tâche ne t'attend : un bon moment pour donner un coup de main à un autre pôle.";
  }

  return (
    <header className="wiki-banner accueil-banner">
      <div className="wiki-banner-text">
        <div>
          <p className="accueil-date">{longDate(data.today)}</p>
          <h1>Bonjour{data.user.firstName ? ` ${data.user.firstName}` : ''}</h1>
          {!data.pending && <p>{summary}</p>}
        </div>
      </div>
      {!data.pending && (
        <nav className="accueil-shortcuts" aria-label="Raccourcis">
          <Link to="/taches?resp=me" className="btn btn-light btn-sm">
            Mes tâches
          </Link>
          <Link to="/wiki" className="btn btn-outline btn-sm">
            Wiki
          </Link>
          <Link to="/annuaire" className="btn btn-outline btn-sm">
            Annuaire
          </Link>
        </nav>
      )}
    </header>
  );
}

function Kpi({ to, label, value, sub, tone }) {
  return (
    <Link to={to} className={`kpi kpi-link${tone ? ` kpi-${tone}` : ''}`}>
      <span className="kpi-label">{label}</span>
      <strong className="kpi-value">{value}</strong>
      {sub && <span className="kpi-sub">{sub}</span>}
    </Link>
  );
}

function Figures({ stats, galleryError }) {
  const { members, tasks, wiki, gallery } = stats;
  const memberParts = [
    members.active && plural(members.active, 'actif'),
    members.alumni && `${n(members.alumni)} alumni`,
    members.honorary && plural(members.honorary, 'honoraire'),
  ].filter(Boolean);
  return (
    <section className="accueil-wide" aria-labelledby="accueil-chiffres">
      <h2 id="accueil-chiffres" className="accueil-section-title">
        L’asso en chiffres
      </h2>
      <div className="sponsor-kpis accueil-kpis">
        <Kpi to="/annuaire" label="Membres" value={n(members.total)} sub={memberParts.join(' · ') || 'dans l’annuaire'} />
        <Kpi
          to={tasks.overdue ? '/taches?retard=1' : '/taches'}
          label="Tâches ouvertes"
          value={n(tasks.open)}
          sub={tasks.overdue ? `dont ${n(tasks.overdue)} en retard` : `${n(tasks.doing)} en cours`}
          tone={tasks.overdue ? 'alert' : null}
        />
        <Kpi to="/taches" label="Faites ce mois-ci" value={n(tasks.doneThisMonth)} sub={`${tasks.doneThisMonth > 1 ? 'tâches terminées' : 'tâche terminée'} en ${monthName(stats.today)}`}
        />
        <Kpi
          to="/wiki"
          label="Pages du wiki"
          value={n(wiki.pages)}
          sub={`${plural(wiki.categories, 'catégorie')} · ${n(wiki.updated30d)} modifiée${wiki.updated30d > 1 ? 's' : ''} en 30 j`}
        />
        {gallery && <Kpi to="/galerie" label="Photos" value={n(gallery.photos)} sub={plural(gallery.albums, 'album')} />}
        {!gallery && galleryError && <Kpi to="/galerie" label="Photos" value="–" sub="galerie indisponible" />}
      </div>
    </section>
  );
}

function TaskLine({ task, showDate = true, children }) {
  return (
    <li className="accueil-item">
      {showDate && task.dueDate ? <DateChip iso={task.dueDate} state={task.dueState} /> : null}
      <div className="accueil-item-body">
        <Link to={`/taches?tache=${task.id}`} className="accueil-item-title">
          {task.title}
        </Link>
        <span className="accueil-item-meta">
          {task.pole && <TagPill tag={task.pole} />}
          {task.priority === 'high' && <span className="task-priority priority-high">{PRIORITY_LABEL.high}</span>}
          {children}
        </span>
      </div>
    </li>
  );
}

function MyTasks({ myTasks, today }) {
  const { counts, items } = myTasks;
  const chips = [
    counts.overdue > 0 && { key: 'overdue', text: `${n(counts.overdue)} en retard` },
    counts.today > 0 && { key: 'today', text: `${n(counts.today)} pour aujourd'hui` },
    counts.soon > 0 && { key: 'soon', text: `${n(counts.soon)} sous 3 jours` },
    counts.doing > 0 && { key: 'doing', text: `${n(counts.doing)} en cours` },
  ].filter(Boolean);
  return (
    <section className="card accueil-card" aria-labelledby="accueil-mes-taches">
      <h2 id="accueil-mes-taches">Mes tâches</h2>
      {counts.open === 0 ? (
        <div className="accueil-empty">
          <span aria-hidden="true">🎉</span>
          <p>Aucune tâche ne t’est assignée pour l’instant.</p>
          <Link to="/taches">Voir le Kanban de l’asso</Link>
        </div>
      ) : (
        <>
          <p className="accueil-counts">
            <strong>{plural(counts.open, 'tâche ouverte', 'tâches ouvertes')}</strong>
            {chips.map((c) => (
              <span key={c.key} className={`accueil-count is-${c.key}`}>
                {c.text}
              </span>
            ))}
          </p>
          <ul className="accueil-list">
            {items.map((t) => (
              <TaskLine key={t.id} task={t}>
                {t.dueDate ? (
                  <span className={`task-due${t.dueState ? ` task-due-${t.dueState}` : ''}`}>
                    {t.dueState === 'overdue' && <span aria-hidden="true">⚠ </span>}
                    {dueLabel(t.dueDate, today)}
                  </span>
                ) : (
                  <span className="muted">sans échéance</span>
                )}
                {t.status === 'doing' && <span className="muted">· en cours</span>}
              </TaskLine>
            ))}
          </ul>
        </>
      )}
      <p className="accueil-more">
        <Link to="/taches?resp=me">
          {counts.open > items.length ? `Voir mes ${n(counts.open)} tâches` : 'Voir mes tâches dans le Kanban'} <span aria-hidden="true">→</span>
        </Link>
      </p>
    </section>
  );
}

function Upcoming({ upcoming, today }) {
  return (
    <section className="card accueil-card" aria-labelledby="accueil-echeances">
      <h2 id="accueil-echeances">Prochaines échéances</h2>
      {upcoming.items.length === 0 ? (
        <div className="accueil-empty">
          <span aria-hidden="true">📅</span>
          <p>Aucune tâche de l’asso n’arrive à échéance dans les {upcoming.days} prochains jours.</p>
        </div>
      ) : (
        <ol className="accueil-list">
          {upcoming.items.map((t) => (
            <TaskLine key={t.id} task={{ ...t, dueState: dayDiff(t.dueDate, today) <= 0 ? 'today' : null }}>
              <span className="muted">{t.assignees.length ? t.assignees.join(', ') : 'sans responsable'}</span>
            </TaskLine>
          ))}
        </ol>
      )}
      <p className="accueil-more">
        {upcoming.total > upcoming.items.length && <span className="muted">et {plural(upcoming.total - upcoming.items.length, 'autre')} · </span>}
        <Link to="/taches">
          Ouvrir le Kanban <span aria-hidden="true">→</span>
        </Link>
      </p>
    </section>
  );
}

function Sponsoring({ sponsoring, failed }) {
  return (
    <section className="card accueil-card" aria-labelledby="accueil-sponsoring">
      <h2 id="accueil-sponsoring">Sponsoring</h2>
      {failed || !sponsoring ? (
        <BlockUnavailable />
      ) : (
        <>
          <div className="accueil-minikpis">
            <Kpi
              to="/sponsoring?statut=signed"
              label="Signé"
              value={formatEuro(sponsoring.signed.amount) || '0 €'}
              sub={plural(sponsoring.signed.count, 'partenaire')}
            />
            <Kpi
              to="/sponsoring?statut=negotiation"
              label="En négociation"
              value={formatEuro(sponsoring.negotiation.amount) || '0 €'}
              sub={`${n(sponsoring.negotiation.count)} en cours`}
            />
            <Kpi
              to="/sponsoring"
              label="Relances en retard"
              value={n(sponsoring.followUpsOverdue)}
              sub={sponsoring.followUpsOverdue ? 'à traiter' : 'tout est à jour'}
              tone={sponsoring.followUpsOverdue ? 'alert' : null}
            />
            <Kpi
              to="/sponsoring?contreparties=urgent"
              label="Contreparties"
              value={n(sponsoring.counterpartsUrgent)}
              sub={
                sponsoring.counterpartsOverdue
                  ? `dont ${n(sponsoring.counterpartsOverdue)} en retard`
                  : sponsoring.counterpartsUrgent
                    ? 'dans les 7 jours'
                    : "rien d'urgent"
              }
              tone={sponsoring.counterpartsOverdue ? 'alert' : sponsoring.counterpartsUrgent ? 'warn' : null}
            />
          </div>
          {sponsoring.nextFollowUps.length > 0 && (
            <>
              <h3 className="accueil-subtitle">Prochaines relances</h3>
              <ul className="accueil-list">
                {sponsoring.nextFollowUps.map((s) => (
                  <li key={s.id} className="accueil-item">
                    <DateChip iso={s.date} state={s.overdue ? 'overdue' : null} />
                    <div className="accueil-item-body">
                      <span className="accueil-item-title">{s.name}</span>
                      <span className="accueil-item-meta muted">
                        {SPONSOR_STATUS_LABEL[s.status]}
                        {s.overdue && <span className="task-due task-due-overdue"> · relance en retard</span>}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
      <p className="accueil-more">
        <Link to="/sponsoring">
          Voir tous les partenaires <span aria-hidden="true">→</span>
        </Link>
      </p>
    </section>
  );
}

function Bureau({ bureau, failed }) {
  return (
    <section className="card accueil-card" aria-labelledby="accueil-bureau">
      <h2 id="accueil-bureau">Bureau</h2>
      {failed || !bureau ? (
        <BlockUnavailable />
      ) : bureau.pendingCount === 0 ? (
        <div className="accueil-empty">
          <span aria-hidden="true">✅</span>
          <p>Aucune inscription en attente de validation.</p>
        </div>
      ) : (
        <>
          <p className="accueil-counts">
            <strong>{plural(bureau.pendingCount, 'inscription en attente', 'inscriptions en attente')}</strong>
          </p>
          <ul className="accueil-list">
            {bureau.pending.map((p) => (
              <li key={p.id} className="accueil-item">
                <span className="accueil-avatar" aria-hidden="true">
                  ⏳
                </span>
                <div className="accueil-item-body">
                  <span className="accueil-item-title">{p.fullName}</span>
                  <span className="accueil-item-meta muted">inscrit·e {timeAgo(p.createdAt)}</span>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="accueil-more">
        <Link to="/gestion">
          {bureau?.pendingCount ? 'Valider les inscriptions' : 'Ouvrir la gestion'} <span aria-hidden="true">→</span>
        </Link>
      </p>
    </section>
  );
}

function WikiRecent({ pages }) {
  return (
    <section className="card accueil-card" aria-labelledby="accueil-wiki">
      <h2 id="accueil-wiki">Wiki : derniers changements</h2>
      {pages.length === 0 ? (
        <div className="accueil-empty">
          <span aria-hidden="true">📚</span>
          <p>Le wiki est encore vide.</p>
          <Link to="/wiki/nouveau">Écrire la première page</Link>
        </div>
      ) : (
        <ul className="accueil-list">
          {pages.map((p) => (
            <li key={p.slug} className="accueil-item">
              <span className="accueil-avatar" aria-hidden="true">
                {p.category.emoji || '📄'}
              </span>
              <div className="accueil-item-body">
                <Link to={`/wiki/p/${p.slug}`} className="accueil-item-title">
                  {p.title}
                </Link>
                <span className="accueil-item-meta muted">
                  {p.category.name} · {timeAgo(p.updatedAt)}
                  {p.updatedBy && ` par ${p.updatedBy}`}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="accueil-more">
        <Link to="/wiki">
          Parcourir le wiki <span aria-hidden="true">→</span>
        </Link>
      </p>
    </section>
  );
}

function TasksDone({ tasks }) {
  return (
    <section className="card accueil-card" aria-labelledby="accueil-terminees">
      <h2 id="accueil-terminees">Récemment terminé</h2>
      {tasks.length === 0 ? (
        <div className="accueil-empty">
          <span aria-hidden="true">🏁</span>
          <p>Aucune tâche terminée pour l’instant.</p>
        </div>
      ) : (
        <ul className="accueil-list">
          {tasks.map((t) => (
            <TaskLine key={t.id} task={t} showDate={false}>
              <span className="muted">
                ✓ {timeAgo(t.completedAt)}
                {t.assignees.length > 0 && ` · ${t.assignees.join(', ')}`}
              </span>
            </TaskLine>
          ))}
        </ul>
      )}
      <p className="accueil-more">
        <Link to="/taches">
          Voir le Kanban <span aria-hidden="true">→</span>
        </Link>
      </p>
    </section>
  );
}

function Albums({ albums, failed }) {
  const period = (a) =>
    a.lastTakenAt ? new Date(a.lastTakenAt).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric', timeZone: 'Europe/Paris' }) : '';
  return (
    <section className="accueil-wide" aria-labelledby="accueil-albums">
      <div className="accueil-section-head">
        <h2 id="accueil-albums" className="accueil-section-title">
          Derniers albums photo
        </h2>
        <Link to="/galerie" className="accueil-section-link">
          Toute la galerie <span aria-hidden="true">→</span>
        </Link>
      </div>
      {failed ? (
        <div className="card">
          <BlockUnavailable />
        </div>
      ) : albums.length === 0 ? (
        <div className="card accueil-empty">
          <span aria-hidden="true">📷</span>
          <p>Pas encore d’album : les photos du Drive partagé apparaîtront ici après la synchro.</p>
        </div>
      ) : (
        <ul className="album-grid accueil-albums">
          {albums.map((a) => (
            <li key={a.id}>
              <Link to={`/galerie/${a.id}`} className="card album-card">
                <span className="album-cover">
                  {a.cover?.thumbSm ? (
                    <img src={`${API_BASE}${a.cover.thumbSm}`} alt="" loading="lazy" decoding="async" />
                  ) : (
                    <span className="album-cover-empty" aria-hidden="true">
                      📷
                    </span>
                  )}
                </span>
                <span className="album-card-body">
                  <span className="album-card-name">{a.name}</span>
                  <span className="muted small">
                    {plural(a.totalPhotoCount, 'photo')}
                    {period(a) && ` · ${period(a)}`}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// Personnalisation : ordre et visibilité des blocs, avec aperçu en direct sur la page pendant l'édition
function Customizer({ draft, setDraft, onSave, onCancel, onReset, saving, error }) {
  const listRef = useRef(null);
  const move = (index, delta) => {
    const next = [...draft];
    const [item] = next.splice(index, 1);
    next.splice(index + delta, 0, item);
    setDraft(next);
    // Le focus suit le bloc déplacé (même bouton, s'il est encore utilisable, sinon l'autre flèche)
    const dir = delta < 0 ? 'up' : 'down';
    requestAnimationFrame(() => {
      const target =
        listRef.current?.querySelector(`[data-move="${item.id}-${dir}"]:not(:disabled)`) ||
        listRef.current?.querySelector(`[data-move="${item.id}-${dir === 'up' ? 'down' : 'up'}"]`);
      target?.focus();
    });
  };
  const toggle = (id) => setDraft(draft.map((b) => (b.id === id ? { ...b, visible: !b.visible } : b)));
  const shown = draft.filter((b) => b.visible).length;

  return (
    <section className="card accueil-customizer" aria-labelledby="accueil-perso-titre">
      <h2 id="accueil-perso-titre">Personnaliser l’accueil</h2>
      <p className="muted small">
        Choisis les blocs à afficher et leur ordre ; l’aperçu se met à jour en dessous. Ta disposition suit ton compte, sur tous tes
        appareils.
      </p>
      <ol className="accueil-customizer-list" ref={listRef}>
        {draft.map((b, i) => (
          <li key={b.id} className={b.visible ? '' : 'is-hidden'}>
            <label className="accueil-customizer-label">
              <input type="checkbox" checked={b.visible} onChange={() => toggle(b.id)} />
              <span>{b.label}</span>
            </label>
            <span className="accueil-customizer-moves">
              <button
                type="button"
                className="icon-btn"
                data-move={`${b.id}-up`}
                onClick={() => move(i, -1)}
                disabled={i === 0}
                aria-label={`Monter « ${b.label} »`}
              >
                ↑
              </button>
              <button
                type="button"
                className="icon-btn"
                data-move={`${b.id}-down`}
                onClick={() => move(i, 1)}
                disabled={i === draft.length - 1}
                aria-label={`Descendre « ${b.label} »`}
              >
                ↓
              </button>
            </span>
          </li>
        ))}
      </ol>
      <p className="muted small" aria-live="polite">
        {shown === 0 ? 'Aucun bloc affiché : seul le message d’accueil restera.' : `${shown} bloc${shown > 1 ? 's' : ''} affiché${shown > 1 ? 's' : ''} sur ${draft.length}.`}
      </p>
      {error && (
        <p className="alert alert-error" role="alert">
          {error}
        </p>
      )}
      <div className="modal-actions">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onReset} disabled={saving}>
          Disposition par défaut
        </button>
        <span className="spacer" />
        <button type="button" className="btn btn-outline btn-sm" onClick={onCancel} disabled={saving}>
          Annuler
        </button>
        <button type="button" className="btn btn-primary btn-sm" onClick={onSave} disabled={saving} aria-busy={saving}>
          {saving ? 'Enregistrement…' : 'Enregistrer'}
        </button>
      </div>
    </section>
  );
}

function Loading() {
  return (
    <div className="accueil" aria-busy="true">
      <p className="sr-only" role="status">
        Chargement du tableau de bord…
      </p>
      <div className="wiki-banner accueil-banner accueil-banner-skeleton" aria-hidden="true">
        <div>
          <span className="skeleton skeleton-line" style={{ width: 160 }} />
          <span className="skeleton skeleton-line" style={{ width: 240, height: '1.6em' }} />
        </div>
      </div>
      <div className="sponsor-kpis accueil-kpis" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="kpi">
            <span className="skeleton skeleton-line short" />
            <span className="skeleton skeleton-line" style={{ height: '1.4em' }} />
          </div>
        ))}
      </div>
      <div className="accueil-grid" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <div key={i} className="card accueil-card">
            <span className="skeleton skeleton-line short" />
            <span className="skeleton skeleton-line" />
            <span className="skeleton skeleton-line" />
            <span className="skeleton skeleton-line short" />
          </div>
        ))}
      </div>
    </div>
  );
}

const DEFAULT_LAYOUT = ['chiffres', 'mes-taches', 'echeances', 'bureau', 'sponsoring', 'wiki', 'terminees', 'albums'].map((id) => ({
  id,
  visible: true,
}));

export default function Accueil() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState(null); // disposition en cours d'édition (null : pas d'édition)
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [notice, setNotice] = useState('');
  const toggleRef = useRef(null);

  const load = useCallback(() => {
    setError('');
    return api
      .get('/accueil')
      .then((res) => setData(res.data))
      .catch((err) => setError(errorMessage(err, 'Impossible de charger le tableau de bord')));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (error && !data) {
    return (
      <div className="accueil">
        <div role="alert" className="alert alert-error accueil-error">
          <span>{error}</span>
          <button type="button" className="btn btn-outline btn-sm" onClick={load}>
            Réessayer
          </button>
        </div>
      </div>
    );
  }
  if (!data) return <Loading />;

  if (data.pending) {
    return (
      <div className="accueil">
        <Banner data={data} />
        <div className="card empty-state">
          <h2>⏳ Compte en attente de validation</h2>
          <p>Le bureau doit valider ton inscription avant que tu accèdes au tableau de bord, à l’annuaire et aux outils de l’asso.</p>
          <p className="muted">En attendant, tu peux compléter ton profil pour faciliter la validation.</p>
          <Link to="/profile" className="btn btn-primary">
            Compléter mon profil
          </Link>
        </div>
      </div>
    );
  }

  const failed = new Set(data.errors || []);
  const { sections } = data;
  const blocks = {
    chiffres: () => <Figures stats={{ ...data.stats, today: data.today }} galleryError={failed.has('galerie')} />,
    'mes-taches': () => <MyTasks myTasks={data.myTasks} today={data.today} />,
    echeances: () => <Upcoming upcoming={data.upcoming} today={data.today} />,
    bureau: () => sections.bureau && <Bureau bureau={data.bureau} failed={failed.has('bureau')} />,
    sponsoring: () => sections.sponsoring && <Sponsoring sponsoring={data.sponsoring} failed={failed.has('sponsoring')} />,
    wiki: () => <WikiRecent pages={data.activity.wiki} />,
    terminees: () => <TasksDone tasks={data.activity.tasksDone} />,
    albums: () => sections.gallery && <Albums albums={data.activity.albums} failed={failed.has('galerie')} />,
  };
  const layout = draft || data.layout || DEFAULT_LAYOUT;
  const visible = layout.filter((b) => b.visible && blocks[b.id]);

  const startEditing = () => {
    setNotice('');
    setSaveError('');
    setDraft((data.layout || DEFAULT_LAYOUT).map((b) => ({ ...b })));
  };
  const stopEditing = (message = '') => {
    setDraft(null);
    setNotice(message);
    requestAnimationFrame(() => toggleRef.current?.focus());
  };
  const save = async (body) => {
    setSaving(true);
    setSaveError('');
    try {
      const res = await api.put('/accueil/preferences', body);
      setData((d) => ({ ...d, layout: res.data.layout }));
      stopEditing(body.reset ? 'Disposition par défaut rétablie.' : 'Ton accueil est enregistré.');
    } catch (err) {
      setSaveError(errorMessage(err, "Impossible d'enregistrer la disposition"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="accueil">
      <Banner data={data} />
      <div className="accueil-toolbar">
        <p className="accueil-notice muted small" role="status">
          {notice}
        </p>
        {!draft && (
          <button type="button" className="btn btn-outline btn-sm" ref={toggleRef} onClick={startEditing}>
            ⚙ Personnaliser l’accueil
          </button>
        )}
      </div>
      {draft && (
        <Customizer
          draft={draft}
          setDraft={setDraft}
          saving={saving}
          error={saveError}
          onCancel={() => stopEditing()}
          onReset={() => save({ reset: true })}
          onSave={() => save({ order: draft.map((b) => b.id), hidden: draft.filter((b) => !b.visible).map((b) => b.id) })}
        />
      )}
      {visible.length > 0 ? (
        <div className={`accueil-grid${draft ? ' is-previewing' : ''}`}>
          {visible.map((b) => (
            <Fragment key={b.id}>{blocks[b.id]()}</Fragment>
          ))}
        </div>
      ) : (
        <p className="muted empty-state">Tous les blocs sont masqués. Utilise « Personnaliser l’accueil » pour en réafficher.</p>
      )}
    </div>
  );
}
