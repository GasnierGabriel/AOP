// Contenu des exports Google Sheets de la trésorerie et des notes de frais (logique pure, testée).
// Chaque onglet : { title, headers, rows, money: [colonnes en €], cents: true (montants au centime), wide: [texte long], filter }.
// Jamais d'IBAN dans les exports (il est effacé de Périclès 90 jours après la clôture : une copie dans le Drive le garderait).

const EXPENSE_STATUS = {
  submitted: 'Soumise',
  reviewing: 'En vérification',
  needs_info: 'À compléter',
  approved: 'Validée',
  paid: 'Remboursée',
  rejected: 'Refusée',
};
const LOG_ACTION = {
  'operation.create': 'Ajout',
  'operation.update': 'Modification',
  'operation.delete': 'Suppression',
  'transfer.create': 'Virement entre comptes',
  'account.create': 'Nouveau compte',
  'account.update': 'Compte modifié',
  'account.delete': 'Compte supprimé',
  'category.delete': 'Catégorie supprimée',
};
const EVENT = {
  submitted: 'Déposée',
  completed: 'Complétée par le demandeur',
  status: 'Changement de statut',
  message: 'Message au demandeur',
  internal: 'Note interne',
  expense: 'Remboursement en trésorerie',
  edited: 'Modification',
  iban_erased: 'IBAN effacé',
};

const day = (v) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : '');
const euros = (cents) => Math.round(cents) / 100;
const cents = (v) => Math.round(Number(v || 0) * 100);
const NOTE = 'Fichier régénéré chaque jour par Périclès : les modifications faites ici sont écrasées. Les données se modifient dans Périclès.';

/**
 * Trésorerie. data : { accounts, operations, categories, log } (lignes SQL, voir index.js) ; season : { start, end, label }.
 */
function treasuryTabs({ accounts, operations, log }, { season, updatedLabel, sourceUrl }) {
  const active = accounts.filter((a) => !a.archived);
  const summary = {
    title: 'Résumé',
    headers: ['Compte', 'Banque', 'Solde (€)', 'Solde pointé (€)', 'Opérations à pointer', 'Dernière opération', 'Solde de départ (€)', 'Au'],
    rows: [
      ...accounts.map((a) => [
        a.archived ? `${a.name} (archivé)` : a.name,
        a.bank || '',
        euros(cents(a.opening_balance) + cents(a.total)),
        euros(cents(a.opening_balance) + cents(a.reconciled_total)),
        Number(a.unreconciled_count || 0),
        day(a.last_date),
        euros(cents(a.opening_balance)),
        day(a.opening_date),
      ]),
      [
        'Total des comptes actifs',
        '',
        euros(active.reduce((s, a) => s + cents(a.opening_balance) + cents(a.total), 0)),
        euros(active.reduce((s, a) => s + cents(a.opening_balance) + cents(a.reconciled_total), 0)),
        active.reduce((n, a) => n + Number(a.unreconciled_count || 0), 0),
        '',
        '',
        '',
      ],
      [],
      ['Mis à jour le', updatedLabel],
      ['Source', sourceUrl],
      ['', NOTE],
    ],
    money: [2, 3, 6],
    cents: true,
    wide: [],
    filter: false,
  };

  const ops = {
    title: 'Opérations',
    headers: [
      'Date', 'Compte', 'Libellé', 'Montant (€)', 'Sens', 'Catégorie', 'Pôle', 'Partenaire', 'Pointée', 'Virement avec',
      'Notes', 'Ajoutée par', 'Ajoutée le', 'Modifiée par', 'Modifiée le', 'N°',
    ],
    rows: operations.map((o) => [
      day(o.op_date), o.account_name, o.label, euros(cents(o.amount)), Number(o.amount) > 0 ? 'Entrée' : 'Sortie',
      o.category_name || '', o.pole_name || '', o.sponsor_name || '', o.reconciled ? 'Oui' : 'Non', o.peer_account_name || '',
      o.notes || '', o.created_by_name || '', day(o.created_at), o.updated_by_name || '', day(o.updated_at), o.id,
    ]),
    money: [3],
    cents: true,
    wide: [2, 10],
    filter: true,
  };

  // Saison en cours, hors virements entre comptes
  const inSeason = operations.filter((o) => !o.transfer_group && day(o.op_date) >= season.start && day(o.op_date) <= season.end);
  const byCat = new Map();
  for (const o of inSeason) {
    const key = o.category_name || 'Sans catégorie';
    const row = byCat.get(key) || { name: key, in: 0, out: 0, n: 0 };
    if (Number(o.amount) > 0) row.in += cents(o.amount);
    else row.out -= cents(o.amount);
    row.n += 1;
    byCat.set(key, row);
  }
  const catRows = [...byCat.values()].sort((a, b) => b.in + b.out - (a.in + a.out));
  const categories = {
    title: `Saison ${season.label}`,
    headers: ['Catégorie', 'Entrées (€)', 'Sorties (€)', 'Solde (€)', 'Opérations'],
    rows: [
      ...catRows.map((r) => [r.name, euros(r.in), euros(r.out), euros(r.in - r.out), r.n]),
      [
        'Total',
        euros(catRows.reduce((s, r) => s + r.in, 0)),
        euros(catRows.reduce((s, r) => s + r.out, 0)),
        euros(catRows.reduce((s, r) => s + r.in - r.out, 0)),
        catRows.reduce((s, r) => s + r.n, 0),
      ],
    ],
    money: [1, 2, 3],
    cents: true,
    wide: [],
    filter: false,
  };

  const journal = {
    title: 'Journal',
    headers: ['Date', 'Membre', 'Via assistant IA', 'Action', 'Détail'],
    rows: log.map((l) => [
      new Date(l.created_at).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' }),
      l.full_name || '',
      l.via_mcp ? 'Oui' : '',
      LOG_ACTION[l.action] || l.action,
      l.summary,
    ]),
    money: [],
    wide: [4],
    filter: true,
  };

  return [summary, ops, categories, journal];
}

