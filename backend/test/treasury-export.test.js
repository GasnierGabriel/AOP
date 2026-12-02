// Export de la trésorerie et des notes de frais vers le Drive : onglets (sans IBAN), dossier des justificatifs, envoi de fichier
const test = require('node:test');
const assert = require('node:assert/strict');
const { treasuryTabs, expenseTabs, receiptFolderName } = require('../src/treasuryExport/sheets');
const { createExporter, ExportError } = require('../src/sponsoringExport/exporter');

const season = { start: '2026-09-01', end: '2027-08-31', label: '2026-2027' };

test('trésorerie : soldes au centime, opérations, saison par catégorie hors virements, journal', () => {
  const accounts = [
    { id: 1, name: 'Compte courant', bank: 'CM', opening_balance: '8250.40', opening_date: '2026-09-01', total: '2369.65', reconciled_total: '2500.00', unreconciled_count: '2', last_date: '2026-11-28', archived: false },
    { id: 2, name: 'Livret', bank: null, opening_balance: '0.00', opening_date: '2026-10-01', total: '100.00', reconciled_total: '0', unreconciled_count: '1', last_date: '2026-11-29', archived: false },
  ];
  const operations = [
    { id: 4, op_date: '2026-11-29', account_name: 'Livret', label: 'Virement', amount: '100.00', transfer_group: 'x', peer_account_name: 'Compte courant', reconciled: false, created_at: '2026-11-29T10:00:00Z', updated_at: '2026-11-29T10:00:00Z' },
    { id: 3, op_date: '2026-11-29', account_name: 'Compte courant', label: 'Virement', amount: '-100.00', transfer_group: 'x', peer_account_name: 'Livret', reconciled: false, created_at: '2026-11-29T10:00:00Z', updated_at: '2026-11-29T10:00:00Z' },
    { id: 2, op_date: '2026-11-12', account_name: 'Compte courant', label: 'Roulements', amount: '-30.35', category_name: 'Pièces', pole_name: 'Technique', reconciled: true, created_at: '2026-11-12T10:00:00Z', updated_at: '2026-11-12T10:00:00Z' },
    { id: 1, op_date: '2026-10-03', account_name: 'Compte courant', label: 'Safran', amount: '2500.00', category_name: 'Sponsoring', sponsor_name: 'Safran', reconciled: true, created_at: '2026-10-03T10:00:00Z', updated_at: '2026-10-03T10:00:00Z' },
  ];
  const log = [{ created_at: '2026-11-29T10:00:00Z', full_name: 'Gabriel', via_mcp: true, action: 'transfer.create', summary: 'Virement de 100 €' }];
  const [summary, ops, cats, journal] = treasuryTabs({ accounts, operations, log }, { season, updatedLabel: '2 décembre 2026', sourceUrl: 'https://x/tresorerie' });
  assert.deepEqual(summary.rows[0].slice(0, 5), ['Compte courant', 'CM', 10620.05, 10750.4, 2]);
  assert.deepEqual(summary.rows[2].slice(2, 5), [10720.05, 10750.4, 3]); // total des comptes actifs
  assert.equal(summary.cents, true);
  assert.equal(ops.rows.length, 4);
  assert.deepEqual(ops.rows[2].slice(0, 9), ['2026-11-12', 'Compte courant', 'Roulements', -30.35, 'Sortie', 'Pièces', 'Technique', '', 'Oui']);
  assert.equal(ops.rows[0][9], 'Compte courant'); // virement : compte d'en face
  assert.equal(cats.title, 'Saison 2026-2027');
  assert.deepEqual(cats.rows.map((r) => r[0]), ['Sponsoring', 'Pièces', 'Total']); // virements exclus
  assert.deepEqual(cats.rows[2].slice(1, 4), [2500, 30.35, 2469.65]);
  assert.deepEqual(journal.rows[0].slice(1, 4), ['Gabriel', 'Oui', 'Virement entre comptes']);
});

