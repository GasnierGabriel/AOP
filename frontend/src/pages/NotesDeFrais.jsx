import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import api, { errorMessage } from '../api';
import { useConfirm } from '../components/ConfirmProvider';
import ExpenseDetails, { ExpenseComplete, ExpenseStatusPill } from '../components/ExpenseDetails';
import ExpenseForm from '../components/ExpenseForm';
import Modal from '../components/Modal';
import NotifyRecipientsDialog from '../components/NotifyRecipientsDialog';
import TreasuryOperationDialog from '../components/TreasuryOperationDialog';
import { EXPENSE_STATUSES, OPEN_EXPENSE_STATUSES, formatEuro } from '../expensesConfig';
import { formatDate } from '../utils';

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const sumOf = (list) => list.reduce((s, r) => s + Math.round(r.amount * 100), 0) / 100;

/* ---------- Bureau : traitement d'une note ---------- */

function BureauPanel({ report, onChanged, onExpense, onDelete }) {
  const [status, setStatus] = useState(report.status);
  const [message, setMessage] = useState('');
  const [internalNote, setInternalNote] = useState('');
  const [iban, setIban] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const confirm = useConfirm();
  const needsMessage = status !== report.status && ['needs_info', 'rejected'].includes(status);

  const showIban = async () => {
    try {
      const { data } = await api.get(`/notes-de-frais/${report.id}`, { params: { iban: 'complet' } });
      setIban(data.report.iban);
    } catch (err) {
      setError(errorMessage(err, 'Impossible d’afficher l’IBAN'));
    }
  };
  const copy = async (text) => {
    try {
      await navigator.clipboard.writeText(text.replace(/\s/g, ''));
    } catch {
      // copie refusée par le navigateur : l'IBAN reste affiché
    }
  };

  const save = async (e) => {
    e.preventDefault();
    if (needsMessage && !message.trim()) return setError(status === 'rejected' ? 'Indique le motif du refus' : 'Indique ce qu’il faut compléter');
    setBusy(true);
    setError('');
    try {
      const body = {};
      if (status !== report.status) body.status = status;
      if (message.trim()) body.message = message.trim();
      if (internalNote.trim()) body.internalNote = internalNote.trim();
      if (Object.keys(body).length === 0) {
        setBusy(false);
        return setError('Rien à enregistrer');
      }
      await onChanged(body);
      setMessage('');
      setInternalNote('');
    } catch (err) {
      setError(errorMessage(err, 'Impossible d’enregistrer'));
    }
    setBusy(false);
  };

  const remove = async () => {
    if (await confirm(`Supprimer définitivement la note de frais ${report.reference} (${report.submitter.name}) et ses justificatifs ?`, { confirmLabel: 'Supprimer', danger: true })) {
      onDelete();
    }
  };

  return (
    <>
      {report.iban && (
        <div className="expense-iban-box">
          {iban ? (
            <>
              <code>{iban}</code>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => copy(iban)}>
                Copier
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-outline btn-sm" onClick={showIban}>
              Afficher l’IBAN complet (pour le virement)
            </button>
          )}
        </div>
      )}
      <form className="form expense-bureau-form" onSubmit={save}>
        <div className="form-grid">
          <label>
            Statut
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              {EXPENSE_STATUSES.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <span className="field-hint muted small expense-status-hint">{EXPENSE_STATUSES.find((s) => s.key === status)?.hint}</span>
          <label className="span-2">
            {needsMessage ? (status === 'rejected' ? 'Motif du refus (envoyé au demandeur)' : 'Ce qu’il faut compléter (envoyé au demandeur)') : 'Message au demandeur (facultatif, envoyé par mail)'}
            <textarea rows={2} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={1000} required={needsMessage} />
          </label>
          <label className="span-2">
            Note interne (bureau seulement)
            <textarea rows={2} value={internalNote} onChange={(e) => setInternalNote(e.target.value)} maxLength={1000} placeholder="Ex : virement fait le 12/12 depuis le compte courant" />
          </label>
        </div>
        {['approved', 'paid'].includes(report.status) &&
          (report.treasuryOperationId ? (
            <p className="order-expense small">✓ Remboursement enregistré en trésorerie</p>
          ) : (
            <div className="order-expense">
              <span className="small">Le remboursement n’est pas encore en trésorerie.</span>
              <button type="button" className="btn btn-outline btn-sm" onClick={onExpense}>
                Enregistrer la dépense
              </button>
            </div>
          ))}
        {error && <div role="alert" className="alert alert-error">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn btn-danger" onClick={remove} disabled={busy}>
            Supprimer
          </button>
          <span className="spacer" />
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Enregistrement…' : 'Enregistrer'}
          </button>
        </div>
      </form>
    </>
  );
}

/* ---------- Page ---------- */

export default function NotesDeFrais({ session, onSessionChange }) {
  const isBureau = Boolean(session?.user.isBureau);
  const [params, setParams] = useSearchParams();
  const view = isBureau && params.get('vue') !== 'mes' ? 'bureau' : 'mes';
  const statusFilter = params.get('statut') || 'open';
  const search = params.get('q') || '';
  const [mine, setMine] = useState(null);
  const [all, setAll] = useState(null);
  const [poles, setPoles] = useState([]);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(params.get('nouvelle') === '1');
  const [openId, setOpenId] = useState(Number(params.get('note')) || null);
  const [expense, setExpense] = useState(null); // { report, treasury }
  const [copied, setCopied] = useState(false);
  const [notifyOpen, setNotifyOpen] = useState(false); // bureau : qui prévenir des nouvelles notes

  const updateParams = (changes) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null || value === '' || value === undefined) next.delete(key);
      else next.set(key, value);
    }
    setParams(next, { replace: true });
  };

  const load = useCallback(async () => {
    try {
      const requests = [api.get('/notes-de-frais/mes-notes')];
      if (isBureau) requests.push(api.get('/notes-de-frais'));
      const [m, a] = await Promise.all(requests);
      setMine(m.data.reports);
      setPoles(m.data.poles);
      if (a) setAll(a.data.reports);
    } catch (err) {
      setError(errorMessage(err, 'Impossible de charger les notes de frais'));
    }
  }, [isBureau]);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    if (params.get('nouvelle') || params.get('note')) updateParams({ nouvelle: null, note: null });
  }, []);

  if (error) return <div role="alert" className="alert alert-error">{error}</div>;
  if (!mine || (isBureau && !all)) return <p className="muted">Chargement…</p>;

  const list = view === 'bureau' ? all : mine;
  const open = openId ? (all || []).find((r) => r.id === openId) || mine.find((r) => r.id === openId) : null;
  const counts = { open: 0, all: list.length };
  for (const r of list) {
    counts[r.status] = (counts[r.status] || 0) + 1;
    if (OPEN_EXPENSE_STATUSES.includes(r.status)) counts.open += 1;
  }
  const q = norm(search.trim());
  const visible = list.filter((r) => {
    if (statusFilter === 'open' && !OPEN_EXPENSE_STATUSES.includes(r.status)) return false;
    if (!['open', 'all'].includes(statusFilter) && r.status !== statusFilter) return false;
    if (q && !norm(`${r.reference} ${r.title} ${r.submitter.name} ${r.submitter.email} ${r.description}`).includes(q)) return false;
    return true;
  });
  const publicUrl = `${window.location.origin}/note-de-frais`;

  const afterChange = async () => {
    await load();
    onSessionChange?.();
  };
  const patch = async (body) => {
    await api.patch(`/notes-de-frais/${open.id}`, body);
    await afterChange();
  };
  const remove = async () => {
    try {
      await api.delete(`/notes-de-frais/${open.id}`);
      setOpenId(null);
      await afterChange();
    } catch (err) {
      window.alert(errorMessage(err, 'Impossible de supprimer la note de frais'));
    }
  };
  const openExpense = async () => {
    try {
      const { data: treasury } = await api.get('/tresorerie');
      if (!treasury.accounts.some((a) => !a.archived)) return window.alert('Crée d’abord un compte dans Trésorerie › Comptes.');
      setExpense({ report: open, treasury });
    } catch (err) {
      window.alert(errorMessage(err, 'Impossible de charger la trésorerie'));
    }
  };
  const saveExpense = async (body) => {
    const { data: res } = await api.post('/tresorerie/operations', body);
    await api.patch(`/notes-de-frais/${expense.report.id}`, { treasuryOperationId: res.operation.id });
    setExpense(null);
    await afterChange();
  };

  return (
    <div className="notes-de-frais">
      <div className="page-header">
        <div>
          <h1>Notes de frais</h1>
          <p className="muted">{view === 'bureau' ? 'Toutes les notes de frais · bureau' : 'Tes demandes de remboursement et leur suivi'}</p>
        </div>
        <div className="wiki-header-actions">
          {isBureau && view === 'bureau' && (
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setNotifyOpen(true)} title="Qui reçoit un mail à chaque nouvelle note de frais">
              Notifications
            </button>
          )}
          {isBureau && (
            <div className="view-switch" role="group" aria-label="Affichage">
              <button type="button" className={view === 'bureau' ? 'is-active' : ''} aria-pressed={view === 'bureau'} onClick={() => updateParams({ vue: null, statut: null })}>
                Toutes
              </button>
              <button type="button" className={view === 'mes' ? 'is-active' : ''} aria-pressed={view === 'mes'} onClick={() => updateParams({ vue: 'mes', statut: null })}>
                Les miennes
              </button>
            </div>
          )}
          <button type="button" className="btn btn-light" onClick={() => setCreating(true)}>
            + Nouvelle note de frais
          </button>
        </div>
      </div>

      {view === 'bureau' && (
        <>
          <div className="sponsor-kpis">
            <button type="button" className={`kpi kpi-button ${counts.submitted ? 'kpi-warn' : ''} ${statusFilter === 'submitted' ? 'is-active' : ''}`} onClick={() => updateParams({ statut: statusFilter === 'submitted' ? null : 'submitted' })} aria-pressed={statusFilter === 'submitted'}>
              <span className="kpi-label">À prendre en main</span>
              <strong className="kpi-value">{counts.submitted || 0}</strong>
              <span className="kpi-sub">déposées ou complétées</span>
            </button>
            <div className="kpi">
              <span className="kpi-label">À rembourser</span>
              <strong className="kpi-value">{formatEuro(sumOf(all.filter((r) => r.status === 'approved')))}</strong>
              <span className="kpi-sub">{counts.approved || 0} note(s) validée(s)</span>
            </div>
            <div className="kpi">
              <span className="kpi-label">En cours de vérification</span>
              <strong className="kpi-value">{formatEuro(sumOf(all.filter((r) => ['submitted', 'reviewing', 'needs_info'].includes(r.status))))}</strong>
              <span className="kpi-sub">dont {counts.needs_info || 0} à compléter</span>
            </div>
            <div className="kpi">
              <span className="kpi-label">Remboursé</span>
              <strong className="kpi-value">{formatEuro(sumOf(all.filter((r) => r.status === 'paid')))}</strong>
              <span className="kpi-sub">{counts.paid || 0} note(s)</span>
            </div>
          </div>
          <div className="expense-share">
            <span>
              Lien à donner aux personnes extérieures (sans compte) pour déposer une note de frais : <a href={publicUrl}>{publicUrl.replace(/^https?:\/\//, '')}</a>
            </span>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(publicUrl);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                } catch {
                  setCopied(false);
                }
              }}
            >
              {copied ? 'Copié ✓' : 'Copier le lien'}
            </button>
          </div>
        </>
      )}

      <div className="filters">
        <button type="button" className={`filter ${statusFilter === 'open' ? 'filter-active' : ''}`} onClick={() => updateParams({ statut: null })} aria-pressed={statusFilter === 'open'}>
          En cours <span className="filter-count">{counts.open}</span>
        </button>
        {EXPENSE_STATUSES.map((s) => (
          <button key={s.key} type="button" className={`filter ${statusFilter === s.key ? 'filter-active' : ''}`} onClick={() => updateParams({ statut: s.key })} aria-pressed={statusFilter === s.key} title={s.hint}>
            <span className={`status-dot expense-status-${s.key}`} aria-hidden="true" />
            {s.label} <span className="filter-count">{counts[s.key] || 0}</span>
          </button>
        ))}
        <button type="button" className={`filter ${statusFilter === 'all' ? 'filter-active' : ''}`} onClick={() => updateParams({ statut: 'all' })} aria-pressed={statusFilter === 'all'}>
          Toutes <span className="filter-count">{counts.all}</span>
        </button>
      </div>
      <div className="results-bar">
        <span className="muted" role="status">
          {visible.length} note{visible.length > 1 ? 's' : ''} de frais{visible.length > 0 && ` · ${formatEuro(sumOf(visible))}`}
        </span>
        <div className="results-actions">
          <input type="search" className="search search-sm" placeholder="Rechercher…" value={search} onChange={(e) => updateParams({ q: e.target.value })} aria-label="Rechercher une note de frais" />
        </div>
      </div>

      {list.length === 0 ? (
        <div className="card empty-state">
          <h2>{view === 'bureau' ? 'Aucune note de frais pour l’instant' : 'Aucune note de frais'}</h2>
          <p className="muted">Tu as avancé des frais pour l’asso ? Dépose ta note avec les justificatifs : tu suivras son remboursement ici et par mail.</p>
          <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
            + Nouvelle note de frais
          </button>
        </div>
      ) : visible.length === 0 ? (
        <p className="muted empty-state">Aucune note de frais ne correspond.</p>
      ) : (
        <div className="card directory">
          <table className="directory-table expense-table">
            <caption className="sr-only">Notes de frais ({visible.length})</caption>
            <thead>
              <tr>
                <th scope="col">Note</th>
                {view === 'bureau' && <th scope="col" className="col-requester">Demandeur</th>}
                <th scope="col" className="col-amount">Montant</th>
                <th scope="col">Statut</th>
                <th scope="col" className="col-date">Déposée le</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => (
                <tr key={r.id} className="member-row" onClick={() => setOpenId(r.id)}>
                  <td className="col-name">
                    <strong className="order-title">{r.title}</strong>
                    <span className="muted small order-sub">
                      {r.reference} · dépense du {formatDate(r.expenseDate)}
                      {r.pole && ` · ${r.pole.name}`} · {r.files.length} justificatif{r.files.length > 1 ? 's' : ''}
                    </span>
                  </td>
                  {view === 'bureau' && (
                    <td className="col-requester">
                      {r.submitter.name}
                      {r.submitter.isExternal && <span className="expense-external"> externe</span>}
                    </td>
                  )}
                  <td className="col-amount">{formatEuro(r.amount)}</td>
                  <td className="col-status">
                    <ExpenseStatusPill status={r.status} />
                  </td>
                  <td className="col-date small muted">{formatDate(r.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {creating && (
        <Modal onClose={() => setCreating(false)} className="modal-wide" labelledBy="expense-new-title">
          <h2 id="expense-new-title">Nouvelle note de frais</h2>
          <p className="muted small">
            Envoyée au nom de {session?.user.fullName} ({session?.user.email}) : un mail de confirmation puis un mail à chaque étape te seront envoyés.
          </p>
          <ExpenseForm
            poles={poles}
            onSubmit={async (body) => {
              await api.post('/notes-de-frais', body);
              setCreating(false);
              updateParams({ vue: isBureau ? 'mes' : null, statut: null });
              await afterChange();
            }}
            onCancel={() => setCreating(false)}
          />
        </Modal>
      )}

      {open && !expense && (
        <Modal onClose={() => setOpenId(null)} className="modal-wide" labelledBy="expense-dialog-title">
          <p className="muted small expense-ref">
            {open.reference} · déposée le {formatDate(open.createdAt)}
          </p>
          <h2 id="expense-dialog-title">{open.title}</h2>
          <p className="expense-status-line">
            <ExpenseStatusPill status={open.status} />
            {open.statusMessage && <span className="muted small"> {open.statusMessage}</span>}
          </p>
          {isBureau && view === 'bureau' ? (
            <>
              <ExpenseDetails report={open} filesBase={`/notes-de-frais/${open.id}/fichiers`} showSubmitter />
              <BureauPanel key={`${open.id}-${open.status}-${open.updatedAt}`} report={open} onChanged={patch} onExpense={openExpense} onDelete={remove} />
            </>
          ) : (
            <>
              {open.status === 'needs_info' && open.submitter.userId === session?.user.id && (
                <ExpenseComplete
                  report={open}
                  onSubmit={async (body) => {
                    await api.post(`/notes-de-frais/${open.id}/completer`, body);
                    await afterChange();
                  }}
                />
              )}
              <ExpenseDetails report={open} filesBase={`/notes-de-frais/${open.id}/fichiers`} />
              <div className="modal-actions">
                <span className="spacer" />
                <button type="button" className="btn btn-primary" onClick={() => setOpenId(null)}>
                  Fermer
                </button>
              </div>
            </>
          )}
        </Modal>
      )}

      {notifyOpen && (
        <NotifyRecipientsDialog endpoint="/notes-de-frais" what="note de frais déposée ou complétée" bureauOnly onClose={() => setNotifyOpen(false)} />
      )}
      {expense && (
        <TreasuryOperationDialog
          title="Remboursement de la note de frais"
          operation={null}
          accounts={expense.treasury.accounts}
          categories={expense.treasury.categories}
          poles={expense.treasury.poles}
          sponsors={expense.treasury.sponsors}
          defaults={{
            direction: 'out',
            accountId: expense.treasury.accounts.filter((a) => !a.archived).length === 1 ? expense.treasury.accounts.find((a) => !a.archived).id : '',
            label: `Note de frais ${expense.report.reference} – ${expense.report.submitter.name}`,
            amount: expense.report.amount,
            poleId: expense.report.pole?.id ?? '',
            notes: expense.report.title,
          }}
          onSave={saveExpense}
          onClose={() => setExpense(null)}
        />
      )}
    </div>
  );
}