/**
 * Notes de frais. reports : lignes SQL (sans IBAN) avec files_count, folder_url ; events : historique.
 */
function expenseTabs({ reports, events }, { updatedLabel, sourceUrl }) {
  const byStatus = Object.keys(EXPENSE_STATUS).map((key) => {
    const list = reports.filter((r) => r.status === key);
    return [EXPENSE_STATUS[key], list.length, euros(list.reduce((s, r) => s + cents(r.amount), 0))];
  });
  const summary = {
    title: 'Résumé',
    headers: ['Statut', 'Notes de frais', 'Montant (€)'],
    rows: [
      ...byStatus,
      ['Total', reports.length, euros(reports.reduce((s, r) => s + cents(r.amount), 0))],
      [],
      ['Mis à jour le', updatedLabel, ''],
      ['Source', sourceUrl, ''],
      ['', `${NOTE} Les IBAN ne sont jamais exportés.`, ''],
    ],
    money: [2],
    cents: true,
    wide: [],
    filter: false,
  };
  const notes = {
    title: 'Notes de frais',
    headers: [
      'Référence', 'Déposée le', 'Demandeur', 'Mail', 'Externe', 'Objet', 'Date de la dépense', 'Montant (€)', 'Pôle', 'Statut',
      'Dernier message du bureau', 'Clôturée le', 'Justificatifs', 'Dossier des justificatifs', 'Remboursement en trésorerie', 'Détails',
    ],
    rows: reports.map((r) => [
      r.reference, day(r.created_at), r.submitter_name, r.submitter_email, r.is_external ? 'Oui' : 'Non', r.title, day(r.expense_date),
      euros(cents(r.amount)), r.pole_name || '', EXPENSE_STATUS[r.status] || r.status, r.status_message || '', day(r.decided_at),
      Number(r.files_count || 0), r.folder_url || '', r.treasury_operation_id ? 'Oui' : 'Non', r.description || '',
    ]),
    money: [7],
    cents: true,
    wide: [10, 15],
    filter: true,
  };
  const history = {
    title: 'Historique',
    headers: ['Référence', 'Date', 'Par', 'Événement', 'Statut', 'Message', 'Interne au bureau'],
    rows: events.map((e) => [
      e.reference,
      new Date(e.created_at).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' }),
      e.actor_name || e.full_name || '',
      EVENT[e.kind] || e.kind,
      e.status ? EXPENSE_STATUS[e.status] || e.status : '',
      e.note || '',
      e.internal ? 'Oui' : '',
    ]),
    money: [],
    wide: [5],
    filter: true,
  };
  return [summary, notes, history];
}

// Nom du dossier Drive des justificatifs d'une note : « NDF-2026-0004 – Jeanne Martin – Péage Silverstone »
const receiptFolderName = (r) =>
  `${r.reference} – ${r.submitter_name} – ${r.title}`.replace(/[\\/\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').slice(0, 150).trim();

module.exports = { treasuryTabs, expenseTabs, receiptFolderName, EXPENSE_STATUS };
