import { useEffect, useState } from 'react';
import api, { errorMessage } from '../api';
import { timeAgo } from '../utils';

// Export quotidien de la trésorerie et des notes de frais vers le Drive du bureau : liens, dernier export, export immédiat
export default function TreasuryExport() {
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null); // { type: 'ok' | 'error', text }

  useEffect(() => {
    let cancelled = false;
    api
      .get('/tresorerie/export')
      .then((res) => !cancelled && setStatus(res.data))
      .catch(() => {}); // bloc masqué si l'état n'est pas disponible
    return () => {
      cancelled = true;
    };
  }, []);

  if (!status?.enabled) return null;

  const exportNow = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await api.post('/tresorerie/export');
      setStatus(res.data.export);
      setMessage({ type: 'ok', text: 'Export terminé : les Google Sheets sont à jour.' });
    } catch (err) {
      if (err.response?.data?.export) setStatus(err.response.data.export);
      setMessage({ type: 'error', text: errorMessage(err, "L'export a échoué") });
    } finally {
      setBusy(false);
    }
  };

  const last = status.last;
  return (
    <section className="sponsor-export" aria-labelledby="treasury-export-title">
      <div className="sponsor-export-text">
        <h2 id="treasury-export-title">Sauvegarde dans le Drive</h2>
        <p className="muted small">
          Trésorerie et notes de frais (sans IBAN) exportées chaque jour à {status.hour} h dans{' '}
          {status.folderUrl ? (
            <a href={status.folderUrl} target="_blank" rel="noopener noreferrer">
              Bureau › Trésorerie › S27
            </a>
          ) : (
            'le Drive du bureau'
          )}
          , avec les justificatifs et une copie datée par jour gardée {status.archiveDays} jours.{' '}
          {status.lastSuccessAt ? <>Dernière sauvegarde {timeAgo(status.lastSuccessAt)}.</> : <>Aucune sauvegarde réussie pour l’instant.</>}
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
        {status.treasuryUrl && (
          <a className="btn btn-light btn-sm" href={status.treasuryUrl} target="_blank" rel="noopener noreferrer">
            Trésorerie (Sheets)
          </a>
        )}
        {status.expensesUrl && (
          <a className="btn btn-light btn-sm" href={status.expensesUrl} target="_blank" rel="noopener noreferrer">
            Notes de frais (Sheets)
          </a>
        )}
        <button type="button" className="btn btn-outline btn-sm" onClick={exportNow} disabled={busy || status.running} aria-busy={busy}>
          {busy || status.running ? 'Export en cours…' : 'Exporter maintenant'}
        </button>
      </div>
    </section>
  );
}
