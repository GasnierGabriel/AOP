import { useEffect, useState } from 'react';
import api, { errorMessage } from '../api';
import { timeAgo } from '../utils';

// Export quotidien vers le Drive (sponsoring, ou trésorerie et notes de frais) : liens, dernier export, export immédiat
function DriveExport({ name, endpoint, title, intro, folder, fallback, keeps, done, never, okText, links }) {
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null); // { type: 'ok' | 'error', text }

  useEffect(() => {
    let cancelled = false;
    api
      .get(endpoint)
      .then((res) => !cancelled && setStatus(res.data))
      .catch(() => {}); // bloc simplement masqué si l'état n'est pas disponible
    return () => {
      cancelled = true;
    };
  }, [endpoint]);

  if (!status?.enabled) return null;

  const exportNow = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await api.post(endpoint);
      setStatus(res.data.export);
      setMessage({ type: 'ok', text: okText });
    } catch (err) {
      if (err.response?.data?.export) setStatus(err.response.data.export);
      setMessage({ type: 'error', text: errorMessage(err, "L'export a échoué") });
    } finally {
      setBusy(false);
    }
  };

  const last = status.last;
  return (
    <section className="sponsor-export" aria-labelledby={`${name}-export-title`}>
      <div className="sponsor-export-text">
        <h2 id={`${name}-export-title`}>{title}</h2>
        <p className="muted small">
          {intro} {status.hour} h dans{' '}
          {status.folderUrl ? (
            <a href={status.folderUrl} target="_blank" rel="noopener noreferrer">
              {folder}
            </a>
          ) : (
            fallback
          )}
          , avec {keeps} gardée {status.archiveDays} jours.{' '}
          {status.lastSuccessAt ? <>{done} {timeAgo(status.lastSuccessAt)}.</> : never}
        </p>
        {last?.status === 'error' && !message && (
          <p className="sponsor-export-error small" role="status">
            Dernier essai en échec ({timeAgo(last.startedAt)}) : {last.error}
          </p>
        )}
        {last?.status === 'ok' && last.warning && !message && <p className="sponsor-export-error small">{last.warning}</p>}
        {message && (
          <p className={message.type === 'ok' ? 'sponsor-export-ok small' : 'sponsor-export-error small'} role="status">
            {message.text}
          </p>
        )}
      </div>
      <div className="sponsor-export-actions">
        {links.map(
          ([key, label]) =>
            status[key] && (
              <a key={key} className="btn btn-light btn-sm" href={status[key]} target="_blank" rel="noopener noreferrer">
                {label}
              </a>
            )
        )}
        <button type="button" className="btn btn-outline btn-sm" onClick={exportNow} disabled={busy || status.running} aria-busy={busy}>
          {busy || status.running ? 'Export en cours…' : 'Exporter maintenant'}
        </button>
      </div>
    </section>
  );
}

export const SponsorExport = () => (
  <DriveExport
    name="sponsor"
    endpoint="/sponsoring/export"
    title="Export Google Sheets"
    intro="Mis à jour chaque jour à"
    folder="le dossier du Drive"
    fallback="le Drive"
    keeps="une copie datée par jour"
    done="Dernier export réussi"
    never="Aucun export réussi pour l’instant."
    okText="Export terminé : le Google Sheets est à jour."
    links={[['fileUrl', 'Ouvrir le Google Sheets']]}
  />
);

export const TreasuryExport = () => (
  <DriveExport
    name="treasury"
    endpoint="/tresorerie/export"
    title="Sauvegarde dans le Drive"
    intro="Trésorerie et notes de frais (sans IBAN) exportées chaque jour à"
    folder="Bureau › Trésorerie"
    fallback="le Drive du bureau"
    keeps="les justificatifs et une copie datée par jour"
    done="Dernière sauvegarde"
    never="Aucune sauvegarde réussie pour l’instant."
    okText="Export terminé : les Google Sheets sont à jour."
    links={[
      ['treasuryUrl', 'Trésorerie (Sheets)'],
      ['expensesUrl', 'Notes de frais (Sheets)'],
    ]}
  />
);
