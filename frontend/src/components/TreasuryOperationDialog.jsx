import { useState } from 'react';
import { errorMessage } from '../api';
import { formatSigned, parseAmountInput } from '../treasuryConfig';
import { formatDate } from '../utils';
import Modal from './Modal';
import { useConfirm } from './ConfirmProvider';

const today = () => new Date().toLocaleDateString('sv-SE'); // AAAA-MM-JJ, fuseau local

// Nouvelle opération : valeurs proposées par defaults (ex : dépense d'une commande), modifiables avant l'ajout
const fromOperation = (o, defaults) => ({
  accountId: o?.accountId ?? defaults.accountId ?? '',
  date: o?.date || defaults.date || today(),
  label: o?.label || defaults.label || '',
  direction: o ? (o.amount > 0 ? 'in' : 'out') : defaults.direction || 'out',
  amount: o ? String(Math.abs(o.amount)).replace('.', ',') : defaults.amount ? String(defaults.amount).replace('.', ',') : '',
  categoryId: o?.categoryId ?? defaults.categoryId ?? '',
  poleId: o?.poleId ?? defaults.poleId ?? '',
  sponsorId: o?.sponsorId ?? '',
  reconciled: Boolean(o?.reconciled),
  notes: o?.notes || defaults.notes || '',
});

/**
 * Ajout / modification d'une opération. Le sens (entrée ou sortie) est choisi à part : le montant saisi est toujours positif.
 * Pour un virement entre comptes, compte et rattachements sont fixes.
 */
export default function TreasuryOperationDialog({ operation, accounts, categories, poles, sponsors, defaults = {}, title, onSave, onDelete, onClose }) {
  const isEdit = Boolean(operation?.id);
  const isTransfer = Boolean(operation?.transferGroup);
  const [form, setForm] = useState(() => fromOperation(operation, defaults));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const confirm = useConfirm();
  const activeAccounts = accounts.filter((a) => !a.archived || a.id === operation?.accountId);
  const update = (field) => (e) => setForm((prev) => ({ ...prev, [field]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  // Catégories proposées selon le sens (une catégorie « entrées et sorties » l'est toujours)
  const shownCategories = categories.filter((c) => c.kind === 'both' || c.kind === form.direction || c.id === Number(form.categoryId));
  const amount = parseAmountInput(form.amount);

  const run = async (action, fallback) => {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err, fallback));
      setBusy(false);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!form.accountId) return setError('Choisis le compte');
    if (amount === null) return setError('Montant invalide : nombre positif, deux décimales au plus (ex : 120,50)');
    const signed = form.direction === 'out' ? -amount : amount;
    const body = {
      date: form.date,
      label: form.label,
      amount: signed,
      reconciled: form.reconciled,
      notes: form.notes || null,
      ...(isTransfer
        ? {}
        : {
            accountId: Number(form.accountId),
            categoryId: form.categoryId === '' ? null : Number(form.categoryId),
            poleId: form.poleId === '' ? null : Number(form.poleId),
            sponsorId: form.sponsorId === '' ? null : Number(form.sponsorId),
          }),
    };
    run(() => onSave(body), "Impossible d'enregistrer l'opération");
  };

  const handleDelete = async () => {
    const message = isTransfer
      ? `Supprimer le virement « ${operation.label} » (${formatSigned(operation.amount)}) ? Les deux côtés du virement seront supprimés.`
      : `Supprimer l'opération « ${operation.label} » (${formatSigned(operation.amount)}) du ${formatDate(operation.date)} ?`;
    if (await confirm(message, { confirmLabel: 'Supprimer', danger: true })) run(onDelete, "Impossible de supprimer l'opération");
  };

  return (
    <Modal onClose={onClose} busy={busy} className="modal-wide" labelledBy="treasury-op-title">
      <h2 id="treasury-op-title">{title || (isEdit ? (isTransfer ? 'Virement entre comptes' : 'Opération') : 'Nouvelle opération')}</h2>
      <form className="form" onSubmit={handleSubmit}>
        <div className="form-grid">
          <fieldset className="span-2 treasury-direction" disabled={isTransfer}>
            <legend className="sr-only">Sens</legend>
            <label className={`direction-option is-in ${form.direction === 'in' ? 'is-checked' : ''}`}>
              <input type="radio" name="direction" value="in" checked={form.direction === 'in'} onChange={update('direction')} />
              Entrée d’argent
            </label>
            <label className={`direction-option is-out ${form.direction === 'out' ? 'is-checked' : ''}`}>
              <input type="radio" name="direction" value="out" checked={form.direction === 'out'} onChange={update('direction')} />
              Dépense
            </label>
          </fieldset>
          <label>
            Montant (€)
            <input
              value={form.amount}
              onChange={update('amount')}
              inputMode="decimal"
              placeholder="0,00"
              required
              autoComplete="off"
              data-autofocus={!isEdit || undefined}
              aria-describedby="treasury-amount-preview"
            />
            <span id="treasury-amount-preview" className={`field-hint small amount-preview ${form.direction === 'in' ? 'is-in' : 'is-out'}`}>
              {amount !== null ? formatSigned(form.direction === 'out' ? -amount : amount) : ' '}
            </span>
          </label>
          <label>
            Date
            <input type="date" value={form.date} onChange={update('date')} required />
          </label>
          <label className="span-2">
            Libellé
            <input
              value={form.label}
              onChange={update('label')}
              maxLength={300}
              required
              placeholder={form.direction === 'in' ? 'Ex : Virement Safran – sponsoring S27' : 'Ex : Roulements SKF pour les porte-moyeux'}
            />
          </label>
          <label>
            Compte
            <select value={form.accountId} onChange={update('accountId')} required disabled={isTransfer}>
              {activeAccounts.length > 1 && <option value="">— Choisir —</option>}
              {activeAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          {!isTransfer && (
            <>
              <label>
                Catégorie
                <select value={form.categoryId} onChange={update('categoryId')}>
                  <option value="">— Aucune —</option>
                  {shownCategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Pôle concerné
                <select value={form.poleId} onChange={update('poleId')}>
                  <option value="">— Aucun —</option>
                  {poles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Partenaire
                <select value={form.sponsorId} onChange={update('sponsorId')}>
                  <option value="">— Aucun —</option>
                  {sponsors.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          <label className="span-2 checkbox-line">
            <input type="checkbox" checked={form.reconciled} onChange={update('reconciled')} />
            <span>
              Pointée : vue sur le relevé bancaire
              <span className="muted small"> (le « solde pointé » doit correspondre au relevé)</span>
            </span>
          </label>
          <label className="span-2">
            Notes
            <textarea rows={2} value={form.notes} onChange={update('notes')} maxLength={2000} placeholder="Référence de facture, qui a payé, remboursement à faire…" />
          </label>
        </div>

        {isEdit && (
          <p className="muted small treasury-audit">
            Ajoutée par {operation.createdBy?.fullName || 'un membre'} le {formatDate(operation.createdAt)}
            {operation.updatedBy && operation.updatedAt !== operation.createdAt && ` · modifiée par ${operation.updatedBy.fullName} le ${formatDate(operation.updatedAt)}`}
          </p>
        )}
        {error && <div role="alert" className="alert alert-error">{error}</div>}
        <div className="modal-actions">
          {isEdit && (
            <button type="button" className="btn btn-danger" onClick={handleDelete} disabled={busy}>
              Supprimer
            </button>
          )}
          <span className="spacer" />
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
            Annuler
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {isEdit ? 'Enregistrer' : 'Ajouter'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
