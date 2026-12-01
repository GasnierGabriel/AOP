// Export du sponsoring vers Google Sheets : contenu des onglets, et déroulé face à un faux Google (Drive + Sheets)
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildTabs } = require('../src/sponsoringExport/sheet');
const { createExporter } = require('../src/sponsoringExport/exporter');
const config = require('../src/sponsoringExport/config');

const sponsor = (over) => ({
  id: 1,
  name: 'Acme',
  status: 'signed',
  contributionType: 'money',
  amount: 1500,
  contributionDetails: '',
  contacts: [],
  website: '',
  owner: null,
  ownerExternal: '',
  tier: null,
  nextActionDate: null,
  notes: '',
  counterparts: [],
  updatedAt: '2026-11-30T10:00:00.000Z',
  ...over,
});

const SPONSORS = [
  sponsor({ id: 1, name: 'Zeta', status: 'contacted', amount: null, owner: { id: 3, fullName: 'Léa Martin' } }),
  sponsor({
    id: 2,
    name: '=HYPERLINK("http://x")', // texte qui ressemble à une formule : écrit tel quel (RAW)
    status: 'signed',
    tier: { name: 'Or', position: 3 },
    contacts: [
      { name: 'Jean Dupont', role: 'Marketing', email: 'jean@acme.fr', phone: '06 00 00 00 00' },
      { name: 'Assistante', role: '', email: 'contact@acme.fr', phone: '' },
    ],
    counterparts: [
      { label: 'Logo sur la voiture', details: '', dueDate: '2026-10-01', done: false, doneAt: null },
      { label: 'Post LinkedIn', details: 'Après la compétition', dueDate: '2026-12-15', done: false, doneAt: null },
      { label: 'Invitation', details: '', dueDate: null, done: true, doneAt: '2026-11-02T09:00:00.000Z' },
    ],
  }),
  sponsor({ id: 3, name: 'Bravo', status: 'signed', amount: 500, tier: { name: 'Bronze', position: 1 }, contributionType: 'material' }),
];

test('onglets : résumé par statut, partenaires triés (signés, rang), contacts et contreparties à plat', () => {
  const tabs = buildTabs(SPONSORS, { today: '2026-12-01', updatedLabel: '1 décembre 2026 à 06:00', sourceUrl: 'https://pericles.arece.eu/sponsoring' });
  assert.deepEqual(tabs.map((t) => t.title), ['Résumé', 'Partenaires', 'Contacts', 'Contreparties']);
  const [summary, partners, contacts, counterparts] = tabs;

  assert.deepEqual(summary.rows[0], ['Signé', 2, 2000]); // 1500 + 500 (montants signés)
  assert.deepEqual(summary.rows.find((r) => r[0] === 'Total'), ['Total', 3, 2000]);
  assert.deepEqual(summary.rows.find((r) => r[0] === 'Contreparties en retard'), ['Contreparties en retard', 1, '']);

  // Signés d'abord (rang le plus élevé en premier), puis les autres statuts
  assert.deepEqual(partners.rows.map((r) => r[0]), ['=HYPERLINK("http://x")', 'Bravo', 'Zeta']);
  const top = partners.rows[0];
  assert.equal(top[1], 'Signé');
  assert.equal(top[2], 'Or');
  assert.equal(top[4], 1500); // nombre, formaté en € par la feuille
  assert.equal(top[7], 'Jean Dupont'); // contact principal
  assert.equal(top[12], '1 / 3'); // contreparties faites
  assert.equal(partners.rows[2][4], ''); // montant inconnu : cellule vide
  assert.equal(partners.rows[2][6], 'Léa Martin');
  assert.equal(partners.rows[1][3], 'Matériel');
  assert.ok(partners.rows.every((r) => r.length === partners.headers.length));

  assert.equal(contacts.rows.length, 2);
  assert.deepEqual(contacts.rows[0].slice(2), ['Jean Dupont', 'Marketing', 'jean@acme.fr', '06 00 00 00 00', 'Oui']);
  assert.equal(contacts.rows[1][6], '');

  assert.equal(counterparts.rows.length, 3);
  assert.deepEqual(counterparts.rows.map((r) => [r[2], r[5], r[7]]), [
    ['Logo sur la voiture', 'Non', 'Oui'], // échéance passée, pas faite : en retard
    ['Post LinkedIn', 'Non', ''],
    ['Invitation', 'Oui', ''],
  ]);
  assert.equal(counterparts.rows[2][6], '2026-11-02');
});

