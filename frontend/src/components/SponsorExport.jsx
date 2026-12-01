import { useEffect, useState } from 'react';
import api, { errorMessage } from '../api';
import { timeAgo } from '../utils';

// Export quotidien du sponsoring vers un Google Sheets du Drive : lien du fichier, dernier export, export immédiat
export default function SponsorExport() {
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null); // { type: 'ok' | 'error', text }

  useEffect(() => {
    let cancelled = false;
    api
      .get('/sponsoring/export')
      .then((res) => !cancelled && setStatus(res.data))
      .catch(() => {}); // bloc simplement masqué si l'état n'est pas disponible
    return () => {
      cancelled = true;
    };
  }, []);

  if (!status?.enabled) return null;

  const exportNow = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await api.post('/sponsoring/export');
      setStatus(res.data.export);
      setMessage({ type: 'ok', text: 'Export terminé : le Google Sheets est à jour.' });
    } catch (err) {
      if (err.response?.data?.export) setStatus(err.response.data.export);
      setMessage({ type: 'error', text: errorMessage(err, "L'export a échoué") });
    } finally {
      setBusy(false);
    }
  };

  const last = status.last;
  const failed = last?.status === 'error';

  return (
    <section className="sponsor-export" aria-labelledby="sponsor-export-title">
      <div className="sponsor-export-text">
        <h2 id="sponsor-export-title">Export Google Sheets</h2>
        <p className="muted small">
          Mis à jour chaque jour à {status.hour} h dans{' '}
          {status.folderUrl ? (
            <a href={status.folderUrl} target="_blank" rel="noopener noreferrer">
              le dossier du Drive
            </a>
          ) : (
            'le Drive'
          )}
          , avec une copie datée par jour gardée {status.archiveDays} jours.{' '}
          {status.lastSuccessAt ? <>Dernier export réussi {timeAgo(status.lastSuccessAt)}.</> : <>Aucun export réussi pour l’instant.</>}
        </p>
        {failed && !message && (
          <p className="sponsor-export-error small" role="status">
            Dernier essai en échec ({timeAgo(last.startedAt)}) : {last.error}
          </p>
        )}
        {message && (
          <p className={message.type === 'ok' ? 'sponsor-export-ok small' : 'sponsor-export-error small'} role="status">
            {message.text}
          </p>
        )}
      </div>
      <div className="sponsor-export-actions">
        {status.fileUrl && (
          <a className="btn btn-light btn-sm" href={status.fileUrl} target="_blank" rel="noopener noreferrer">
            Ouvrir le Google Sheets
          </a>
        )}
        <button type="button" className="btn btn-outline btn-sm" onClick={exportNow} disabled={busy || status.running} aria-busy={busy}>
          {busy || status.running ? 'Export en cours…' : 'Exporter maintenant'}
        </button>
      </div>
    </section>
  );
}
