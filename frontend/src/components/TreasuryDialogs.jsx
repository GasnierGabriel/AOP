import { useEffect, useState } from 'react';
import api, { errorMessage } from '../api';
import { CATEGORY_KIND_LABEL, formatMoney, parseAmountInput } from '../treasuryConfig';
import { formatDate, timeAgo } from '../utils';
import Modal from './Modal';
import { useConfirm } from './ConfirmProvider';

const today = () => new Date().toLocaleDateString('sv-SE');

// Montant signé saisi pour un solde de départ (« -120,50 » accepté) → nombre, ou null
function parseSigned(value) {
  const s = String(value ?? '').trim();
  const negative = /^[-−]/.test(s);
  const n = parseAmountInput(s.replace(/^[-−+]/, ''));
  if (n === null) return /^[-−+]?\s*0+([.,]0+)?$/.test(s.replace(/[\s€]/g, '')) ? 0 : null;
  return negative ? -n : n;
}

function useRun() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (action, fallback) => {
    setBusy(true);
    setError('');
    try {
      await action();
      setBusy(false);
      return true;
    } catch (err) {
      setError(errorMessage(err, fallback));
      setBusy(false);
      return false;
    }
  };
  return { busy, error, setError, run };
}

/* ---------- Virement entre deux comptes de l'asso ---------- */