// Faux Google : dossiers et fichiers en mémoire, appels enregistrés
function fakeGoogle() {
  const files = new Map(); // id -> { id, name, mimeType, parents, createdTime, trashed }
  const sheets = new Map(); // spreadsheetId -> [{ sheetId, title }]
  const calls = [];
  let n = 0;
  const add = (meta) => {
    n += 1;
    const id = `f${n}`;
    files.set(id, { id, createdTime: '2026-12-01T05:00:00.000Z', trashed: false, ...meta });
    if (meta.mimeType === 'application/vnd.google-apps.spreadsheet') sheets.set(id, [{ sheetId: 0, title: 'Sheet1' }]);
    return id;
  };
  const call = async (method, url, { params = {}, body } = {}) => {
    const path = url.replace(/^https?:\/\/[^/]+/, '');
    calls.push({ method, path, params, body });
    if (method === 'GET' && path === '/drive/v3/files') {
      const q = params.q;
      const parent = /'([^']+)' in parents/.exec(q)[1];
      const name = /name = '([^']+)'/.exec(q)?.[1];
      const mime = /mimeType = '([^']+)'/.exec(q)[1];
      const before = /createdTime < '([^']+)'/.exec(q)?.[1];
      return {
        files: [...files.values()].filter(
          (f) => !f.trashed && f.parents.includes(parent) && f.mimeType === mime && (!name || f.name === name) && (!before || f.createdTime < before)
        ),
      };
    }
    if (method === 'POST' && path === '/drive/v3/files') return { id: add({ name: body.name, mimeType: body.mimeType, parents: body.parents }) };
    let m = /^\/drive\/v3\/files\/([^/]+)\/copy$/.exec(path);
    if (method === 'POST' && m) {
      const src = files.get(m[1]);
      return { id: add({ name: body.name, mimeType: src.mimeType, parents: body.parents }) };
    }
    m = /^\/drive\/v3\/files\/([^/]+)$/.exec(path);
    if (method === 'PATCH' && m) {
      files.get(m[1]).trashed = body.trashed;
      return { id: m[1] };
    }
    m = /^\/v4\/spreadsheets\/([^/:]+)(.*)$/.exec(path);
    if (m) {
      const [, id, rest] = m;
      const tabs = sheets.get(id);
      if (method === 'GET' && rest === '') return { sheets: tabs.map((t) => ({ properties: t })) };
      if (rest === ':batchUpdate') {
        for (const r of body.requests) {
          if (r.addSheet) tabs.push({ sheetId: tabs.length + 100, title: r.addSheet.properties.title });
          if (r.deleteSheet) tabs.splice(tabs.findIndex((t) => t.sheetId === r.deleteSheet.sheetId), 1);
        }
        return {};
      }
      return {}; // values:batchClear, values:batchUpdate
    }
    throw new Error(`appel inattendu ${method} ${path}`);
  };
  return { call, files, sheets, calls, add };
}

test('premier export : fichier et dossier d’archives créés, onglets écrits en RAW, copie datée ; ré-export du jour remplacé', async () => {
  const g = fakeGoogle();
  const folder = g.add({ name: 'S27', mimeType: 'application/vnd.google-apps.folder', parents: ['drive'] });
  // Archive vieille de plus de 90 jours, à mettre à la corbeille
  const exporter = createExporter({ call: g.call, driveUrl: 'https://g/drive/v3', sheetsUrl: 'https://g/v4/spreadsheets' });
  const now = new Date('2026-12-01T05:30:00.000Z'); // 6 h 30 à Paris

  const first = await exporter.run(SPONSORS, { folderId: folder, now, sourceUrl: 'https://pericles.arece.eu/sponsoring' });
  assert.equal(first.created, true);
  assert.equal(first.archiveName, `${config.ARCHIVE_PREFIX}2026-12-01`);
  const sheetFile = g.files.get(first.fileId);
  assert.equal(sheetFile.name, config.FILE_NAME);
  assert.deepEqual(sheetFile.parents, [folder]);
  assert.deepEqual(g.sheets.get(first.fileId).map((t) => t.title).sort(), ['Contacts', 'Contreparties', 'Partenaires', 'Résumé']); // « Sheet1 » retiré

  const write = g.calls.find((c) => c.path.endsWith('/values:batchUpdate'));
  assert.equal(write.body.valueInputOption, 'RAW');
  assert.equal(write.body.data[1].values[1][0], '=HYPERLINK("http://x")');
  assert.ok(g.calls.every((c) => !c.path.startsWith('/drive') || c.params.supportsAllDrives === 'true'));

  const archives = [...g.files.values()].find((f) => f.name === config.ARCHIVE_FOLDER_NAME);
  assert.deepEqual(archives.parents, [folder]);
  const copies = () => [...g.files.values()].filter((f) => f.parents.includes(archives.id) && !f.trashed);
  assert.deepEqual(copies().map((f) => f.name), [`${config.ARCHIVE_PREFIX}2026-12-01`]);

  // Archive ancienne + nouvel export le même jour (bouton « Exporter maintenant »)
  g.add({ name: `${config.ARCHIVE_PREFIX}2026-08-01`, mimeType: 'application/vnd.google-apps.spreadsheet', parents: [archives.id], createdTime: '2026-08-01T05:00:00.000Z' });
  const second = await exporter.run(SPONSORS, { folderId: folder, now, sourceUrl: 'x' });
  assert.equal(second.created, false);
  assert.equal(second.fileId, first.fileId); // même fichier, même lien
  assert.equal(second.trashed, 1);
  assert.deepEqual(copies().map((f) => f.name), [`${config.ARCHIVE_PREFIX}2026-12-01`]); // une seule copie du jour
  assert.equal([...g.files.values()].filter((f) => f.trashed).length, 2); // ancienne copie du jour + archive de août
});

test('dossier non configuré : erreur claire, aucun appel', async () => {
  const g = fakeGoogle();
  const exporter = createExporter({ call: g.call });
  await assert.rejects(exporter.run([], { folderId: '' }), /SPONSORING_EXPORT_FOLDER_ID/);
  assert.equal(g.calls.length, 0);
});
