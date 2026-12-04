import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import api, { errorMessage } from '../api';
import Markdown from '../components/Markdown';
import { useConfirm } from '../components/ConfirmProvider';
import { uploadWikiImage } from '../wikiImages';

const TEMPLATE = `## Objectif

Pourquoi ce process existe, à qui il sert.

## Étapes

1. Première étape
2. Deuxième étape

## Contacts / ressources

- Qui contacter :
- Liens utiles :
`;

// Encadrés proposés par la barre d'outils (rendu coloré dans la page)
const CALLOUT_SNIPPETS = [
  ['ℹ️', 'Encadré « À savoir »', '> [!INFO]\n> '],
  ['💡', 'Encadré « Astuce »', '> [!ASTUCE]\n> '],
  ['⚠️', 'Encadré « Attention »', '> [!ATTENTION]\n> '],
];

let uploadCount = 0;

// Création (/wiki/nouveau) ou modification (/wiki/p/:slug/modifier) d'une page
const EDITOR_TABS = [
  ['write', 'Écrire'],
  ['preview', 'Aperçu'],
];

export default function WikiEditor() {
  const confirm = useConfirm();
  const { slug } = useParams();
  const isEdit = Boolean(slug);
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [categories, setCategories] = useState([]);
  const [form, setForm] = useState({ title: '', categoryId: '', content: isEdit ? '' : TEMPLATE });
  const [baseUpdatedAt, setBaseUpdatedAt] = useState(null);
  const [tab, setTab] = useState('write');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const initial = useRef(null); // contenu de départ, pour détecter les changements non enregistrés
  const textareaRef = useRef(null);
  const fileInputRef = useRef(null);
  const [uploading, setUploading] = useState(0);
  const [uploadError, setUploadError] = useState('');
  const [dragging, setDragging] = useState(false);

  // Insère du texte au curseur (sur sa propre ligne si demandé) et replace le curseur après
  const insertText = (text, { ownLine = false } = {}) => {
    const area = textareaRef.current;
    setForm((f) => {
      const start = area ? area.selectionStart : f.content.length;
      const end = area ? area.selectionEnd : f.content.length;
      const before = f.content.slice(0, start);
      const after = f.content.slice(end);
      // Bloc à part (image, encadré) : une ligne vide avant et après, pour qu'il forme son propre paragraphe
      const gap = (text, atStart) => {
        if (!ownLine || !text) return '';
        const edge = atStart ? text.match(/^\n*/)[0].length : text.match(/\n*$/)[0].length;
        return '\n'.repeat(Math.max(0, 2 - edge));
      };
      const prefix = gap(before, false);
      const suffix = after ? gap(after, true) : '\n';
      const inserted = `${prefix}${text}${suffix}`;
      requestAnimationFrame(() => {
        if (!area) return;
        area.focus();
        const caret = start + prefix.length + text.length;
        area.setSelectionRange(caret, caret);
      });
      return { ...f, content: before + inserted + after };
    });
  };

  // Images envoyées une à une ; un repère « Envoi en cours » est remplacé par l'image une fois prête
  const sendImages = async (files) => {
    const images = [...files].filter((file) => file.type.startsWith('image/') || /\.(heic|heif)$/i.test(file.name));
    if (images.length === 0) return;
    setUploadError('');
    for (const file of images) {
      uploadCount += 1;
      const marker = `![Envoi en cours : ${file.name.replace(/[[\]]/g, '')} (${uploadCount})…]()`;
      insertText(marker, { ownLine: true });
      setUploading((n) => n + 1);
      try {
        const image = await uploadWikiImage(file);
        setForm((f) => ({ ...f, content: f.content.replace(marker, image.markdown) }));
      } catch (err) {
        setForm((f) => ({ ...f, content: f.content.replace(`${marker}\n`, '').replace(marker, '') }));
        setUploadError(errorMessage(err, `Impossible d'envoyer l'image « ${file.name} »`));
      } finally {
        setUploading((n) => n - 1);
      }
    }
  };

  const onPaste = (e) => {
    const files = e.clipboardData?.files;
    if (files?.length && [...files].some((f) => f.type.startsWith('image/'))) {
      e.preventDefault();
      sendImages(files);
    }
  };
  const onDrop = (e) => {
    setDragging(false);
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    sendImages(e.dataTransfer.files);
  };

  useEffect(() => {
    const loadCategories = api.get('/wiki/categories').then(({ data }) => data.categories);
    const loadPage = isEdit ? api.get(`/wiki/pages/${slug}`).then(({ data }) => data.page) : Promise.resolve(null);
    Promise.all([loadCategories, loadPage])
      .then(([cats, page]) => {
        setCategories(cats);
        const start = page
          ? { title: page.title, categoryId: String(page.category.id), content: page.content }
          : {
              title: '',
              categoryId: String(cats.find((c) => c.slug === params.get('categorie'))?.id || cats[0]?.id || ''),
              content: TEMPLATE,
            };
        setForm(start);
        initial.current = start;
        if (page) setBaseUpdatedAt(page.updatedAt);
      })
      .catch((err) => setError(errorMessage(err, 'Impossible de charger la page')))
      .finally(() => setLoading(false));
  }, [slug]);

  const dirty =
    initial.current &&
    (form.title !== initial.current.title ||
      form.content !== initial.current.content ||
      form.categoryId !== initial.current.categoryId);

  // Avertit avant de quitter l'onglet avec des changements non enregistrés
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const save = async (e) => {
    e?.preventDefault();
    if (busy) return;
    if (uploading > 0) {
      setError('Attends la fin de l’envoi des images avant d’enregistrer');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const payload = { ...form, categoryId: Number(form.categoryId) };
      const { data } = isEdit
        ? await api.put(`/wiki/pages/${slug}`, { ...payload, baseUpdatedAt })
        : await api.post('/wiki/pages', payload);
      initial.current = form; // plus de changements en attente
      navigate(`/wiki/p/${data.page.slug}`);
    } catch (err) {
      setError(errorMessage(err, "Impossible d'enregistrer la page"));
      setBusy(false);
    }
  };

  // Ctrl+S / Cmd+S pour enregistrer
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        document.getElementById('wiki-editor-form')?.requestSubmit();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // Flèches / Début / Fin dans la barre d'onglets : change d'onglet et y place le focus
  const onTabKey = (e) => {
    const keys = EDITOR_TABS.map(([key]) => key);
    const index = keys.indexOf(tab);
    const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: keys.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    const key = keys[(next + keys.length) % keys.length];
    setTab(key);
    document.getElementById(`editor-tab-${key}`)?.focus();
  };

  const cancel = async () => {
    if (dirty && !(await confirm('Abandonner les modifications non enregistrées ?', { title: 'Modifications non enregistrées', confirmLabel: 'Abandonner', danger: true }))) return;
    initial.current = form;
    navigate(isEdit ? `/wiki/p/${slug}` : '/wiki');
  };

  if (loading) return <div className="loading" role="status">Chargement…</div>;
  if (error && !initial.current) return <div role="alert" className="alert alert-error">{error}</div>;

  return (
    <div className="wiki wiki-editor">
      <nav className="breadcrumb" aria-label="Fil d'Ariane">
        <Link to="/wiki">Wiki</Link> <span aria-hidden="true">›</span>{' '}
        <span>{isEdit ? `Modifier « ${initial.current?.title} »` : 'Nouvelle page'}</span>
      </nav>
      <h1 className="sr-only">{isEdit ? `Modifier la page « ${initial.current?.title} »` : 'Nouvelle page du wiki'}</h1>

      <form id="wiki-editor-form" className="card form wiki-form" onSubmit={save}>
        <div className="form-grid">
          <label className="span-2">
            Titre
            <input
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              maxLength={200}
              required
              autoFocus={!isEdit}
              placeholder="ex : Faire une note de frais"
            />
          </label>
          <label>
            Catégorie
            <select value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })} required>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.emoji} {c.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="editor-tabs">
          {/* Onglets accessibles : flèches gauche/droite pour passer de l'un à l'autre, Tab pour aller au contenu */}
          <div role="tablist" aria-label="Mode d'édition" className="editor-tablist" onKeyDown={onTabKey}>
            {EDITOR_TABS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                id={`editor-tab-${key}`}
                aria-selected={tab === key}
                aria-controls={tab === key ? `editor-panel-${key}` : undefined}
                tabIndex={tab === key ? 0 : -1}
                className={tab === key ? 'is-active' : ''}
                onClick={() => setTab(key)}
              >
                {label}
              </button>
            ))}
          </div>
          <span className="muted small editor-hint">Markdown · Ctrl+S pour enregistrer</span>
        </div>

        {tab === 'write' ? (
          <div id="editor-panel-write" role="tabpanel" aria-labelledby="editor-tab-write" className="editor-write">
            <div className="editor-toolbar" role="toolbar" aria-label="Insérer">
              <button type="button" className="btn btn-outline btn-sm" onClick={() => fileInputRef.current?.click()}>
                <span aria-hidden="true">🖼</span> Image
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,.heic,.heif"
                multiple
                hidden
                onChange={(e) => {
                  sendImages(e.target.files);
                  e.target.value = '';
                }}
              />
              {CALLOUT_SNIPPETS.map(([icon, label, snippet]) => (
                <button key={label} type="button" className="btn btn-outline btn-sm" onClick={() => insertText(snippet, { ownLine: true })} title={label}>
                  <span aria-hidden="true">{icon}</span> {label.replace(/^Encadré « (.*) »$/, '$1')}
                </button>
              ))}
              <span className="muted small editor-toolbar-hint" role="status">
                {uploading > 0 ? `Envoi de ${uploading} image${uploading > 1 ? 's' : ''}…` : 'Glisse ou colle une image directement dans le texte'}
              </span>
            </div>
            {uploadError && <div role="alert" className="alert alert-error">{uploadError}</div>}
            <textarea
              ref={textareaRef}
              className={`editor-textarea${dragging ? ' is-dragging' : ''}`}
              value={form.content}
              onChange={(e) => setForm({ ...form, content: e.target.value })}
              onPaste={onPaste}
              onDragOver={(e) => {
                if ([...(e.dataTransfer?.types || [])].includes('Files')) {
                  e.preventDefault();
                  setDragging(true);
                }
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              rows={22}
              maxLength={100000}
              aria-label="Contenu de la page (Markdown)"
              spellCheck
            />
          </div>
        ) : (
          <div className="editor-preview" id="editor-panel-preview" role="tabpanel" aria-labelledby="editor-tab-preview" tabIndex={0}>
            <Markdown source={form.content} />
          </div>
        )}

        <details className="markdown-help">
          <summary>Aide Markdown</summary>
          <table>
            <tbody>
              <tr><td><code>## Titre</code></td><td>Titre de section (### pour un sous-titre)</td></tr>
              <tr><td><code>**gras**</code> · <code>*italique*</code></td><td>Mise en forme</td></tr>
              <tr><td><code>- élément</code> · <code>1. élément</code></td><td>Listes à puces / numérotées</td></tr>
              <tr><td><code>- [ ] tâche</code></td><td>Case à cocher</td></tr>
              <tr><td><code>[texte](https://…)</code></td><td>Lien</td></tr>
              <tr>
                <td><code>[texte](#mon-titre)</code><br /><code>[texte](/wiki/p/page#mon-titre)</code></td>
                <td>Lien vers un titre de cette page ou d’une autre (« ## Mon titre » → #mon-titre, sans accents ; le « # » au survol d’un titre copie son lien)</td>
              </tr>
              <tr><td>Bouton <strong>🖼 Image</strong>, ou glisser / coller</td><td>Image envoyée sur Périclès (réduite, sans données GPS) ; le texte entre crochets devient sa légende</td></tr>
              <tr><td><code>![légende](https://…/image.png)</code></td><td>Image d’un autre site (par lien)</td></tr>
              <tr><td><code>&gt; [!INFO]</code> · <code>[!ASTUCE]</code> · <code>[!IMPORTANT]</code> · <code>[!ATTENTION]</code> · <code>[!DANGER]</code></td><td>Encadré coloré (titre personnalisé possible : <code>&gt; [!ASTUCE] Mon titre</code>)</td></tr>
              <tr><td><code>`code`</code> · <code>```</code> bloc <code>```</code></td><td>Code</td></tr>
              <tr><td><code>&gt; texte</code></td><td>Encadré / citation</td></tr>
              <tr><td><code>| A | B |</code> puis <code>|---|---|</code></td><td>Tableau</td></tr>
              <tr>
                <td><code>```mermaid</code><br /><code>flowchart LR</code><br /><code>A[Idée] --&gt; B[Pièce]</code><br /><code>```</code></td>
                <td>
                  Diagramme <a href="https://mermaid.js.org/intro/" target="_blank" rel="noopener noreferrer">Mermaid</a> :
                  organigramme, séquence, Gantt, états, classes…
                </td>
              </tr>
            </tbody>
          </table>
        </details>

        {error && <div role="alert" className="alert alert-error">{error}</div>}
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={cancel} disabled={busy}>
            Annuler
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Enregistrement…' : isEdit ? 'Enregistrer' : 'Publier la page'}
          </button>
        </div>
      </form>
    </div>
  );
}
