// Contenu de l'export (logique pure, testée) : un onglet par vue, valeurs brutes (aucune formule interprétée).
const STATUS = { signed: 'Signé', negotiation: 'En négociation', contacted: 'Contacté', to_contact: 'À contacter', declined: 'Refusé' };
const STATUS_ORDER = Object.keys(STATUS);
const CONTRIBUTION = { money: 'Argent', material: 'Matériel', service: 'Service', mixed: 'Mixte' };

const day = (value) => (value ? String(value instanceof Date ? value.toISOString() : value).slice(0, 10) : '');
const amountOf = (s) => (s.amount === null || s.amount === undefined ? '' : Number(s.amount));
const owner = (s) => s.owner?.fullName || s.ownerExternal || '';

function sortSponsors(sponsors) {
  return [...sponsors].sort(
    (a, b) =>
      STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) ||
      (b.tier?.position ?? -1) - (a.tier?.position ?? -1) ||
      a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' })
  );
}

const isLate = (c, today) => !c.done && c.dueDate && day(c.dueDate) < today;

/**
 * Onglets de l'export. sponsors : format de l'API (routes/sponsoring.js, formatSponsor).
 * Chaque onglet : { title, headers, rows, money: [index de colonne en €], wide: [colonnes de texte long], filter }
 */
function buildTabs(sponsors, { today, updatedLabel, sourceUrl }) {
  const sorted = sortSponsors(sponsors);

  const partners = {
    title: 'Partenaires',
    headers: [
      'Partenaire', 'Statut', 'Rang', "Type d'apport", 'Montant / valeur (€)', "Détail de l'apport", 'Responsable',
      'Contact principal', 'Fonction', 'Mail', 'Téléphone', 'Prochaine relance', 'Contreparties faites', 'Site web', 'Notes', 'Modifié le',
    ],
    rows: sorted.map((s) => {
      const main = s.contacts[0] || {};
      const done = s.counterparts.filter((c) => c.done).length;
      return [
        s.name, STATUS[s.status] || s.status, s.tier?.name || '', CONTRIBUTION[s.contributionType] || '', amountOf(s), s.contributionDetails || '',
        owner(s), main.name || '', main.role || '', main.email || '', main.phone || '', day(s.nextActionDate),
        s.counterparts.length ? `${done} / ${s.counterparts.length}` : '', s.website || '', s.notes || '', day(s.updatedAt),
      ];
    }),
    money: [4],
    wide: [5, 14],
    filter: true,
  };

  const contacts = {
    title: 'Contacts',
    headers: ['Partenaire', 'Statut', 'Nom', 'Fonction', 'Mail', 'Téléphone', 'Contact principal'],
    rows: sorted.flatMap((s) =>
      s.contacts.map((c, i) => [s.name, STATUS[s.status] || s.status, c.name || '', c.role || '', c.email || '', c.phone || '', i === 0 ? 'Oui' : ''])
    ),
    money: [],
    wide: [],
    filter: true,
  };

  const counterparts = {
    title: 'Contreparties',
    headers: ['Partenaire', 'Rang', 'Contrepartie', 'Précisions', 'Échéance', 'Faite', 'Faite le', 'En retard'],
    rows: sorted.flatMap((s) =>
      s.counterparts.map((c) => [
        s.name, s.tier?.name || '', c.label, c.details || '', day(c.dueDate), c.done ? 'Oui' : 'Non', day(c.doneAt), isLate(c, today) ? 'Oui' : '',
      ])
    ),
    money: [],
    wide: [3],
    filter: true,
  };

  const byStatus = STATUS_ORDER.map((status) => {
    const list = sponsors.filter((s) => s.status === status);
    const total = list.reduce((sum, s) => sum + (Number(s.amount) || 0), 0);
    return [STATUS[status], list.length, total];
  });
  const lateCount = sponsors.reduce((n, s) => n + s.counterparts.filter((c) => isLate(c, today)).length, 0);
  const summary = {
    title: 'Résumé',
    headers: ['Statut', 'Partenaires', 'Montant / valeur (€)'],
    rows: [
      ...byStatus,
      ['Total', sponsors.length, byStatus.reduce((sum, r) => sum + r[2], 0)],
      [],
      ['Contreparties en retard', lateCount, ''],
      ['Mis à jour le', updatedLabel, ''],
      ['Source', sourceUrl, ''],
      ['', "Fichier régénéré chaque jour par Périclès : les modifications faites ici sont écrasées. Les données se modifient dans Périclès.", ''],
    ],
    money: [2],
    wide: [],
    filter: false,
  };

  return [summary, partners, contacts, counterparts];
}

module.exports = { STATUS, CONTRIBUTION, buildTabs, sortSponsors };
