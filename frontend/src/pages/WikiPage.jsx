import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import api, { errorMessage } from '../api';
import Markdown from '../components/Markdown';
import { useConfirm } from '../components/ConfirmProvider';
import { formatDate, readingMinutes, timeAgo } from '../utils';
import { categoryColor } from '../wikiTheme';
import Avatar from '../components/Avatar';

const formatDateTime = (value) =>
  new Date(value).toLocaleString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

// Lecture d'une page du wiki, avec son historique de versions
export default function WikiPage() {
  const confirm = useConfirm();
  const { slug } = useParams();
  const navigate = useNavigate();
  const [page, setPage] = useState(null);
  const [canDelete, setCanDelete] = useState(false);
  const [error, setError] = useState('');
  const [history, setHistory] = useState(null); // null = fermé, [] = liste chargée
  const [revision, setRevision] = useState(null); // version ancienne affichée
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');

  const load = () =>
    api
      .get(`/wiki/pages/${slug}`)
      .then(({ data }) => {
        setPage(data.page);
        setCanDelete(data.canDelete);
      })
      .catch((err) => setError(errorMessage(err, 'Impossible de charger la page')));

  useEffect(() => {
    setPage(null);
    setHistory(null);
    setRevision(null);
    load();
  }, [slug]);

  // Titre de l'onglet : celui de la page du wiki
  useEffect(() => {
    if (page?.title) document.title = `${page.title} · Wiki · Périclès`;
  }, [page?.title]);

  const toggleHistory = async () => {
    if (history) {
      setHistory(null);
      setRevision(null);
      return;
    }
    try {
      const { data } = await api.get(`/wiki/pages/${slug}/revisions`);
      setHistory(data.revisions);
    } catch (err) {
      setActionError(errorMessage(err, "Impossible de charger l'historique"));
    }
  };

  const showRevision = async (id) => {
    try {
      const { data } = await api.get(`/wiki/pages/${slug}/revisions/${id}`);
      setRevision(data.revision);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setActionError(errorMessage(err, 'Impossible de charger cette version'));
    }
  };

  // Restaurer = enregistrer l'ancienne version comme nouvelle version (rien n'est perdu)
  const restore = async () => {
    if (!(await confirm(`Restaurer la version du ${formatDateTime(revision.createdAt)} ? La version actuelle restera dans l'historique.`, { title: 'Restaurer cette version', confirmLabel: 'Restaurer' }))) return;
    setBusy(true);
    setActionError('');
    try {
      await api.put(`/wiki/pages/${slug}`, {
        title: revision.title,
        content: revision.content,
        categoryId: revision.categoryId || page.category.id,
        baseUpdatedAt: page.updatedAt,
      });
      setRevision(null);
      setHistory(null);
      await load();
    } catch (err) {
      setActionError(errorMessage(err, 'Impossible de restaurer cette version'));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!(await confirm(`Supprimer définitivement la page « ${page.title} » et tout son historique ?`, { confirmLabel: 'Supprimer', danger: true }))) return;
    setBusy(true);
    try {
      await api.delete(`/wiki/pages/${slug}`);
      navigate(`/wiki/c/${page.category.slug}`, { replace: true });
    } catch (err) {
      setActionError(errorMessage(err, 'Impossible de supprimer la page'));
      setBusy(false);
    }
  };

  if (error) {
    return (
      <div className="card empty-state">
        <h2>{error}</h2>
        <Link to="/wiki">← Retour au wiki</Link>
      </div>
    );
  }
  if (!page) return <div className="loading" role="status">Chargement…</div>;

  const shown = revision || page;

  return (
    <div className="wiki wiki-page">
      <nav className="breadcrumb" aria-label="Fil d'Ariane">
        <Link to="/wiki">Wiki</Link> <span aria-hidden="true">›</span>{' '}
        <Link to={`/wiki/c/${page.category.slug}`}>
          {page.category.emoji} {page.category.name}
        </Link>
      </nav>

      <header className="wiki-page-hero" style={{ '--cat': categoryColor(page.category.slug) }}>
        <div className="wiki-page-hero-text">
          <Link to={`/wiki/c/${page.category.slug}`} className="wiki-cat-chip">
            {page.category.emoji} {page.category.name}
          </Link>
          <h1>{page.title}</h1>
          <p className="wiki-page-meta">
            {page.updatedBy && (
              <Avatar url={page.updatedBy.avatarUrl} name={page.updatedBy.fullName} className="avatar wiki-avatar" />
            )}
            <span>
              Modifiée <time dateTime={page.updatedAt} title={formatDateTime(page.updatedAt)}>{timeAgo(page.updatedAt)}</time>
              {page.updatedBy && <> par <strong>{page.updatedBy.fullName}</strong></>}
            </span>
            <span aria-hidden="true">·</span>
            <span>{readingMinutes(page.content)} min de lecture</span>
            <span aria-hidden="true" className="wiki-meta-extra">·</span>
            <span className="wiki-meta-extra">
              Créée le {formatDate(page.createdAt)}
              {page.createdBy && ` par ${page.createdBy.fullName}`}
            </span>
          </p>
        </div>
        <div className="wiki-header-actions">
          <button type="button" className="btn btn-outline btn-sm" onClick={toggleHistory}>
            Historique ({page.revisionCount})
          </button>
          {canDelete && (
            <button type="button" className="btn btn-outline btn-sm btn-outline-danger" onClick={remove} disabled={busy}>
              Supprimer
            </button>
          )}
          <Link to={`/wiki/p/${slug}/modifier`} className="btn btn-primary btn-sm">
            ✎ Modifier
          </Link>
        </div>
      </header>

      {actionError && <div role="alert" className="alert alert-error">{actionError}</div>}

      {revision && (
        <div role="status" className="alert alert-info revision-banner">
          <span>
            Ancienne version du <strong>{formatDateTime(revision.createdAt)}</strong>
            {revision.editedBy && ` par ${revision.editedBy.fullName}`}
          </span>
          <span className="revision-actions">
            <button type="button" className="btn btn-light btn-sm" onClick={restore} disabled={busy}>
              Restaurer cette version
            </button>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setRevision(null)}>
              Revenir à la version actuelle
            </button>
          </span>
        </div>
      )}

      <div className="wiki-layout">
        <article className="card wiki-content">
          {revision && revision.title !== page.title && <h2 className="revision-title">{revision.title}</h2>}
          <Markdown source={shown.content} toc />
        </article>

        {history && (
          <aside className="card wiki-history">
            <h2>Historique</h2>
            <ol>
              {history.map((r, i) => (
                <li key={r.id} className={revision?.id === r.id ? 'is-selected' : undefined}>
                  <button type="button" onClick={() => (i === 0 ? setRevision(null) : showRevision(r.id))}>
                    <strong>{formatDateTime(r.createdAt)}</strong>
                    <span className="muted small">
                      {r.editedBy?.fullName || 'Ancien membre'}
                      {i === 0 && ' · version actuelle'}
                      {i === history.length - 1 && i !== 0 && ' · création'}
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          </aside>
        )}
      </div>
    </div>
  );
}