export function TreasuryTransferDialog({ accounts, onSaved, onClose }) {
  const active = accounts.filter((a) => !a.archived);
  const [form, setForm] = useState({ from: active[0]?.id ?? '', to: active[1]?.id ?? '', amount: '', date: today(), label: '' });
  const { busy, error, setError, run } = useRun();
  const update = (field) => (e) => setForm((prev) => ({ ...prev, [field]: e.target.value }));

  const submit = (e) => {
    e.preventDefault();
    const amount = parseAmountInput(form.amount);
    if (amount === null) return setError('Montant invalide : nombre positif, deux décimales au plus');
    if (String(form.from) === String(form.to)) return setError('Choisis deux comptes différents');
    run(async () => {
      await api.post('/tresorerie/virements', {
        fromAccountId: Number(form.from),
        toAccountId: Number(form.to),
        amount,
        date: form.date,
        label: form.label.trim() || undefined,
      });
      onSaved();
    }, "Impossible d'enregistrer le virement");
  };

  return (
    <Modal onClose={onClose} busy={busy} labelledBy="treasury-transfer-title">
      <h2 id="treasury-transfer-title">Virement entre comptes</h2>
      <p className="muted small">Une sortie sur le premier compte et une entrée sur le second, liées : elles ne comptent ni dans les dépenses ni dans les recettes.</p>
      <form className="form" onSubmit={submit}>
        <div className="form-grid">
          <label>
            Depuis
            <select value={form.from} onChange={update('from')} required>
              {active.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Vers
            <select value={form.to} onChange={update('to')} required>
              {active.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Montant (€)
            <input value={form.amount} onChange={update('amount')} inputMode="decimal" placeholder="0,00" required data-autofocus />
          </label>
          <label>
            Date
            <input type="date" value={form.date} onChange={update('date')} required />
          </label>
          <label className="span-2">
            Libellé (facultatif)
            <input value={form.label} onChange={update('label')} maxLength={300} placeholder="Virement entre comptes" />
          </label>
        </div>
        {error && <div role="alert" className="alert alert-error">{error}</div>}
        <div className="modal-actions">
          <span className="spacer" />
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
            Annuler
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Enregistrer le virement
          </button>
        </div>
      </form>
    </Modal>
  );
}

/* ---------- Comptes bancaires ---------- */

const EMPTY_ACCOUNT = { name: '', bank: '', openingBalance: '', openingDate: today() };

export function TreasuryAccountsDialog({ accounts, onChanged, onClose }) {
  const [editing, setEditing] = useState(accounts.length === 0 ? { ...EMPTY_ACCOUNT } : null); // { id?, name, bank, openingBalance, openingDate }
  const { busy, error, setError, run } = useRun();
  const confirm = useConfirm();
  const update = (field) => (e) => setEditing((prev) => ({ ...prev, [field]: e.target.value }));

  const save = (e) => {
    e.preventDefault();
    const openingBalance = parseSigned(editing.openingBalance === '' ? '0' : editing.openingBalance);
    if (openingBalance === null) return setError('Solde de départ invalide (ex : 8 250,40 ; négatif si découvert)');
    const body = { name: editing.name, bank: editing.bank || null, openingBalance, openingDate: editing.openingDate };
    run(async () => {
      if (editing.id) await api.patch(`/tresorerie/comptes/${editing.id}`, body);
      else await api.post('/tresorerie/comptes', body);
      setEditing(null);
      await onChanged();
    }, "Impossible d'enregistrer le compte");
  };

  const toggleArchive = (a) =>
    run(async () => {
      await api.patch(`/tresorerie/comptes/${a.id}`, { archived: !a.archived });
      await onChanged();
    }, 'Impossible de modifier le compte');

  const remove = async (a) => {
    if (!(await confirm(`Supprimer le compte « ${a.name} » ? Il n'a aucune opération.`, { confirmLabel: 'Supprimer', danger: true }))) return;
    run(async () => {
      await api.delete(`/tresorerie/comptes/${a.id}`);
      await onChanged();
    }, 'Impossible de supprimer le compte');
  };

  return (
    <Modal onClose={onClose} busy={busy} className="modal-wide" labelledBy="treasury-accounts-title">
      <h2 id="treasury-accounts-title">Comptes bancaires</h2>
      {accounts.length > 0 && (
        <ul className="treasury-settings-list">
          {accounts.map((a) => (
            <li key={a.id} className={a.archived ? 'is-archived' : ''}>
              <div className="treasury-settings-main">
                <strong>{a.name}</strong>
                <span className="muted small">
                  {[a.bank, `départ ${formatMoney(a.openingBalance)} au ${formatDate(a.openingDate)}`, `${a.operationCount} opération${a.operationCount > 1 ? 's' : ''}`]
                    .filter(Boolean)
                    .join(' · ')}
                  {a.archived && ' · archivé'}
                </span>
              </div>
              <span className="treasury-settings-value">{formatMoney(a.balance)}</span>
              <div className="treasury-settings-actions">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() =>
                    setEditing({ id: a.id, name: a.name, bank: a.bank, openingBalance: String(a.openingBalance).replace('.', ','), openingDate: a.openingDate })
                  }
                  disabled={busy}
                >
                  Modifier
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => toggleArchive(a)} disabled={busy}>
                  {a.archived ? 'Réactiver' : 'Archiver'}
                </button>
                {a.operationCount === 0 && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => remove(a)} disabled={busy}>
                    Supprimer
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {editing ? (
        <form className="form treasury-settings-form" onSubmit={save}>
          <h3>{editing.id ? `Modifier « ${editing.name} »` : 'Nouveau compte'}</h3>
          <div className="form-grid">
            <label>
              Nom
              <input value={editing.name} onChange={update('name')} maxLength={100} required placeholder="Compte courant, Livret A…" data-autofocus />
            </label>
            <label>
              Banque (facultatif)
              <input value={editing.bank} onChange={update('bank')} maxLength={100} />
            </label>
            <label>
              Solde de départ (€)
              <input value={editing.openingBalance} onChange={update('openingBalance')} inputMode="decimal" placeholder="0,00" />
            </label>
            <label>
              Au (date du solde)
              <input type="date" value={editing.openingDate} onChange={update('openingDate')} required />
            </label>
          </div>
          <p className="field-hint muted small">
            Le solde de départ est celui du relevé bancaire au début de ce jour-là ; les opérations de cette date et après s’y ajoutent.
          </p>
          {error && <div role="alert" className="alert alert-error">{error}</div>}
          <div className="modal-actions">
            <span className="spacer" />
            {accounts.length > 0 && (
              <button type="button" className="btn btn-ghost" onClick={() => setEditing(null)} disabled={busy}>
                Annuler
              </button>
            )}
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {editing.id ? 'Enregistrer' : 'Créer le compte'}
            </button>
          </div>
        </form>
      ) : (
        <>
          {error && <div role="alert" className="alert alert-error">{error}</div>}
          <div className="modal-actions">
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditing({ ...EMPTY_ACCOUNT })}>
              + Nouveau compte
            </button>
            <span className="spacer" />
            <button type="button" className="btn btn-primary" onClick={onClose}>
              Fermer
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}

/* ---------- Catégories ---------- */

export function TreasuryCategoriesDialog({ categories, operations, onChanged, onClose }) {
  const [draft, setDraft] = useState({ name: '', kind: 'out', color: '#99aab5' });
  const { busy, error, run } = useRun();
  const confirm = useConfirm();
  const usage = (id) => operations.filter((o) => o.categoryId === id).length;

  const add = (e) => {
    e.preventDefault();
    run(async () => {
      await api.post('/tresorerie/categories', draft);
      setDraft({ name: '', kind: draft.kind, color: '#99aab5' });
      await onChanged();
    }, 'Impossible de créer la catégorie');
  };
  const change = (c, changes) =>
    run(async () => {
      await api.patch(`/tresorerie/categories/${c.id}`, changes);
      await onChanged();
    }, 'Impossible de modifier la catégorie');
  const rename = (c) => (e) => {
    const name = e.target.value.trim();
    if (name && name !== c.name) change(c, { name });
    else e.target.value = c.name;
  };
  const remove = async (c) => {
    const n = usage(c.id);
    const message = n
      ? `Supprimer la catégorie « ${c.name} » ? Ses ${n} opération${n > 1 ? 's' : ''} deviendront « sans catégorie ».`
      : `Supprimer la catégorie « ${c.name} » ?`;
    if (await confirm(message, { confirmLabel: 'Supprimer', danger: true })) {
      run(async () => {
        await api.delete(`/tresorerie/categories/${c.id}`);
        await onChanged();
      }, 'Impossible de supprimer la catégorie');
    }
  };

  return (
    <Modal onClose={onClose} busy={busy} className="modal-wide" labelledBy="treasury-categories-title">
      <h2 id="treasury-categories-title">Catégories</h2>
      <ul className="treasury-settings-list treasury-category-list">
        {categories.map((c) => (
          <li key={c.id}>
            <input type="color" value={c.color || '#99aab5'} onChange={(e) => change(c, { color: e.target.value })} aria-label={`Couleur de ${c.name}`} />
            <input className="treasury-category-name" defaultValue={c.name} onBlur={rename(c)} maxLength={80} aria-label="Nom de la catégorie" />
            <select value={c.kind} onChange={(e) => change(c, { kind: e.target.value })} aria-label={`Type de ${c.name}`}>
              {Object.entries(CATEGORY_KIND_LABEL).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
            <span className="muted small treasury-category-usage">{usage(c.id)} op.</span>
            <button type="button" className="icon-btn icon-btn-danger" onClick={() => remove(c)} aria-label={`Supprimer ${c.name}`} title="Supprimer" disabled={busy}>
              ×
            </button>
          </li>
        ))}
      </ul>
      <form className="treasury-category-add" onSubmit={add}>
        <input type="color" value={draft.color} onChange={(e) => setDraft({ ...draft, color: e.target.value })} aria-label="Couleur" />
        <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} maxLength={80} placeholder="Nouvelle catégorie" required aria-label="Nom" />
        <select value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value })} aria-label="Type">
          {Object.entries(CATEGORY_KIND_LABEL).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
        <button type="submit" className="btn btn-outline btn-sm" disabled={busy}>
          Ajouter
        </button>
      </form>
      {error && <div role="alert" className="alert alert-error">{error}</div>}
      <div className="modal-actions">
        <span className="spacer" />
        <button type="button" className="btn btn-primary" onClick={onClose}>
          Fermer
        </button>
      </div>
    </Modal>
  );
}

/* ---------- Historique des modifications ---------- */

export function TreasuryHistoryDialog({ onClose }) {
  const [log, setLog] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api
      .get('/tresorerie/historique', { params: { limite: 100 } })
      .then((res) => setLog(res.data.log))
      .catch((err) => setError(errorMessage(err, "Impossible de charger l'historique")));
  }, []);

  return (
    <Modal onClose={onClose} className="modal-wide" labelledBy="treasury-history-title">
      <h2 id="treasury-history-title">Historique des modifications</h2>
      {error && <div role="alert" className="alert alert-error">{error}</div>}
      {!log && !error && <p className="muted">Chargement…</p>}
      {log && log.length === 0 && <p className="muted">Aucune modification pour l’instant.</p>}
      {log && log.length > 0 && (
        <ol className="treasury-history">
          {log.map((l) => (
            <li key={l.id}>
              <span className="treasury-history-summary">{l.summary}</span>
              <span className="muted small">
                {l.author || 'Membre supprimé'}
                {l.viaAssistant && ' (via son assistant IA)'} · <time dateTime={l.date} title={new Date(l.date).toLocaleString('fr-FR')}>{timeAgo(l.date)}</time>
              </span>
            </li>
          ))}
        </ol>
      )}
      <div className="modal-actions">
        <span className="spacer" />
        <button type="button" className="btn btn-primary" onClick={onClose}>
          Fermer
        </button>
      </div>
    </Modal>
  );
}
