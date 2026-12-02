import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import api, { errorMessage } from '../api';
import BalanceChart from '../components/BalanceChart';
import TreasuryExport from '../components/TreasuryExport';
import TreasuryOperationDialog from '../components/TreasuryOperationDialog';
import { TreasuryAccountsDialog, TreasuryCategoriesDialog, TreasuryHistoryDialog, TreasuryTransferDialog } from '../components/TreasuryDialogs';
import {
  IN_COLOR,
  OUT_COLOR,
  balanceSeries,
  byCategory,
  formatMoney,
  formatSigned,
  runningBalances,
  seasonOf,
  seasonsOf,
  toCents,
} from '../treasuryConfig';
import { formatDate } from '../utils';

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const today = () => new Date().toLocaleDateString('sv-SE');

function CategoryChip({ category }) {
  if (!category) return <span className="muted small">—</span>;
  return (
    <span className="treasury-chip">
      <span className="treasury-chip-dot" style={{ background: category.color || '#99aab5' }} aria-hidden="true" />
      {category.name}
    </span>
  );
}

// Entrées ou sorties d'une période, par catégorie : barres horizontales, un clic filtre les opérations
function CategoryBars({ title, rows, total, color, onPick, activeKey }) {
  const max = Math.max(1, ...rows.map((r) => r.amount));
  return (
    <div className="treasury-bars">
      <h3>
        {title} <span className="treasury-bars-total">{formatMoney(total)}</span>
      </h3>
      {rows.length === 0 ? (
        <p className="muted small">Aucune sur la période.</p>
      ) : (
        <ul>
          {rows.map((r) => {
            const name = r.category?.name || 'Sans catégorie';
            const share = total ? Math.round((r.amount / total) * 100) : 0;
            return (
              <li key={r.key}>
                <button
                  type="button"
                  className={`treasury-bar-row ${String(activeKey) === String(r.key) ? 'is-active' : ''}`}
                  onClick={() => onPick(r.key)}
                  title={`${name} : ${formatMoney(r.amount)} (${share} %, ${r.count} opération${r.count > 1 ? 's' : ''}) · cliquer pour filtrer`}
                >
                  <span className="treasury-bar-label">{name}</span>
                  <span className="treasury-bar-track" aria-hidden="true">
                    <span className="treasury-bar-fill" style={{ width: `${(r.amount / max) * 100}%`, background: color }} />
                  </span>
                  <span className="treasury-bar-value">{formatMoney(r.amount)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export default function Tresorerie() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [rowError, setRowError] = useState('');
  const [dialog, setDialog] = useState(null); // { kind: 'operation' | 'transfer' | 'accounts' | 'categories' | 'history', operation? }
  const [params, setParams] = useSearchParams();

  const accountFilter = params.get('compte') || '';
  const categoryFilter = params.get('cat') || '';
  const poleFilter = params.get('pole') || '';
  const sponsorFilter = params.get('partenaire') || '';
  const directionFilter = params.get('sens') || '';
  const reconciledFilter = params.get('pointage') || '';
  const search = params.get('q') || '';
  const currentSeason = seasonOf(today());
  const seasonKey = params.get('saison') ?? currentSeason.key; // « tout » = toutes les périodes

  const updateParams = (changes) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null || value === undefined || (value === '' && key !== 'saison')) next.delete(key);
      else next.set(key, value);
    }
    setParams(next, { replace: true });
  };

  const load = useCallback(
    () =>
      api
        .get('/tresorerie')
        .then((res) => {
          setData(res.data);
          setError('');
        })
        .catch((err) => setError(errorMessage(err, 'Impossible de charger la trésorerie'))),
    []
  );
  useEffect(() => {
    load();
  }, [load]);

  const derived = useMemo(() => {
    if (!data) return null;
    const accounts = new Map(data.accounts.map((a) => [a.id, a]));
    const categories = new Map(data.categories.map((c) => [c.id, c]));
    const poles = new Map(data.poles.map((p) => [p.id, p]));
    const sponsors = new Map(data.sponsors.map((s) => [s.id, s]));
    const seasons = seasonsOf(data.operations, today());
    const season = seasons.find((s) => s.key === seasonKey) || null; // null : toutes les périodes
    const inSeason = (o) => !season || (o.date >= season.start && o.date <= season.end);
    // Virements : compte d'en face de chaque côté
    const peer = new Map();
    for (const o of data.operations) {
      if (!o.transferGroup) continue;
      const other = data.operations.find((x) => x.transferGroup === o.transferGroup && x.id !== o.id);
      if (other) peer.set(o.id, accounts.get(other.accountId)?.name);
    }
    return { accounts, categories, poles, sponsors, seasons, season, inSeason, peer, running: runningBalances(data.accounts, data.operations) };
  }, [data, seasonKey]);

  if (error) return <div role="alert" className="alert alert-error">{error}</div>;
  if (!data || !derived) return <p className="muted">Chargement…</p>;

  const { accounts, categories, poles, sponsors, seasons, season, inSeason, peer, running } = derived;
  const activeAccounts = data.accounts.filter((a) => !a.archived);
  const shownAccounts = accountFilter ? data.accounts.filter((a) => String(a.id) === accountFilter) : activeAccounts;
  const sum = (list, f) => list.reduce((s, x) => s + toCents(f(x)), 0) / 100;
  const total = sum(activeAccounts, (a) => a.balance);
  const totalReconciled = sum(activeAccounts, (a) => a.reconciledBalance);
  const toReconcile = activeAccounts.reduce((n, a) => n + a.unreconciledCount, 0);

  // Opérations de la période (et du compte choisi) pour la répartition ; liste filtrée pour le tableau
  const periodOps = data.operations.filter((o) => inSeason(o) && (!accountFilter || String(o.accountId) === accountFilter));
  const split = byCategory(periodOps, data.categories);
  const q = norm(search.trim());
  const visible = periodOps.filter((o) => {
    if (categoryFilter && String(o.categoryId ?? 'none') !== categoryFilter) return false;
    if (poleFilter && String(o.poleId) !== poleFilter) return false;
    if (sponsorFilter && String(o.sponsorId) !== sponsorFilter) return false;
    if (directionFilter === 'in' && o.amount < 0) return false;
    if (directionFilter === 'out' && o.amount > 0) return false;
    if (reconciledFilter === 'non' && o.reconciled) return false;
    if (reconciledFilter === 'oui' && !o.reconciled) return false;
    if (q && !norm(`${o.label} ${o.notes}`).includes(q)) return false;
    return true;
  });
  const hasFilters = Boolean(categoryFilter || poleFilter || sponsorFilter || directionFilter || reconciledFilter || search);

  // Courbe : période choisie (jusqu'à aujourd'hui pour la saison en cours), ou depuis le premier solde de départ
  const chartFrom = season ? season.start : [...shownAccounts.map((a) => a.openingDate)].sort()[0];
  const chartTo = season ? (season.end > today() ? today() : season.end) : today();
  const series = shownAccounts.length && chartFrom ? balanceSeries(shownAccounts, data.operations, chartFrom, chartTo) : [];
  const chartTitle = `Solde ${accountFilter ? `du compte « ${shownAccounts[0]?.name} »` : 'total des comptes'}${season ? `, saison ${season.label}` : ''}`;

  const toggleReconciled = async (o) => {
    setRowError('');
    try {
      await api.patch(`/tresorerie/operations/${o.id}`, { reconciled: !o.reconciled });
      await load();
    } catch (err) {
      setRowError(errorMessage(err, 'Impossible de modifier le pointage'));
    }
  };

  const saveOperation = async (body) => {
    const op = dialog.operation;
    if (op?.id) await api.patch(`/tresorerie/operations/${op.id}`, body);
    else await api.post('/tresorerie/operations', body);
    await load();
    setDialog(null);
  };
  const deleteOperation = async () => {
    await api.delete(`/tresorerie/operations/${dialog.operation.id}`);
    await load();
    setDialog(null);
  };

  const pickCategory = (key) => updateParams({ cat: categoryFilter === String(key) ? null : String(key) });

  return (
    <div className="tresorerie">
      <div className="page-header">
        <div>
          <h1>Trésorerie</h1>
          <p className="muted">Comptes bancaires de l’asso · réservé au bureau</p>
        </div>
        <div className="wiki-header-actions">
          <button type="button" className="btn btn-outline btn-sm" onClick={() => setDialog({ kind: 'history' })}>
            Historique
          </button>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => setDialog({ kind: 'categories' })}>
            Catégories
          </button>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => setDialog({ kind: 'accounts' })}>
            Comptes
          </button>
          {activeAccounts.length > 1 && (
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setDialog({ kind: 'transfer' })}>
              Virement
            </button>
          )}
          {activeAccounts.length > 0 && (
            <button type="button" className="btn btn-light" onClick={() => setDialog({ kind: 'operation', operation: null })}>
              + Opération
            </button>
          )}
        </div>
      </div>

      {data.accounts.length === 0 ? (
        <div className="card empty-state">
          <h2>Aucun compte pour l’instant</h2>
          <p className="muted">Crée le compte bancaire de l’asso avec son solde actuel (celui du dernier relevé) : les opérations s’y ajouteront ensuite.</p>
          <button type="button" className="btn btn-primary" onClick={() => setDialog({ kind: 'accounts' })}>
            Créer un compte
          </button>
        </div>
      ) : (
        <>
          <div className="sponsor-kpis treasury-kpis">
            {activeAccounts.length > 1 && (
              <button
                type="button"
                className={`kpi kpi-button ${accountFilter ? '' : 'is-active'}`}
                onClick={() => updateParams({ compte: null })}
                aria-pressed={!accountFilter}
                title="Voir tous les comptes"
              >
                <span className="kpi-label">Total des comptes</span>
                <strong className={`kpi-value ${total < 0 ? 'is-negative' : ''}`}>{formatMoney(total)}</strong>
                <span className="kpi-sub">pointé : {formatMoney(totalReconciled)}</span>
              </button>
            )}
            {activeAccounts.map((a) => {
              const active = String(a.id) === accountFilter;
              return (
                <button
                  key={a.id}
                  type="button"
                  className={`kpi kpi-button ${a.balance < 0 ? 'kpi-alert' : ''} ${active ? 'is-active' : ''}`}
                  onClick={() => updateParams({ compte: active ? null : a.id })}
                  aria-pressed={active}
                  title={active ? 'Voir tous les comptes' : `Voir seulement « ${a.name} »`}
                >
                  <span className="kpi-label">{a.name}</span>
                  <strong className={`kpi-value ${a.balance < 0 ? 'is-negative' : ''}`}>{formatMoney(a.balance)}</strong>
                  <span className="kpi-sub">
                    pointé : {formatMoney(a.reconciledBalance)}
                    {a.unreconciledCount > 0 && ` · ${a.unreconciledCount} à pointer`}
                  </span>
                </button>
              );
            })}
            <div className="kpi">
              <span className="kpi-label">{season ? `Saison ${season.label}` : 'Depuis le début'}</span>
              <strong className="kpi-value">{formatSigned((toCents(split.totalIn) - toCents(split.totalOut)) / 100)}</strong>
              <span className="kpi-sub">
                {formatMoney(split.totalIn)} reçus · {formatMoney(split.totalOut)} dépensés
              </span>
            </div>
          </div>

          <TreasuryExport />

          <div className="treasury-panels">
            <section className="card treasury-chart-card" aria-labelledby="treasury-chart-title">
              <div className="treasury-card-head">
                <h2 id="treasury-chart-title">Évolution du solde</h2>
                <span className="muted small">{chartTitle.replace(/^Solde /, '')}</span>
              </div>
              {series.length > 1 ? (
                <BalanceChart points={series} title={chartTitle} />
              ) : (
                <p className="muted small">Pas encore de données sur cette période.</p>
              )}
            </section>
            <section className="card treasury-split-card" aria-labelledby="treasury-split-title">
              <div className="treasury-card-head">
                <h2 id="treasury-split-title">Par catégorie</h2>
                <span className="muted small">hors virements entre comptes</span>
              </div>
              <CategoryBars title="Entrées" rows={split.in} total={split.totalIn} color={IN_COLOR} onPick={pickCategory} activeKey={categoryFilter} />
              <CategoryBars title="Sorties" rows={split.out} total={split.totalOut} color={OUT_COLOR} onPick={pickCategory} activeKey={categoryFilter} />
            </section>
          </div>

          <div className="filters">
            <select
              className={`filter promo-filter ${seasonKey !== currentSeason.key ? 'filter-active' : ''}`}
              value={season ? season.key : 'tout'}
              onChange={(e) => updateParams({ saison: e.target.value === currentSeason.key ? null : e.target.value })}
              aria-label="Période"
            >
              {seasons.map((s) => (
                <option key={s.key} value={s.key}>
                  Saison {s.label}
                </option>
              ))}
              <option value="tout">Toutes les périodes</option>
            </select>
            {['', 'in', 'out'].map((key) => (
              <button
                key={key || 'all'}
                type="button"
                className={`filter ${directionFilter === key ? 'filter-active' : ''}`}
                onClick={() => updateParams({ sens: key || null })}
                aria-pressed={directionFilter === key}
              >
                {{ '': 'Tout', in: 'Entrées', out: 'Sorties' }[key]}
              </button>
            ))}
            <button
              type="button"
              className={`filter ${reconciledFilter === 'non' ? 'filter-active' : ''}`}
              onClick={() => updateParams({ pointage: reconciledFilter === 'non' ? null : 'non' })}
              aria-pressed={reconciledFilter === 'non'}
            >
              À pointer {toReconcile > 0 && <span className="filter-count">{toReconcile}</span>}
            </button>
            <select
              className={`filter promo-filter ${categoryFilter ? 'filter-active' : ''}`}
              value={categoryFilter}
              onChange={(e) => updateParams({ cat: e.target.value })}
              aria-label="Filtrer par catégorie"
            >
              <option value="">Toutes les catégories</option>
              {data.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
              <option value="none">Sans catégorie</option>
            </select>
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
            <select
              className={`filter promo-filter ${sponsorFilter ? 'filter-active' : ''}`}
              value={sponsorFilter}
              onChange={(e) => updateParams({ partenaire: e.target.value })}
              aria-label="Filtrer par partenaire"
            >
              <option value="">Tous les partenaires</option>
              {data.sponsors
                .filter((s) => data.operations.some((o) => o.sponsorId === s.id))
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </select>
          </div>

          <div className="results-bar">
            <span className="muted" role="status">
              {visible.length} opération{visible.length > 1 ? 's' : ''}
              {visible.length > 0 && ` · ${formatSigned(sum(visible, (o) => o.amount))}`}
            </span>
            <div className="results-actions">
              {hasFilters && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => updateParams({ cat: null, pole: null, partenaire: null, sens: null, pointage: null, q: null })}
                >
                  Réinitialiser les filtres
                </button>
              )}
              <input
                type="search"
                className="search search-sm"
                placeholder="Rechercher…"
                value={search}
                onChange={(e) => updateParams({ q: e.target.value })}
                aria-label="Rechercher une opération"
              />
            </div>
          </div>

          {rowError && <div role="alert" className="alert alert-error">{rowError}</div>}

          {visible.length === 0 ? (
            <p className="muted empty-state">
              {data.operations.length === 0 ? 'Aucune opération : ajoute la première avec « + Opération ».' : 'Aucune opération ne correspond.'}
            </p>
          ) : (
            <div className="card directory">
              <table className="directory-table treasury-table">
                <caption className="sr-only">Opérations ({visible.length})</caption>
                <thead>
                  <tr>
                    <th scope="col" className="col-check">
                      <span title="Pointée : vue sur le relevé bancaire">Pointée</span>
                    </th>
                    <th scope="col">Date</th>
                    <th scope="col">Libellé</th>
                    <th scope="col">Catégorie</th>
                    <th scope="col" className="col-links">Pôle · partenaire</th>
                    {activeAccounts.length > 1 && !accountFilter && <th scope="col">Compte</th>}
                    <th scope="col" className="col-amount">Montant</th>
                    {accountFilter && <th scope="col" className="col-amount">Solde</th>}
                  </tr>
                </thead>
                <tbody>
                  {visible.map((o) => {
                    const links = [poles.get(o.poleId)?.name, sponsors.get(o.sponsorId)?.name].filter(Boolean);
                    return (
                      <tr key={o.id} className="member-row" onClick={() => setDialog({ kind: 'operation', operation: o })}>
                        <td className="col-check" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={o.reconciled}
                            onChange={() => toggleReconciled(o)}
                            aria-label={`${o.reconciled ? 'Dépointer' : 'Pointer'} « ${o.label} » du ${formatDate(o.date)}`}
                          />
                        </td>
                        <td className="col-date">{formatDate(o.date)}</td>
                        <td className="col-label">
                          <strong>{o.label}</strong>
                          {o.transferGroup && (
                            <span className="treasury-transfer">
                              {' '}
                              · {o.amount < 0 ? 'vers' : 'depuis'} {peer.get(o.id) || 'un autre compte'}
                            </span>
                          )}
                          {o.notes && <span className="muted small treasury-notes">{o.notes}</span>}
                        </td>
                        <td className="col-category">
                          <CategoryChip category={categories.get(o.categoryId)} />
                        </td>
                        <td className="col-links muted small">{links.join(' · ') || '—'}</td>
                        {activeAccounts.length > 1 && !accountFilter && <td className="col-account small">{accounts.get(o.accountId)?.name}</td>}
                        <td className={`col-amount ${o.amount > 0 ? 'is-in' : 'is-out'}`}>{formatSigned(o.amount)}</td>
                        {accountFilter && (
                          <td className="col-amount col-balance muted">
                            <span className="cell-prefix">solde </span>
                            {formatMoney(running.get(o.id))}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {dialog?.kind === 'operation' && (
        <TreasuryOperationDialog
          operation={dialog.operation}
          accounts={data.accounts}
          categories={data.categories}
          poles={data.poles}
          sponsors={data.sponsors}
          defaults={{ accountId: accountFilter ? Number(accountFilter) : activeAccounts.length === 1 ? activeAccounts[0].id : '', direction: directionFilter || 'out' }}
          onSave={saveOperation}
          onDelete={deleteOperation}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'transfer' && (
        <TreasuryTransferDialog
          accounts={data.accounts}
          onSaved={async () => {
            await load();
            setDialog(null);
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'accounts' && <TreasuryAccountsDialog accounts={data.accounts} onChanged={load} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'categories' && (
        <TreasuryCategoriesDialog categories={data.categories} operations={data.operations} onChanged={load} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'history' && <TreasuryHistoryDialog onClose={() => setDialog(null)} />}
    </div>
  );
}
