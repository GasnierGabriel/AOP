import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import api, { errorMessage } from '../api';
import Avatar from '../components/Avatar';
import NotifyRecipientsDialog from '../components/NotifyRecipientsDialog';
import OrderDialog, { TrackingLink } from '../components/OrderDialog';
import TreasuryOperationDialog from '../components/TreasuryOperationDialog';
import { OPEN_STATUSES, ORDER_STATUSES, ORDER_STATUS_LABEL, formatAmount } from '../ordersConfig';
import { formatDate } from '../utils';

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const todayIso = () => new Date().toLocaleDateString('sv-SE');

// Commandes : demandes d'achat de tous les membres et leur suivi jusqu'à la livraison
export default function Commandes({ session, onSessionChange }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [dialog, setDialog] = useState(null); // {} : nouvelle demande ; commande : consultation / suivi
  const [expense, setExpense] = useState(null); // { order, treasury } : dépense à enregistrer (bureau)
  const [notifyOpen, setNotifyOpen] = useState(false); // bureau : qui prévenir des nouvelles demandes
  const [params, setParams] = useSearchParams();
  const isBureau = Boolean(session?.user.isBureau);
  const myId = session?.user.id;

  const statusFilter = params.get('statut') || 'open'; // open (en cours), all, ou un statut
  const mine = params.get('mes') === '1';
  const poleFilter = params.get('pole') || '';
  const search = params.get('q') || '';
  const openId = Number(params.get('commande')) || null;

  const updateParams = (changes) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null || value === '' || value === undefined) next.delete(key);
      else next.set(key, value);
    }
    setParams(next, { replace: true });
  };

  const load = useCallback(
    () =>
      api
        .get('/commandes')
        .then((res) => {
          setData(res.data);
          return res.data;
        })
        .catch((err) => setError(errorMessage(err, 'Impossible de charger les commandes'))),
    []
  );
  useEffect(() => {
    load();
  }, [load]);

  // Lien direct (mail) : /commandes?commande=12 ouvre la commande
  useEffect(() => {
    if (!data || !openId) return;
    const order = data.orders.find((o) => o.id === openId);
    if (order) setDialog(order);
    updateParams({ commande: null });
  }, [data, openId]); // updateParams volontairement hors dépendances (recréée à chaque rendu)

  if (error) return <div role="alert" className="alert alert-error">{error}</div>;
  if (!data) return <p className="muted">Chargement…</p>;

  const counts = { open: 0, all: data.orders.length };
  for (const o of data.orders) {
    counts[o.status] = (counts[o.status] || 0) + 1;
    if (OPEN_STATUSES.includes(o.status)) counts.open += 1;
  }
  const q = norm(search.trim());
  const visible = data.orders.filter((o) => {
    if (statusFilter === 'open' && !OPEN_STATUSES.includes(o.status)) return false;
    if (!['open', 'all'].includes(statusFilter) && o.status !== statusFilter) return false;
    if (mine && o.requestedBy?.id !== myId) return false;
    if (poleFilter && String(o.pole?.id) !== poleFilter) return false;
    if (q && !norm(`${o.title} ${o.supplier} ${o.details} ${o.orderReference} ${o.requestedBy?.fullName}`).includes(q)) return false;
    return true;
  });
  const hasFilters = statusFilter !== 'open' || mine || poleFilter || search;
  const openTotal = data.orders
    .filter((o) => ['requested', 'pending'].includes(o.status))
    .reduce((s, o) => s + Math.round((o.estimatedAmount || 0) * 100), 0) / 100;

  const save = async (body) => {
    if (dialog?.id) {
      const { data: res } = await api.patch(`/commandes/${dialog.id}`, body);
      const fresh = await load();
      onSessionChange?.();
      // Bureau : commande passée sans dépense en trésorerie → la fenêtre reste ouverte pour la proposer
      const order = fresh?.orders.find((o) => o.id === res.order.id) || res.order;
      if (isBureau && ['ordered', 'delivered'].includes(order.status) && !order.treasuryOperationId && body.status !== dialog.status) setDialog(order);
      else setDialog(null);
    } else {
      await api.post('/commandes', body);
      await load();
      onSessionChange?.();
      setDialog(null);
    }
  };
  const remove = async () => {
    await api.delete(`/commandes/${dialog.id}`);
    await load();
    onSessionChange?.();
    setDialog(null);
  };

  const openExpense = async (order) => {
    try {
      const { data: treasury } = await api.get('/tresorerie');
      if (!treasury.accounts.some((a) => !a.archived)) {
        setError('');
        window.alert('Crée d’abord un compte dans Trésorerie › Comptes.');
        return;
      }
      setExpense({ order, treasury });
    } catch (err) {
      window.alert(errorMessage(err, 'Impossible de charger la trésorerie'));
    }
  };
  const saveExpense = async (body) => {
    const { data: res } = await api.post('/tresorerie/operations', body);
    await api.patch(`/commandes/${expense.order.id}`, { treasuryOperationId: res.operation.id });
    const fresh = await load();
    setExpense(null);
    setDialog(fresh?.orders.find((o) => o.id === expense.order.id) || null);
  };

  return (
    <div className="commandes">
      <div className="page-header">
        <div>
          <h1>Commandes</h1>
          <p className="muted">Demandes d’achat de l’asso, suivies jusqu’à la livraison</p>
        </div>
        <div className="wiki-header-actions">
          {isBureau && (
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setNotifyOpen(true)} title="Qui reçoit un mail à chaque nouvelle demande">
              Notifications
            </button>
          )}
          <button type="button" className="btn btn-light" onClick={() => setDialog({})}>
            + Nouvelle demande
          </button>
        </div>
      </div>

      <div className="filters">
        <button type="button" className={`filter ${statusFilter === 'open' ? 'filter-active' : ''}`} onClick={() => updateParams({ statut: null })} aria-pressed={statusFilter === 'open'}>
          En cours <span className="filter-count">{counts.open}</span>
        </button>
        {ORDER_STATUSES.map((s) => (
          <button
            key={s.key}
            type="button"
            className={`filter ${statusFilter === s.key ? 'filter-active' : ''}`}
            onClick={() => updateParams({ statut: s.key })}
            aria-pressed={statusFilter === s.key}
            title={s.hint}
          >
            <span className={`status-dot order-status-${s.key}`} aria-hidden="true" />
            {s.label} <span className="filter-count">{counts[s.key] || 0}</span>
          </button>
        ))}
        <button type="button" className={`filter ${statusFilter === 'all' ? 'filter-active' : ''}`} onClick={() => updateParams({ statut: 'all' })} aria-pressed={statusFilter === 'all'}>
          Toutes <span className="filter-count">{counts.all}</span>
        </button>
        <button type="button" className={`filter ${mine ? 'filter-active' : ''}`} onClick={() => updateParams({ mes: mine ? null : '1' })} aria-pressed={mine}>
          Mes demandes
        </button>
        <select
          className={`filter promo-filter ${poleFilter ? 'filter-active' : ''}`}
          value={poleFilter}
          onChange={(e) => updateParams({ pole: e.target.value })}
          aria-label="Filtrer par pôle"
        >
          <option value="">Tous les pôles</option>
          {data.poles.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </div>

      <div className="results-bar">
        <span className="muted" role="status">
          {visible.length} commande{visible.length > 1 ? 's' : ''}
          {openTotal > 0 && ` · ${formatAmount(openTotal)} estimés en attente de commande`}
        </span>
        <div className="results-actions">
          {hasFilters && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => updateParams({ statut: null, mes: null, pole: null, q: null })}>
              Réinitialiser les filtres
            </button>
          )}
          <input
            type="search"
            className="search search-sm"
            placeholder="Rechercher…"
            value={search}
            onChange={(e) => updateParams({ q: e.target.value })}
            aria-label="Rechercher une commande"
          />
        </div>
      </div>

      {data.orders.length === 0 ? (
        <div className="card empty-state">
          <h2>Aucune commande pour l’instant</h2>
          <p className="muted">Besoin de pièces, d’outillage ou de matériel ? Envoie une demande : le bureau la traite et tu suis la commande jusqu’à la livraison.</p>
          <button type="button" className="btn btn-primary" onClick={() => setDialog({})}>
            + Nouvelle demande
          </button>
        </div>
      ) : visible.length === 0 ? (
        <p className="muted empty-state">Aucune commande ne correspond.</p>
      ) : (
        <div className="card directory">
          <table className="directory-table order-table">
            <caption className="sr-only">Commandes ({visible.length})</caption>
            <thead>
              <tr>
                <th scope="col">Article</th>
                <th scope="col" className="col-requester">Demandée par</th>
                <th scope="col" className="col-amount">Montant</th>
                <th scope="col">Statut</th>
                <th scope="col" className="col-tracking">Suivi</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((o) => {
                const late = o.neededBy && OPEN_STATUSES.includes(o.status) && o.neededBy < todayIso();
                const amount = o.finalAmount ?? o.estimatedAmount;
                return (
                  <tr key={o.id} className="member-row" onClick={() => setDialog(o)}>
                    <td className="col-name">
                      <strong className="order-title">{o.title}</strong>
                      <span className="muted small order-sub">
                        {[o.supplier, o.quantity > 1 ? `× ${o.quantity}` : null, o.pole?.name].filter(Boolean).join(' · ')}
                        {o.neededBy && (
                          <span className={late ? 'order-late' : ''}>
                            {(o.supplier || o.quantity > 1 || o.pole) && ' · '}pour le {formatDate(o.neededBy)}
                            {late && ' (dépassé)'}
                          </span>
                        )}
                      </span>
                    </td>
                    <td className="col-requester">
                      <span className="order-requester">
                        <Avatar url={o.requestedBy?.avatarUrl} name={o.requestedBy?.fullName || '?'} className="task-avatar" />
                        <span>
                          {o.requestedBy?.fullName || 'Ancien membre'}
                          <span className="muted small"> · {formatDate(o.createdAt)}</span>
                        </span>
                      </span>
                    </td>
                    <td className="col-amount">
                      {amount !== null ? (
                        <>
                          {o.finalAmount === null && <span className="muted small">≈ </span>}
                          {formatAmount(amount)}
                        </>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    <td className="col-status">
                      <span className={`status-pill order-status-${o.status}`}>{ORDER_STATUS_LABEL[o.status]}</span>
                    </td>
                    <td className="col-tracking small">
                      {o.trackingNumber ? (
                        <TrackingLink order={o} carriers={data.carriers} />
                      ) : o.status === 'ordered' && o.expectedDelivery ? (
                        <span className="muted">prévue le {formatDate(o.expectedDelivery)}</span>
                      ) : o.status === 'delivered' && o.deliveredAt ? (
                        <span className="muted">livrée le {formatDate(o.deliveredAt)}</span>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {dialog && !expense && (
        <OrderDialog
          // Nouvelle clé à chaque version de la commande : le formulaire repart des valeurs enregistrées (message vidé)
          key={dialog.id ? `${dialog.id}-${dialog.updatedAt}` : 'new'}
          order={dialog.id ? dialog : null}
          poles={data.poles}
          carriers={data.carriers}
          isBureau={isBureau}
          onSave={save}
          onDelete={remove}
          onExpense={openExpense}
          onClose={() => setDialog(null)}
        />
      )}
      {notifyOpen && <NotifyRecipientsDialog endpoint="/commandes" what="nouvelle demande de commande" bureauOnly onClose={() => setNotifyOpen(false)} />}
      {expense && (
        <TreasuryOperationDialog
          title="Dépense de la commande"
          operation={null}
          accounts={expense.treasury.accounts}
          categories={expense.treasury.categories}
          poles={expense.treasury.poles}
          sponsors={expense.treasury.sponsors}
          defaults={{
            direction: 'out',
            accountId: expense.treasury.accounts.filter((a) => !a.archived).length === 1 ? expense.treasury.accounts.find((a) => !a.archived).id : '',
            label: `Commande : ${expense.order.title}${expense.order.supplier ? ` – ${expense.order.supplier}` : ''}`,
            amount: (expense.order.finalAmount ?? expense.order.estimatedAmount)?.toFixed(2) ?? '',
            poleId: expense.order.pole?.id ?? '',
            categoryId: expense.treasury.categories.find((c) => norm(c.name).startsWith('pieces'))?.id ?? '',
            notes: expense.order.orderReference ? `Commande n° ${expense.order.orderReference}` : '',
          }}
          onSave={saveExpense}
          onClose={() => setExpense(null)}
        />
      )}
    </div>
  );
}
