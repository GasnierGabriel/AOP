import { useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessage } from '../api';
import { ORDER_STATUSES, ORDER_STATUS_LABEL, formatAmount, parseOptionalAmount } from '../ordersConfig';
import { formatDate, timeAgo } from '../utils';
import Modal from './Modal';
import { useConfirm } from './ConfirmProvider';

// Montant enregistré → saisie « 52,30 »
const amountInput = (n) => (n === null || n === undefined ? '' : Number(n).toFixed(2).replace('.', ','));

const fromOrder = (o) => ({
  title: o?.title || '',
  supplier: o?.supplier || '',
  url: o?.url || '',
  quantity: String(o?.quantity ?? 1),
  estimatedAmount: amountInput(o?.estimatedAmount),
  poleId: o?.pole?.id ?? '',
  neededBy: o?.neededBy || '',
  details: o?.details || '',
  status: o?.status || 'requested',
  orderReference: o?.orderReference || '',
  carrier: o?.carrier || '',
  trackingNumber: o?.trackingNumber || '',
  expectedDelivery: o?.expectedDelivery || '',
  finalAmount: amountInput(o?.finalAmount),
  note: '',
});

const EVENT_TEXT = {
  created: () => 'a demandé la commande',
  status: (e) => `a passé la commande en « ${ORDER_STATUS_LABEL[e.status]} »`,
  tracking: () => 'a renseigné le suivi du colis',
  expense: () => 'a enregistré la dépense en trésorerie',
  edited: () => 'a modifié la demande',
  comment: () => 'a laissé un message',
};

