import { useEffect, useState } from 'react';
import api, { errorMessage } from '../api';
import Modal from './Modal';

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Bureau : membres prévenus par mail d'une nouvelle commande / note de frais. endpoint : '/commandes' ou '/notes-de-frais'.
 * Aucun membre coché = tout le bureau (fonctionnement par défaut).
 */
export default function NotifyRecipientsDialog({ endpoint, what, bureauOnly = false, onClose }) {
  const [data, setData] = useState(null);
  const [selected, setSelected] = useState(new Set());
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    api
      .get(`${endpoint}/notifications`)
      .then((res) => {
        setData(res.data);
        // Un ancien choix qui n'est plus possible (membre sorti du bureau) n'est pas recoché
        const allowed = new Set(res.data.candidates.map((c) => c.id));
        setSelected(new Set(res.data.recipients.filter((r) => allowed.has(r.id)).map((r) => r.id)));
      })
      .catch((err) => setError(errorMessage(err, 'Impossible de charger les réglages')));
  }, [endpoint]);

  const toggle = (id) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await api.put(`${endpoint}/notifications`, { userIds: [...selected] });
      setSelected(new Set(res.data.recipients.map((r) => r.id)));
      setSaved(true);
      setTimeout(onClose, 700);
    } catch (err) {
      setError(errorMessage(err, "Impossible d'enregistrer"));
    }
    setBusy(false);
  };

  const q = norm(search.trim());
  const shown = data ? data.candidates.filter((c) => !q || norm(c.fullName).includes(q)) : [];

  return (
    <Modal onClose={onClose} busy={busy} labelledBy="notify-title">
      <h2 id="notify-title">Qui prévenir ?</h2>
      <p className="muted small">
        Personnes qui reçoivent un mail à chaque {what}, avec un lien pour l’ouvrir dans Périclès (par exemple le trésorier et le
        président). {bureauOnly ? 'Seuls des membres du bureau peuvent être choisis. ' : ''}
        <strong>Si personne n’est coché, tout le bureau est prévenu.</strong> Chacun peut couper ce mail dans « Informations de connexion ».
      </p>
      {error && <div role="alert" className="alert alert-error">{error}</div>}
      {!data && !error && <p className="muted">Chargement…</p>}
      {data && (
        <>
          <input type="search" className="notify-search" placeholder="Rechercher un membre…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Rechercher un membre" />
          <ul className="notify-list">
            {shown.map((c) => (
              <li key={c.id}>
                <label className="checkbox-line">
                  <input type="checkbox" checked={selected.has(c.id)} onChange={() => toggle(c.id)} />
                  <span>
                    {c.fullName}
                    {c.isBureau && <span className="badge-bureau"> bureau</span>}
                  </span>
                </label>
              </li>
            ))}
            {shown.length === 0 && <li className="muted small">Aucun membre ne correspond.</li>}
          </ul>
          <div className="notify-summary">
            <span className="small" role="status">
              {saved ? 'Enregistré ✓' : selected.size ? `${selected.size} personne${selected.size > 1 ? 's' : ''} prévenue${selected.size > 1 ? 's' : ''}` : 'Tout le bureau est prévenu (par défaut)'}
            </span>
            {selected.size > 0 && !saved && (
              <button type="button" className="link-button small" onClick={() => setSelected(new Set())} disabled={busy}>
                Revenir à tout le bureau
              </button>
            )}
          </div>
        </>
      )}
      <div className="modal-actions">
        <span className="spacer" />
        <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
          Annuler
        </button>
        <button type="button" className="btn btn-primary" onClick={save} disabled={busy || !data}>
          Enregistrer
        </button>
      </div>
    </Modal>
  );
}
