import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import api, { errorMessage } from '../api';
import ExpenseDetails, { ExpenseComplete, ExpenseStatusPill } from '../components/ExpenseDetails';
import { EXPENSE_STATUSES } from '../expensesConfig';
import { formatDate } from '../utils';

// Étapes affichées au demandeur (« À compléter » et « Refusée » s'intercalent seulement si besoin)
const STEPS = ['submitted', 'reviewing', 'approved', 'paid'];

function Progress({ status }) {
  const current = status === 'needs_info' ? 1 : STEPS.indexOf(status);
  return (
    <ol className="expense-steps" aria-label="Avancement">
      {STEPS.map((key, i) => {
        const label = EXPENSE_STATUSES.find((s) => s.key === key).label;
        const state =
          status === 'rejected' ? (i === 0 ? 'done' : '') : status === 'paid' || i < current ? 'done' : i === current ? 'current' : '';
        return (
          <li key={key} className={state ? `is-${state}` : ''} aria-current={state === 'current' ? 'step' : undefined}>
            {label}
          </li>
        );
      })}
    </ol>
  );
}

// Suivi d'une note de frais par le lien secret reçu par mail (personnes extérieures et membres)
export default function NoteDeFraisSuivi() {
  const { token } = useParams();
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .get(`/notes-de-frais/suivi/${encodeURIComponent(token)}`)
      .then((res) => setReport(res.data.report))
      .catch((err) => setError(errorMessage(err, 'Lien de suivi invalide')));
  }, [token]);

  if (error) {
    return (
      <div className="card auth-card expense-public-card">
        <h1>Suivi de note de frais</h1>
        <div role="alert" className="alert alert-error">{error}</div>
        <p className="muted small">Vérifie que tu as copié le lien du mail en entier, ou réponds au mail de confirmation pour contacter le bureau.</p>
      </div>
    );
  }
  if (!report) return <p className="muted loading" role="status">Chargement…</p>;

  return (
    <div className="card auth-card expense-public-card">
      <p className="muted small expense-ref">
        {report.reference} · déposée le {formatDate(report.createdAt)}
      </p>
      <h1>{report.title}</h1>
      <p className="expense-status-line">
        <ExpenseStatusPill status={report.status} />
      </p>
      {report.status !== 'rejected' ? <Progress status={report.status} /> : null}
      {report.statusMessage && report.status !== 'needs_info' && (
        <p className="expense-request">
          <strong>Message du bureau :</strong> {report.statusMessage}
        </p>
      )}
      {report.status === 'needs_info' && (
        <ExpenseComplete
          report={report}
          onSubmit={async (body) => setReport((await api.post(`/notes-de-frais/suivi/${encodeURIComponent(token)}/completer`, body)).data.report)}
        />
      )}
      <ExpenseDetails report={report} filesBase={`/notes-de-frais/suivi/${encodeURIComponent(token)}/fichiers`} />
    </div>
  );
}
