import { useState } from 'react';
import { errorMessage } from '../api';
import { EXPENSE_STATUS_LABEL, fileToPayload, formatEuro, formatSize, openReceipt } from '../expensesConfig';
import { formatDate, timeAgo } from '../utils';
import { ReceiptPicker } from './ExpenseForm';

const EVENT_TEXT = {
  submitted: 'a déposé la note de frais',
  completed: 'a complété la note de frais',
  status: (e) => `l’a passée en « ${EXPENSE_STATUS_LABEL[e.status]} »`,
  message: 'a laissé un message',
  internal: 'note interne',
  expense: 'a enregistré le remboursement en trésorerie',
  edited: 'a modifié la note',
  iban_erased: 'IBAN effacé',
};

export function ExpenseStatusPill({ status }) {
  return <span className={`status-pill expense-status-${status}`}>{EXPENSE_STATUS_LABEL[status]}</span>;
}

/** Résumé, justificatifs et historique d'une note. filesBase : chemin d'API des justificatifs ; children : bloc IBAN etc. */
export default function ExpenseDetails({ report, filesBase, showSubmitter = false, children }) {
  return (
    <div className="expense-details">
      <dl className="order-facts">
        {showSubmitter && (
          <>
            <dt>Demandeur</dt>
            <dd>
              {report.submitter.name}
              {report.submitter.isExternal && <span className="expense-external"> externe</span>} ·{' '}
              <a href={`mailto:${report.submitter.email}`}>{report.submitter.email}</a>
            </dd>
          </>
        )}
        <dt>Montant</dt>
        <dd className="expense-amount">{formatEuro(report.amount)}</dd>
        <dt>Dépense du</dt>
        <dd>{formatDate(report.expenseDate)}</dd>
        {report.pole && (
          <>
            <dt>Pôle</dt>
            <dd>{report.pole.name}</dd>
          </>
        )}
        <dt>Remboursement</dt>
        <dd>
          {report.iban ? (
            <>
              <span className="expense-iban">{report.iban}</span> · {report.ibanHolder}
            </>
          ) : report.ibanErasedAt ? (
            <span className="muted">IBAN effacé le {formatDate(report.ibanErasedAt)}</span>
          ) : (
            <span className="muted">—</span>
          )}
        </dd>
      </dl>
      {children}
      {report.description && <p className="order-details">{report.description}</p>}
      <section className="expense-files" aria-labelledby={`expense-files-${report.id}`}>
        <h3 id={`expense-files-${report.id}`}>Justificatifs ({report.files.length})</h3>
        <ul>
          {report.files.map((f) => (
            <li key={f.id}>
              {f.archivedAt ? (
                <>
                  {f.driveUrl ? (
                    <a href={f.driveUrl} target="_blank" rel="noopener noreferrer">
                      {f.mime === 'application/pdf' ? '📄' : '🖼️'} {f.name}
                    </a>
                  ) : (
                    <span>
                      {f.mime === 'application/pdf' ? '📄' : '🖼️'} {f.name}
                    </span>
                  )}
                  <span className="muted small"> · archivé dans le Drive du bureau le {formatDate(f.archivedAt)}</span>
                </>
              ) : (
                <>
                  <button type="button" className="link-button" onClick={() => openReceipt(`${filesBase}/${f.id}`)}>
                    {f.mime === 'application/pdf' ? '📄' : '🖼️'} {f.name}
                  </button>
                  <span className="muted small"> {formatSize(f.size)}</span>
                  {f.driveUrl && (
                    <a className="small expense-drive-link" href={f.driveUrl} target="_blank" rel="noopener noreferrer">
                      {' '}
                      · copie dans le Drive
                    </a>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      </section>
      <ExpenseTimeline events={report.events} />
    </div>
  );
}

export function ExpenseTimeline({ events }) {
  if (!events.length) return null;
  return (
    <section className="order-timeline">
      <h3>Historique</h3>
      <ol>
        {events.map((e) => {
          const what = typeof EVENT_TEXT[e.kind] === 'function' ? EVENT_TEXT[e.kind](e) : EVENT_TEXT[e.kind] || 'a modifié la note';
          return (
            <li key={e.id} className={`${e.status ? `expense-status-${e.status}` : ''} ${e.internal ? 'is-internal' : ''}`}>
              <span className="order-timeline-dot" aria-hidden="true" />
              <div>
                <span>
                  {e.kind === 'iban_erased' ? what : (
                    <>
                      <strong>{e.author || 'Le bureau'}</strong> {what}
                    </>
                  )}
                  {e.internal && <span className="expense-internal-tag"> · visible par le bureau seulement</span>}
                </span>
                <time className="muted small" dateTime={e.date} title={new Date(e.date).toLocaleString('fr-FR')}>
                  {' '}
                  · {timeAgo(e.date)}
                </time>
                {e.note && <p className="order-timeline-note">{e.note}</p>}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** Complément demandé par le bureau (statut « À compléter ») : message et/ou nouveaux justificatifs. */
export function ExpenseComplete({ report, onSubmit }) {
  const [message, setMessage] = useState('');
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    if (!message.trim() && files.length === 0) return setError('Ajoute un message ou un justificatif');
    setBusy(true);
    setError('');
    try {
      await onSubmit({ message: message.trim() || null, files: await Promise.all(files.map(fileToPayload)) });
      setMessage('');
      setFiles([]);
    } catch (err) {
      setError(err.response ? errorMessage(err, 'Impossible d’envoyer le complément') : err.message);
    }
    setBusy(false);
  };
  return (
    <form className="form expense-complete" onSubmit={submit}>
      <h3>Compléter ma note de frais</h3>
      {report.statusMessage && (
        <p className="expense-request">
          <strong>Le bureau demande :</strong> {report.statusMessage}
        </p>
      )}
      <label>
        Réponse
        <textarea rows={3} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={1000} placeholder="Précisions demandées…" />
      </label>
      <ReceiptPicker files={files} onChange={setFiles} required={false} />
      {error && <div role="alert" className="alert alert-error">{error}</div>}
      <div className="modal-actions">
        <span className="spacer" />
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? 'Envoi…' : 'Envoyer au bureau'}
        </button>
      </div>
    </form>
  );
}

