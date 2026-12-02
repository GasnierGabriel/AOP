import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import api, { errorMessage } from '../api';
import { CONTRIBUTION_LABEL, SPONSOR_STATUSES, STATUS_LABEL, formatEuro } from '../sponsoringConfig';
import { formatDate } from '../utils';

// Couleurs des rangs historiques (les rangs de la saison en cours sont gérés dans Périclès)
const TIER_COLORS = { Platine: '#6f8fa3', Diamant: '#7fb3d5', Or: '#d4a017', Argent: '#9ea3a8', Bronze: '#cd7f32', Étain: '#8a8f96', Ami: '#7aa874' };
const TIER_ORDER = ['Platine', 'Diamant', 'Or', 'Argent', 'Bronze', 'Étain', 'Ami'];
const CONFIDENCE = {
  document: { label: 'Pièce signée', title: 'Convention, reçu fiscal ou reçu de don retrouvé dans le Drive' },
  suivi: { label: 'Fichier de suivi', title: 'Information tirée du tableau de suivi de la saison' },
  deduit: { label: 'Déduit', title: 'Reconstitué à partir d’indices (logo, dossier, présentation) : à confirmer' },
};
const FILTER_ORDER = ['signed', 'negotiation', 'contacted', 'declined', 'to_contact'];
const collator = new Intl.Collator('fr', { sensitivity: 'base' });
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function TierChip({ tier }) {
  if (!tier) return null;
  return (
    <span className="history-tier" style={{ '--tier': TIER_COLORS[tier] || '#99aab5' }}>
      {tier}
    </span>
  );
}

function Contribution({ entry }) {
  const parts = [entry.contributionType && CONTRIBUTION_LABEL[entry.contributionType], entry.amount !== null && formatEuro(entry.amount)].filter(Boolean);
  return parts.length ? <span className="history-contribution">{parts.join(' · ')}</span> : null;
}