test('notes de frais : jamais d’IBAN, statuts, dossier des justificatifs', () => {
  const reports = [
    { reference: 'NDF-2026-0002', created_at: '2026-12-02T10:00:00Z', submitter_name: 'Jeanne Martin', submitter_email: 'j@x.org', is_external: true, title: 'Péage', expense_date: '2026-11-20', amount: '42.50', status: 'paid', decided_at: '2026-12-02T11:00:00Z', files_count: '2', folder_url: 'https://drive/f', treasury_operation_id: 7, iban: 'FR7630006000011234567890189' },
    { reference: 'NDF-2026-0001', created_at: '2026-12-01T10:00:00Z', submitter_name: 'Paul', submitter_email: 'p@x.org', is_external: false, title: 'Essence', expense_date: '2026-11-18', amount: '20.00', status: 'needs_info', files_count: '1' },
  ];
  const events = [{ reference: 'NDF-2026-0002', created_at: '2026-12-02T10:00:00Z', actor_name: 'Jeanne Martin', kind: 'submitted', status: 'submitted' }];
  const tabs = expenseTabs({ reports, events }, { updatedLabel: 'x', sourceUrl: 'y' });
  const flat = JSON.stringify(tabs);
  assert.doesNotMatch(flat, /30006000011234567890/);
  assert.doesNotMatch(flat, /IBAN(?! ne sont)/); // seule mention : « Les IBAN ne sont jamais exportés »
  const [summary, notes, history] = tabs;
  assert.deepEqual(summary.rows.find((r) => r[0] === 'Remboursée'), ['Remboursée', 1, 42.5]);
  assert.deepEqual(summary.rows.find((r) => r[0] === 'Total'), ['Total', 2, 62.5]);
  assert.deepEqual(notes.rows[0].slice(0, 10), ['NDF-2026-0002', '2026-12-02', 'Jeanne Martin', 'j@x.org', 'Oui', 'Péage', '2026-11-20', 42.5, '', 'Remboursée']);
  assert.deepEqual(notes.rows[0].slice(12, 15), [2, 'https://drive/f', 'Oui']);
  assert.deepEqual(history.rows[0].slice(2, 5), ['Jeanne Martin', 'Déposée', 'Soumise']);
  assert.equal(receiptFolderName({ reference: 'NDF-2026-0002', submitter_name: 'Jeanne / Martin', title: 'Péage\nretour' }), 'NDF-2026-0002 – Jeanne Martin – Péage retour');
});

test('envoi d’un justificatif dans le Drive (multipart) et corbeille non bloquante', async () => {
  const calls = [];
  const call = async (method, url, opts = {}) => {
    calls.push({ method, url, opts });
    if (opts.body?.trashed) throw new ExportError('Google 403 : The user does not have sufficient permissions');
    if (url.endsWith('/files') && method === 'POST') return { id: 'f-1' };
    return { files: [] };
  };
  const exporter = createExporter({ call, driveUrl: 'https://g/drive/v3', uploadUrl: 'https://g/upload/drive/v3' });
  const id = await exporter.upload('dossier', { name: 'ticket.pdf', mime: 'application/pdf', data: Buffer.from('%PDF-1.4 test') });
  assert.equal(id, 'f-1');
  const up = calls[0];
  assert.equal(up.url, 'https://g/upload/drive/v3/files');
  assert.equal(up.opts.params.uploadType, 'multipart');
  assert.match(up.opts.raw.contentType, /^multipart\/related; boundary=pericles-/);
  const body = up.opts.raw.data.toString();
  assert.match(body, /"name":"ticket.pdf","parents":\["dossier"\]/);
  assert.match(body, /Content-Type: application\/pdf\r\n\r\n%PDF-1.4 test\r\n--pericles-/);
});

test('vérification d’une copie dans le Drive : présente, à la corbeille, introuvable', async () => {
  const files = { a: { id: 'a', trashed: false, size: '129029' }, b: { id: 'b', trashed: true, size: '10' } };
  const call = async (method, url) => {
    const id = decodeURIComponent(url.split('/').pop());
    if (!files[id]) throw new ExportError('Google 404 : File not found');
    return files[id];
  };
  const exporter = createExporter({ call, driveUrl: 'https://g/drive/v3' });
  assert.deepEqual(await exporter.fileInfo('a'), { exists: true, size: 129029 });
  assert.deepEqual(await exporter.fileInfo('b'), { exists: false, size: 10 });
  assert.deepEqual(await exporter.fileInfo('zz'), { exists: false, size: null });
});