function Timeline({ events }) {
  if (!events.length) return null;
  return (
    <section className="order-timeline" aria-labelledby="order-timeline-title">
      <h3 id="order-timeline-title">Historique</h3>
      <ol>
        {events.map((e) => (
          <li key={e.id} className={e.status ? `order-status-${e.status}` : ''}>
            <span className="order-timeline-dot" aria-hidden="true" />
            <div>
              <span>
                <strong>{e.author || 'Un membre'}</strong> {EVENT_TEXT[e.kind]?.(e) || 'a modifié la commande'}
                {e.viaAssistant && <span className="muted small"> (via son assistant IA)</span>}
              </span>
              <time className="muted small" dateTime={e.date} title={new Date(e.date).toLocaleString('fr-FR')}>
                {' '}
                · {timeAgo(e.date)}
              </time>
              {e.note && <p className="order-timeline-note">{e.note}</p>}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

// Lien de suivi du colis (ou numéro seul si le transporteur n'a pas de lien)
export function TrackingLink({ order, carriers }) {
  if (!order.trackingNumber) return null;
  const carrier = carriers.find((c) => c.key === order.carrier)?.label;
  const label = `${carrier && order.carrier !== 'other' ? `${carrier} · ` : ''}${order.trackingNumber}`;
  return order.trackingUrl ? (
    <a href={order.trackingUrl} target="_blank" rel="noopener noreferrer" className="order-tracking" onClick={(e) => e.stopPropagation()}>
      {label}
      <span className="sr-only"> (suivi du colis, nouvel onglet)</span>
    </a>
  ) : (
    <span className="order-tracking">{label}</span>
  );
}

/**
 * Demande de commande : création, consultation et suivi. Le demandeur et le bureau modifient tout (statut, suivi
 * du colis) ; les autres membres consultent. isBureau : propose d'enregistrer la dépense en trésorerie.
 */
export default function OrderDialog({ order, poles, carriers, isBureau, onSave, onDelete, onExpense, onClose }) {
  const isEdit = Boolean(order?.id);
  const editable = !isEdit || order.canEdit;
  const [form, setForm] = useState(() => fromOrder(order));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const confirm = useConfirm();
  const update = (field) => (e) => setForm((prev) => ({ ...prev, [field]: e.target.value }));
  const showTracking = ['ordered', 'delivered'].includes(form.status) || form.trackingNumber;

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
    const estimatedAmount = parseOptionalAmount(form.estimatedAmount);
    const finalAmount = parseOptionalAmount(form.finalAmount);
    if (Number.isNaN(estimatedAmount)) return setError('Montant estimé invalide (ex : 49,90)');
    if (Number.isNaN(finalAmount)) return setError('Montant payé invalide (ex : 49,90)');
    const body = {
      title: form.title,
      supplier: form.supplier || null,
      url: form.url.trim() || null,
      quantity: Number(form.quantity) || 1,
      estimatedAmount,
      poleId: form.poleId === '' ? null : Number(form.poleId),
      neededBy: form.neededBy || null,
      details: form.details || null,
      note: form.note.trim() || undefined,
      ...(isEdit
        ? {
            status: form.status,
            orderReference: form.orderReference || null,
            carrier: form.carrier || null,
            trackingNumber: form.trackingNumber || null,
            expectedDelivery: form.expectedDelivery || null,
            finalAmount,
          }
        : {}),
    };
    run(() => onSave(body), "Impossible d'enregistrer la commande");
  };

  const handleDelete = async () => {
    if (await confirm(`Supprimer la demande « ${order.title} » et son historique ?`, { confirmLabel: 'Supprimer', danger: true })) {
      run(onDelete, 'Impossible de supprimer la commande');
    }
  };

  const requestFields = (
    <>
      <label className="span-2">
        Article
        <input value={form.title} onChange={update('title')} maxLength={200} required placeholder="Ex : 20 roulements 6205-2RS" data-autofocus={!isEdit || undefined} />
      </label>
      <label>
        Fournisseur
        <input value={form.supplier} onChange={update('supplier')} maxLength={150} placeholder="Ex : 123roulement, RS, Amazon…" />
      </label>
      <label>
        Quantité
        <input type="number" min="1" max="100000" step="1" value={form.quantity} onChange={update('quantity')} required />
      </label>
      <label className="span-2">
        Lien (page produit ou panier)
        <input type="url" value={form.url} onChange={update('url')} maxLength={2000} placeholder="https://…" />
      </label>
      <label>
        Montant estimé TTC (€)
        <input value={form.estimatedAmount} onChange={update('estimatedAmount')} inputMode="decimal" placeholder="0,00" />
      </label>
      <label>
        Pôle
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
        Nécessaire pour le
        <input type="date" value={form.neededBy} onChange={update('neededBy')} />
      </label>
      <label className="span-2">
        Détails
        <textarea rows={3} value={form.details} onChange={update('details')} maxLength={5000} placeholder="Pourquoi, références exactes, alternatives possibles…" />
      </label>
    </>
  );

  return (
    <Modal onClose={onClose} busy={busy} className="modal-wide" labelledBy="order-dialog-title">
      <h2 id="order-dialog-title">{isEdit ? order.title : 'Nouvelle demande de commande'}</h2>
      {isEdit && (
        <p className="order-dialog-meta muted small">
          <span className={`status-pill order-status-${order.status}`}>{ORDER_STATUS_LABEL[order.status]}</span> Demandée par{' '}
          {order.requestedBy?.fullName || 'un ancien membre'} le {formatDate(order.createdAt)}
        </p>
      )}

      {editable ? (
        <form className="form" onSubmit={handleSubmit}>
          {isEdit && (
            <fieldset className="order-tracking-fields">
              <legend>Suivi</legend>
              <div className="form-grid">
                <label>
                  Statut
                  <select value={form.status} onChange={update('status')}>
                    {ORDER_STATUSES.map((s) => (
                      <option key={s.key} value={s.key}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  N° de commande
                  <input value={form.orderReference} onChange={update('orderReference')} maxLength={100} placeholder="Facultatif" />
                </label>
                {showTracking && (
                  <>
                    <label>
                      Transporteur
                      <select value={form.carrier} onChange={update('carrier')}>
                        <option value="">— Choisir —</option>
                        {carriers.map((c) => (
                          <option key={c.key} value={c.key}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      N° de suivi du colis
                      <input value={form.trackingNumber} onChange={update('trackingNumber')} maxLength={300} placeholder="Numéro ou lien de suivi" />
                    </label>
                    <label>
                      Livraison prévue le
                      <input type="date" value={form.expectedDelivery} onChange={update('expectedDelivery')} />
                    </label>
                    <label>
                      Montant payé TTC (€)
                      <input value={form.finalAmount} onChange={update('finalAmount')} inputMode="decimal" placeholder="0,00" />
                    </label>
                  </>
                )}
                <label className="span-2">
                  Message (facultatif, envoyé au demandeur)
                  <textarea rows={2} value={form.note} onChange={update('note')} maxLength={1000} placeholder="Ex : en attente du devis, livraison au local mardi…" />
                </label>
              </div>
              {order.trackingNumber && (
                <p className="small">
                  Suivre le colis : <TrackingLink order={order} carriers={carriers} />
                </p>
              )}
            </fieldset>
          )}
          {isEdit ? (
            <details className="order-request-fields">
              <summary>Demande : article, lien, montant, pôle…</summary>
              <div className="form-grid">{requestFields}</div>
            </details>
          ) : (
            <div className="form-grid">{requestFields}</div>
          )}

          {isEdit && isBureau && (
            <OrderExpense order={order} onExpense={onExpense} />
          )}
          {isEdit && <Timeline events={order.events} />}
          {error && <div role="alert" className="alert alert-error">{error}</div>}
          <div className="modal-actions">
            {isEdit && order.canDelete && (
              <button type="button" className="btn btn-danger" onClick={handleDelete} disabled={busy}>
                Supprimer
              </button>
            )}
            <span className="spacer" />
            <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
              Annuler
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {isEdit ? 'Enregistrer' : 'Envoyer la demande'}
            </button>
          </div>
        </form>
      ) : (
        <>
          <dl className="order-facts">
            {order.supplier && (
              <>
                <dt>Fournisseur</dt>
                <dd>{order.supplier}</dd>
              </>
            )}
            <dt>Quantité</dt>
            <dd>{order.quantity}</dd>
            {(order.finalAmount ?? order.estimatedAmount) !== null && (
              <>
                <dt>{order.finalAmount !== null ? 'Montant payé' : 'Montant estimé'}</dt>
                <dd>{formatAmount(order.finalAmount ?? order.estimatedAmount)}</dd>
              </>
            )}
            {order.pole && (
              <>
                <dt>Pôle</dt>
                <dd>{order.pole.name}</dd>
              </>
            )}
            {order.neededBy && (
              <>
                <dt>Nécessaire pour le</dt>
                <dd>{formatDate(order.neededBy)}</dd>
              </>
            )}
            {order.url && (
              <>
                <dt>Lien</dt>
                <dd>
                  <a href={order.url} target="_blank" rel="noopener noreferrer">
                    {order.url.replace(/^https?:\/\//, '').slice(0, 60)}
                  </a>
                </dd>
              </>
            )}
            {order.orderReference && (
              <>
                <dt>N° de commande</dt>
                <dd>{order.orderReference}</dd>
              </>
            )}
            {order.trackingNumber && (
              <>
                <dt>Suivi du colis</dt>
                <dd>
                  <TrackingLink order={order} carriers={carriers} />
                </dd>
              </>
            )}
            {order.expectedDelivery && order.status === 'ordered' && (
              <>
                <dt>Livraison prévue</dt>
                <dd>{formatDate(order.expectedDelivery)}</dd>
              </>
            )}
          </dl>
          {order.details && <p className="order-details">{order.details}</p>}
          <p className="muted small">Seuls le demandeur et le bureau peuvent modifier cette commande.</p>
          <Timeline events={order.events} />
          <div className="modal-actions">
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

// Bureau : dépense de la commande en trésorerie (proposée une fois la commande passée)
function OrderExpense({ order, onExpense }) {
  if (order.treasuryOperationId) {
    return (
      <p className="order-expense order-expense-done small">
        ✓ Dépense enregistrée en trésorerie · <Link to="/tresorerie">voir la trésorerie</Link>
      </p>
    );
  }
  if (!['ordered', 'delivered'].includes(order.status)) return null;
  return (
    <div className="order-expense">
      <span className="small">La commande est passée : la dépense n’est pas encore en trésorerie.</span>
      <button type="button" className="btn btn-outline btn-sm" onClick={() => onExpense(order)}>
        Enregistrer la dépense
      </button>
    </div>
  );
}