function EntryCard({ entry }) {
  const conf = CONFIDENCE[entry.confidence] || CONFIDENCE.suivi;
  const hasDetails = entry.contacts.length || entry.counterparts.length || entry.notes || entry.owner || entry.origin || entry.firstContact || entry.sources.length;
  const head = (
    <>
      <span className="history-entry-name">{entry.name}</span>
      <span className={`status-pill status-${entry.status}`}>{STATUS_LABEL[entry.status]}</span>
      <TierChip tier={entry.tier} />
      <Contribution entry={entry} />
      <span className={`history-confidence confidence-${entry.confidence}`} title={conf.title}>
        {conf.label}
      </span>
    </>
  );
  return (
    <li className="history-entry">
      {hasDetails ? (
        <details>
          <summary>{head}</summary>
          <div className="history-entry-body">
            {entry.amountDetails && <p className="history-amount-details">{entry.amountDetails}</p>}
            <dl className="history-facts">
              {entry.owner && (
                <>
                  <dt>Suivi par</dt>
                  <dd>{entry.owner}</dd>
                </>
              )}
              {entry.origin && (
                <>
                  <dt>Origine</dt>
                  <dd>{entry.origin}</dd>
                </>
              )}
              {entry.firstContact && (
                <>
                  <dt>Premier contact</dt>
                  <dd>{formatDate(entry.firstContact)}</dd>
                </>
              )}
            </dl>
            {entry.contacts.length > 0 && (
              <div>
                <h4>Contacts</h4>
                <ul className="history-contacts">
                  {entry.contacts.map((c, i) => (
                    <li key={i}>
                      <strong>{c.name || 'Contact'}</strong>
                      {c.role && <span className="muted"> · {c.role}</span>}
                      {c.email && (
                        <>
                          {' '}
                          · <a href={`mailto:${c.email}`}>{c.email}</a>
                        </>
                      )}
                      {c.phone && <> · {c.phone}</>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {entry.counterparts.length > 0 && (
              <div>
                <h4>Contreparties</h4>
                <ul className="history-list">
                  {entry.counterparts.map((c, i) => (
                    <li key={i}>{c}</li>
                  ))}
                </ul>
              </div>
            )}
            {entry.notes && <p className="history-notes">{entry.notes}</p>}
            {entry.sources.length > 0 && (
              <p className="history-sources small">
                Sources :{' '}
                {entry.sources.map((s, i) => (
                  <span key={s.url}>
                    {i > 0 && ' · '}
                    <a href={s.url} target="_blank" rel="noopener noreferrer">
                      {s.title}
                    </a>
                  </span>
                ))}
              </p>
            )}
          </div>
        </details>
      ) : (
        <div className="history-entry-plain">{head}</div>
      )}
    </li>
  );
}

// Partenaires signés au moins une fois : une ligne par partenaire, une colonne par saison
function LoyaltyTable({ seasons, entries }) {
  const rows = useMemo(() => {
    const map = new Map();
    for (const e of entries) {
      if (e.status !== 'signed') continue;
      const key = norm(e.name);
      const row = map.get(key) || { name: e.name, bySeason: {}, total: 0 };
      row.bySeason[e.season] = e;
      row.total += e.amount || 0;
      map.set(key, row);
    }
    return [...map.values()].sort(
      (a, b) => Object.keys(b.bySeason).length - Object.keys(a.bySeason).length || b.total - a.total || collator.compare(a.name, b.name)
    );
  }, [entries]);
  const ordered = [...seasons].reverse(); // chronologique de gauche à droite

  return (
    <div className="history-loyalty card">
      <h2>Partenaires au fil des saisons</h2>
      <p className="muted small">Partenaires signés au moins une saison, les plus fidèles en premier. Montant : total connu sur les saisons.</p>
      <div className="history-table-wrap">
        <table className="history-table">
          <thead>
            <tr>
              <th scope="col">Partenaire</th>
              {ordered.map((s) => (
                <th scope="col" key={s.code}>
                  {s.code}
                </th>
              ))}
              <th scope="col">Montant connu</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.name}>
                <th scope="row">{r.name}</th>
                {ordered.map((s) => {
                  const e = r.bySeason[s.code];
                  return (
                    <td key={s.code}>
                      {e ? (
                        <span className="history-cell" title={[e.tier, e.amount !== null && formatEuro(e.amount)].filter(Boolean).join(' · ') || 'Partenaire'}>
                          {e.tier ? <TierChip tier={e.tier} /> : <span aria-label="Partenaire">✓</span>}
                        </span>
                      ) : (
                        <span className="muted" aria-label="Non partenaire">
                          ·
                        </span>
                      )}
                    </td>
                  );
                })}
                <td className="history-amount">{r.total ? formatEuro(r.total) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function SponsoringHistorique() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [params, setParams] = useSearchParams();

  useEffect(() => {
    api
      .get('/sponsoring/history')
      .then((res) => setData(res.data))
      .catch((err) => setError(errorMessage(err, "Impossible de charger l'historique")));
  }, []);

  const seasons = data?.seasons || [];
  const seasonCode = seasons.some((s) => s.code === params.get('saison')) ? params.get('saison') : seasons[0]?.code;
  const season = seasons.find((s) => s.code === seasonCode);
  const status = params.get('statut') || 'signed';
  const search = params.get('q') || '';
  const update = (changes) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  };

  const seasonEntries = useMemo(() => (data?.entries || []).filter((e) => e.season === seasonCode), [data, seasonCode]);
  const shown = useMemo(() => {
    const q = norm(search);
    const rank = Object.fromEntries(['signed', 'negotiation', 'contacted', 'declined', 'to_contact'].map((s, i) => [s, i]));
    return seasonEntries
      .filter((e) => status === 'all' || e.status === status)
      .filter((e) => !q || norm(`${e.name} ${e.notes} ${e.owner} ${e.amountDetails}`).includes(q))
      .sort(
        (a, b) =>
          rank[a.status] - rank[b.status] ||
          (TIER_ORDER.indexOf(a.tier) + 1 || 99) - (TIER_ORDER.indexOf(b.tier) + 1 || 99) ||
          (b.amount || 0) - (a.amount || 0) ||
          collator.compare(a.name, b.name)
      );
  }, [seasonEntries, status, search]);

  return (
    <div className="sponsoring-history">
      <div className="page-header">
        <div>
          <h1>Historique du sponsoring</h1>
          <p className="muted">Saisons passées, reconstituées depuis le Drive · séparées du suivi en cours</p>
        </div>
        <div className="wiki-header-actions">
          <Link to="/sponsoring" className="btn btn-outline btn-sm">
            ← Saison en cours
          </Link>
        </div>
      </div>

      {error && <div className="alert alert-error" role="alert">{error}</div>}
      {!data && !error && <div className="loading" role="status">Chargement…</div>}
      {data && seasons.length === 0 && <p className="muted empty-state">Aucune saison passée n'a encore été importée.</p>}

      {data && seasons.length > 0 && (
        <>
          <p className="history-intro small">
            Reconstitué à partir des tableaux de suivi, des conventions signées, des reçus fiscaux et des factures retrouvés dans le Drive.
            Chaque fiche indique sa fiabilité : <strong>pièce signée</strong>, <strong>fichier de suivi</strong> ou <strong>déduit</strong>{' '}
            (à confirmer). Les montants ne comptent que ce qui a été retrouvé.
          </p>

          <div className="history-seasons" role="group" aria-label="Choisir une saison">
            {seasons.map((s) => (
              <button
                key={s.code}
                type="button"
                className={`kpi kpi-button ${s.code === seasonCode ? 'is-active' : ''}`}
                aria-pressed={s.code === seasonCode}
                onClick={() => update({ saison: s.code })}
              >
                <span className="kpi-label">
                  {s.code} · {s.period}
                </span>
                <strong className="kpi-value">{s.stats.amountSigned ? formatEuro(s.stats.amountSigned) : '—'}</strong>
                <span className="kpi-sub">
                  {s.stats.signed} partenaire{s.stats.signed > 1 ? 's' : ''} · {s.stats.count} fiche{s.stats.count > 1 ? 's' : ''}
                </span>
              </button>
            ))}
          </div>

          {season && (
            <section className="history-season" aria-labelledby="history-season-title">
              <div className="history-season-head">
                <h2 id="history-season-title">
                  {season.label} <span className="muted">({season.period})</span>
                </h2>
                <p className="muted small">
                  {Object.entries(season.stats.byTier)
                    .sort((a, b) => TIER_ORDER.indexOf(a[0]) - TIER_ORDER.indexOf(b[0]))
                    .map(([tier, n]) => `${n} ${tier}`)
                    .join(' · ') || 'Rangs non renseignés'}
                  {season.stats.signed > season.stats.signedWithAmount &&
                    ` · montant inconnu pour ${season.stats.signed - season.stats.signedWithAmount} partenaire(s)`}
                </p>
                {season.sources.length > 0 && (
                  <p className="history-sources small">
                    Fichiers de la saison :{' '}
                    {season.sources.map((s, i) => (
                      <span key={s.url}>
                        {i > 0 && ' · '}
                        <a href={s.url} target="_blank" rel="noopener noreferrer">
                          {s.title}
                        </a>
                      </span>
                    ))}
                  </p>
                )}
              </div>

              <div className="filters">
                <button type="button" className={`filter ${status === 'all' ? 'filter-active' : ''}`} onClick={() => update({ statut: 'all' })}>
                  Tous <span className="filter-count">{season.stats.count}</span>
                </button>
                {FILTER_ORDER.map((key) => SPONSOR_STATUSES.find((s) => s.key === key)).map((s) => (
                  <button
                    key={s.key}
                    type="button"
                    className={`filter ${status === s.key ? 'filter-active' : ''}`}
                    onClick={() => update({ statut: s.key === 'signed' ? null : s.key })}
                    disabled={!season.stats.byStatus[s.key]}
                  >
                    <span className={`status-dot status-${s.key}`} aria-hidden="true" />
                    {s.label} <span className="filter-count">{season.stats.byStatus[s.key] || 0}</span>
                  </button>
                ))}
              </div>
              <div className="results-bar">
                <span className="muted small">
                  {shown.length} fiche{shown.length > 1 ? 's' : ''}
                </span>
                <input
                  type="search"
                  className="search search-sm"
                  placeholder="Rechercher…"
                  aria-label="Rechercher dans la saison"
                  value={search}
                  onChange={(e) => update({ q: e.target.value })}
                />
              </div>
              {shown.length === 0 ? (
                <p className="muted empty-state">Aucune fiche pour ce filtre.</p>
              ) : (
                <ul className="history-entries">
                  {shown.map((e) => (
                    <EntryCard key={e.id} entry={e} />
                  ))}
                </ul>
              )}
            </section>
          )}

          <LoyaltyTable seasons={seasons} entries={data.entries} />
        </>
      )}
    </div>
  );
}
