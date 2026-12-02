import { useId, useRef, useState } from 'react';
import { errorMessage } from '../api';
import { ACCEPT_FILES, MAX_FILE_MB, MAX_FILES, fileToPayload, formatIbanInput, formatSize, isValidIban, parseAmount } from '../expensesConfig';

const today = () => new Date().toLocaleDateString('sv-SE');

/** Choix des justificatifs (PDF ou photos), avec la liste des fichiers retenus. */
export function ReceiptPicker({ files, onChange, max = MAX_FILES, required = true }) {
  const inputRef = useRef(null);
  const id = useId();
  const [error, setError] = useState('');
  const add = (list) => {
    setError('');
    const next = [...files];
    for (const f of list) {
      if (f.size > MAX_FILE_MB * 1024 * 1024) {
        setError(`« ${f.name} » dépasse ${MAX_FILE_MB} Mo`);
        continue;
      }
      if (next.length >= max) {
        setError(`${max} justificatifs au plus`);
        break;
      }
      next.push(f);
    }
    onChange(next);
  };
  return (
    <div className="receipt-picker">
      <span className="field-label" id={`${id}-label`}>
        Justificatifs{required ? '' : ' (facultatif)'}
      </span>
      <p className="field-hint muted small">Factures ou tickets : PDF ou photos ({max} fichiers, {MAX_FILE_MB} Mo chacun au plus).</p>
      {files.length > 0 && (
        <ul className="receipt-list">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`}>
              <span className="receipt-name">{f.name}</span>
              <span className="muted small">{formatSize(f.size)}</span>
              <button type="button" className="icon-btn icon-btn-danger" onClick={() => onChange(files.filter((_, j) => j !== i))} aria-label={`Retirer ${f.name}`}>
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT_FILES}
        multiple
        className="sr-only"
        aria-labelledby={`${id}-label`}
        onChange={(e) => {
          add([...e.target.files]);
          e.target.value = '';
        }}
      />
      <button type="button" className="btn btn-outline btn-sm" onClick={() => inputRef.current?.click()} disabled={files.length >= max}>
        + Ajouter {files.length ? 'un autre justificatif' : 'des justificatifs'}
      </button>
      {error && <p className="field-error small" role="alert">{error}</p>}
    </div>
  );
}

/**
 * Formulaire de note de frais. external : personne sans compte (identité, mail et accord demandés) ;
 * poles : liste des pôles (membres seulement). onSubmit(body) reçoit le corps prêt à envoyer (justificatifs en base64).
 */
export default function ExpenseForm({ external = false, poles = [], submitLabel = 'Envoyer la note de frais', onSubmit, onCancel }) {
  const [form, setForm] = useState({ name: '', email: '', title: '', expenseDate: today(), amount: '', poleId: '', description: '', iban: '', ibanHolder: '', consent: false, website: '' });
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const update = (field) => (e) => setForm((prev) => ({ ...prev, [field]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const ibanOk = !form.iban || isValidIban(form.iban);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    const amount = parseAmount(form.amount);
    if (amount === null) return setError('Montant invalide (ex : 42,50)');
    if (!isValidIban(form.iban)) return setError('IBAN invalide : vérifie qu’il est complet (ex : FR76 3000 6000 0112 3456 7890 189)');
    if (files.length === 0) return setError('Ajoute au moins un justificatif');
    if (external && !form.consent) return setError('Coche la case d’accord pour envoyer ta note de frais');
    setBusy(true);
    try {
      const payload = await Promise.all(files.map(fileToPayload));
      await onSubmit({
        ...(external ? { name: form.name, email: form.email, consent: form.consent, website: form.website } : { poleId: form.poleId === '' ? null : Number(form.poleId) }),
        title: form.title,
        expenseDate: form.expenseDate,
        amount,
        description: form.description || null,
        iban: form.iban,
        ibanHolder: form.ibanHolder,
        files: payload,
      });
    } catch (err) {
      setError(err.response ? errorMessage(err, "Impossible d'envoyer la note de frais") : err.message || "Impossible d'envoyer la note de frais");
      setBusy(false);
    }
  };

  return (
    <form className="form expense-form" onSubmit={submit}>
      {external && (
        <div className="form-grid">
          <label>
            Nom et prénom
            <input value={form.name} onChange={update('name')} maxLength={150} required autoComplete="name" data-autofocus />
          </label>
          <label>
            Adresse mail
            <input type="email" value={form.email} onChange={update('email')} maxLength={254} required autoComplete="email" />
          </label>
          {/* Champ piège invisible : les robots le remplissent, pas les humains */}
          <label className="expense-trap" aria-hidden="true">
            Site web
            <input value={form.website} onChange={update('website')} tabIndex={-1} autoComplete="off" />
          </label>
        </div>
      )}
      <div className="form-grid">
        <label className="span-2">
          Objet
          <input value={form.title} onChange={update('title')} maxLength={200} required placeholder="Ex : Péage et essence, trajet vers Silverstone" data-autofocus={!external || undefined} />
        </label>
        <label>
          Montant total TTC (€)
          <input value={form.amount} onChange={update('amount')} inputMode="decimal" placeholder="0,00" required autoComplete="off" />
        </label>
        <label>
          Date de la dépense
          <input type="date" value={form.expenseDate} onChange={update('expenseDate')} max={today()} required />
        </label>
        {!external && (
          <label className="span-2">
            Pôle concerné
            <select value={form.poleId} onChange={update('poleId')}>
              <option value="">— Aucun / je ne sais pas —</option>
              {poles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="span-2">
          Détails (facultatif)
          <textarea
            rows={3}
            value={form.description}
            onChange={update('description')}
            maxLength={5000}
            placeholder={external ? 'Pour quel événement ou quel achat, qui t’a demandé de payer…' : 'Pour quoi, avec qui, détail des montants si plusieurs tickets…'}
          />
        </label>
      </div>

      <fieldset className="expense-bank">
        <legend>Remboursement par virement</legend>
        <div className="form-grid">
          <label className="span-2">
            IBAN
            <input
              value={form.iban}
              onChange={(e) => setForm((prev) => ({ ...prev, iban: formatIbanInput(e.target.value) }))}
              required
              autoComplete="off"
              spellCheck={false}
              placeholder="FR76 3000 6000 0112 3456 7890 189"
              aria-invalid={!ibanOk || undefined}
              aria-describedby="expense-iban-hint"
            />
            <span id="expense-iban-hint" className={`field-hint small ${ibanOk ? 'muted' : 'field-error'}`}>
              {ibanOk
                ? 'Visible uniquement par le bureau de l’ARECE, effacé 90 jours après le remboursement.'
                : 'IBAN incomplet ou erroné : vérifie-le sur ton RIB.'}
            </span>
          </label>
          <label className="span-2">
            Titulaire du compte
            <input value={form.ibanHolder} onChange={update('ibanHolder')} maxLength={150} required autoComplete="off" placeholder="Nom tel qu’il figure sur le RIB" />
          </label>
        </div>
      </fieldset>

      <ReceiptPicker files={files} onChange={setFiles} />

      {external && (
        <label className="checkbox-line expense-consent">
          <input type="checkbox" checked={form.consent} onChange={update('consent')} />
          <span>
            J’accepte que l’ARECE conserve ces informations pour traiter et rembourser ma note de frais. L’IBAN n’est visible que par le
            bureau et il est effacé 90 jours après le remboursement.
          </span>
        </label>
      )}

      {error && <div role="alert" className="alert alert-error">{error}</div>}
      <div className="modal-actions">
        <span className="spacer" />
        {onCancel && (
          <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={busy}>
            Annuler
          </button>
        )}
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? 'Envoi…' : submitLabel}
        </button>
      </div>
    </form>
  );
}
