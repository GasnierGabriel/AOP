// Export quotidien de la trésorerie et des notes de frais vers le Drive partagé du bureau (Bureau › Trésorerie › S27),
// sur le modèle de l'export du sponsoring : deux Google Sheets « à jour » (même lien chaque jour) avec une copie datée
// par jour, et les justificatifs des notes de frais copiés une fois (un dossier par note). Jamais d'IBAN exporté.
// Désactivé tant que TREASURY_EXPORT_FOLDER_ID est vide. Identifiants : le compte de service de Périclès, qui doit être
// « Gestionnaire de contenu » du dossier (« Contributeur » suffit, mais les anciennes copies ne vont pas à la corbeille).
const { query } = require('../db');
const { createExporter } = require('../sponsoringExport/exporter');
const { treasuryTabs, expenseTabs, receiptFolderName } = require('./sheets');

const FOLDER_ID = (process.env.TREASURY_EXPORT_FOLDER_ID || '').trim();
const HOUR = Number(process.env.TREASURY_EXPORT_HOUR ?? 6); // heure de Paris
const ARCHIVE_DAYS = Math.max(1, Number(process.env.TREASURY_EXPORT_ARCHIVE_DAYS) || 90);
const MAX_AUTO_ATTEMPTS = 3;
const CHECK_EVERY_MS = 10 * 60 * 1000;
const PUBLIC_URL = (process.env.PUBLIC_URL || 'http://localhost').replace(/\/+$/, '');
const RECEIPTS_FOLDER = 'Justificatifs notes de frais';

const isEnabled = () => Boolean(FOLDER_ID) && process.env.TREASURY_EXPORT !== 'off';
const folderUrl = (id) => `https://drive.google.com/drive/folders/${encodeURIComponent(id)}`;
const sheetUrl = (id) => `https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}/edit`;
const parisToday = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(now);
const parisHour = (now = new Date()) =>
  Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hour: '2-digit', hourCycle: 'h23' }).format(now));
const seasonOf = (iso) => {
  const [y, m] = iso.split('-').map(Number);
  const start = m >= 9 ? y : y - 1;
  return { start: `${start}-09-01`, end: `${start + 1}-08-31`, label: `${start}-${start + 1}` };
};

const TARGETS = {
  treasury: {
    fileName: 'Trésorerie – export Périclès (à jour)',
    archiveFolderName: 'Archives export Périclès',
    archivePrefix: 'Trésorerie – export ',
    archiveDays: ARCHIVE_DAYS,
    folderSetting: 'TREASURY_EXPORT_FOLDER_ID',
  },
  expenses: {
    fileName: 'Notes de frais – export Périclès (à jour)',
    archiveFolderName: 'Archives export Périclès',
    archivePrefix: 'Notes de frais – export ',
    archiveDays: ARCHIVE_DAYS,
    folderSetting: 'TREASURY_EXPORT_FOLDER_ID',
  },
};

/* ---------- Données ---------- */

async function loadTreasury() {
  const [accounts, operations, log] = await Promise.all([
    query(
      `SELECT a.*, COALESCE(SUM(o.amount), 0) AS total, COALESCE(SUM(o.amount) FILTER (WHERE o.reconciled), 0) AS reconciled_total,
              COUNT(o.id) FILTER (WHERE NOT o.reconciled) AS unreconciled_count, MAX(o.op_date) AS last_date
         FROM treasury_accounts a LEFT JOIN treasury_operations o ON o.account_id = a.id
        GROUP BY a.id ORDER BY a.archived, a.position, a.id`
    ),
    query(
      `SELECT o.*, a.name AS account_name, c.name AS category_name, p.name AS pole_name, s.name AS sponsor_name,
              cu.full_name AS created_by_name, uu.full_name AS updated_by_name,
              (SELECT pa.name FROM treasury_operations po JOIN treasury_accounts pa ON pa.id = po.account_id
                WHERE o.transfer_group IS NOT NULL AND po.transfer_group = o.transfer_group AND po.id <> o.id LIMIT 1) AS peer_account_name
         FROM treasury_operations o
         JOIN treasury_accounts a ON a.id = o.account_id
         LEFT JOIN treasury_categories c ON c.id = o.category_id
         LEFT JOIN task_poles p ON p.id = o.pole_id
         LEFT JOIN sponsors s ON s.id = o.sponsor_id
         LEFT JOIN users cu ON cu.id = o.created_by
         LEFT JOIN users uu ON uu.id = o.updated_by
        ORDER BY o.op_date DESC, o.id DESC`
    ),
    query(
      `SELECT l.*, u.full_name FROM treasury_log l LEFT JOIN users u ON u.id = l.user_id ORDER BY l.created_at DESC, l.id DESC LIMIT 2000`
    ),
  ]);
  return { accounts: accounts.rows, operations: operations.rows, log: log.rows };
}

// Notes de frais, SANS l'IBAN (colonnes choisies une à une)
async function loadExpenses() {
  const [reports, events] = await Promise.all([
    query(
      `SELECT r.id, r.reference, r.submitter_name, r.submitter_email, r.is_external, r.title, r.description, r.expense_date, r.amount,
              r.status, r.status_message, r.decided_at, r.treasury_operation_id, r.drive_folder_id, r.created_at, p.name AS pole_name,
              (SELECT COUNT(*) FROM expense_report_files f WHERE f.report_id = r.id) AS files_count
         FROM expense_reports r LEFT JOIN task_poles p ON p.id = r.pole_id
        ORDER BY r.created_at DESC, r.id DESC`
    ),
    query(
      `SELECT e.*, r.reference, u.full_name FROM expense_report_events e
         JOIN expense_reports r ON r.id = e.report_id LEFT JOIN users u ON u.id = e.user_id
        ORDER BY r.created_at DESC, e.created_at, e.id`
    ),
  ]);
  return { reports: reports.rows, events: events.rows };
}

// Justificatifs pas encore copiés : un dossier par note, chaque fichier envoyé une seule fois
async function uploadReceipts(exporter, folderId) {
  const { rows: pending } = await query(
    `SELECT f.id, f.report_id, f.filename, f.mime, r.reference, r.submitter_name, r.title, r.drive_folder_id
       FROM expense_report_files f JOIN expense_reports r ON r.id = f.report_id
      WHERE f.drive_file_id IS NULL AND f.data IS NOT NULL ORDER BY r.id, f.created_at`
  );
  if (pending.length === 0) return 0;
  const root = await exporter.ensureFolder(folderId, RECEIPTS_FOLDER);
  const folders = new Map();
  let uploaded = 0;
  for (const f of pending) {
    let folder = folders.get(f.report_id) || f.drive_folder_id;
    if (!folder) {
      folder = await exporter.ensureFolder(root, receiptFolderName(f));
      await query('UPDATE expense_reports SET drive_folder_id = $2 WHERE id = $1', [f.report_id, folder]);
    }
    folders.set(f.report_id, folder);
    const { rows } = await query('SELECT data FROM expense_report_files WHERE id = $1', [f.id]);
    if (!rows[0]) continue; // note supprimée entre-temps
    const driveId = await exporter.upload(folder, { name: f.filename, mime: f.mime, data: rows[0].data });
    await query('UPDATE expense_report_files SET drive_file_id = $2 WHERE id = $1', [f.id, driveId]);
    uploaded += 1;
  }
  return uploaded;
}

// Justificatifs retirés du serveur : note clôturée (remboursée ou refusée) depuis RECEIPT_RETENTION_DAYS jours,
// copie présente dans le Drive (vérifiée juste avant : pas à la corbeille, même taille). Sinon, rien n'est retiré.
const RECEIPT_RETENTION_DAYS = Math.max(30, Number(process.env.EXPENSE_RECEIPT_RETENTION_DAYS) || 90);

async function archiveOldReceipts(exporter) {
  const { rows } = await query(
    `SELECT f.id, f.drive_file_id, f.size FROM expense_report_files f JOIN expense_reports r ON r.id = f.report_id
      WHERE f.data IS NOT NULL AND f.drive_file_id IS NOT NULL AND r.status IN ('paid', 'rejected')
        AND r.decided_at < NOW() - ($1 || ' days')::interval
      ORDER BY f.created_at LIMIT 500`,
    [String(RECEIPT_RETENTION_DAYS)]
  );
  let archived = 0;
  let missing = 0;
  for (const f of rows) {
    const info = await exporter.fileInfo(f.drive_file_id);
    if (!info.exists || (info.size !== null && info.size !== Number(f.size))) {
      // Copie absente ou différente : on la refera au prochain export, le fichier reste sur le serveur
      await query('UPDATE expense_report_files SET drive_file_id = NULL WHERE id = $1', [f.id]);
      missing += 1;
      continue;
    }
    await query('UPDATE expense_report_files SET data = NULL, archived_at = NOW() WHERE id = $1 AND drive_file_id = $2', [f.id, f.drive_file_id]);
    archived += 1;
  }
  return { archived, missing };
}

/* ---------- Export ---------- */

let exporters = null;
let running = null;

async function runExport({ trigger = 'auto', userId = null, now = new Date() } = {}) {
  if (running) return running;
  running = (async () => {
    const { rows } = await query(
      'INSERT INTO treasury_exports (trigger, requested_by, export_date) VALUES ($1, $2, $3) RETURNING id',
      [trigger, userId, parisToday(now)]
    );
    const id = rows[0].id;
    try {
      exporters = exporters || { treasury: createExporter({ target: TARGETS.treasury }), expenses: createExporter({ target: TARGETS.expenses }) };
      const updatedLabel = exporters.treasury.label(now);
      const treasury = await loadTreasury();
      const t = await exporters.treasury.runTabs(
        treasuryTabs(treasury, { season: seasonOf(parisToday(now)), updatedLabel, sourceUrl: `${PUBLIC_URL}/tresorerie` }),
        { folderId: FOLDER_ID, now }
      );
      const receipts = await uploadReceipts(exporters.expenses, FOLDER_ID);
      const cleanup = await archiveOldReceipts(exporters.expenses);
      const expenses = await loadExpenses();
      for (const r of expenses.reports) r.folder_url = r.drive_folder_id ? folderUrl(r.drive_folder_id) : '';
      const e = await exporters.expenses.runTabs(expenseTabs(expenses, { updatedLabel, sourceUrl: `${PUBLIC_URL}/notes-de-frais` }), {
        folderId: FOLDER_ID,
        now,
      });
      const notTrashed = (t.notTrashed || 0) + (e.notTrashed || 0);
      const warnings = [];
      if (notTrashed) warnings.push(`${notTrashed} ancienne(s) copie(s) non mise(s) à la corbeille : donner le rôle « Gestionnaire de contenu » au compte de service sur le dossier`);
      if (cleanup.missing) warnings.push(`${cleanup.missing} justificatif(s) introuvable(s) dans le Drive : recopiés au prochain export, gardés sur le serveur`);
      const warning = warnings.length ? warnings.join(' ; ') : null;
      await query(
        `UPDATE treasury_exports SET status = 'ok', finished_at = NOW(), treasury_file_id = $2, expenses_file_id = $3,
                operation_count = $4, report_count = $5, receipts_uploaded = $6, warning = $7 WHERE id = $1`,
        [id, t.fileId, e.fileId, treasury.operations.length, expenses.reports.length, receipts, warning]
      );
      console.log(
        `📤 Export trésorerie (${trigger}) : ${treasury.operations.length} opération(s), ${expenses.reports.length} note(s) de frais, ${receipts} justificatif(s) copié(s), ${cleanup.archived} retiré(s) du serveur${warning ? ` ; ${warning}` : ''}`
      );
    } catch (err) {
      console.error(`📤 Export trésorerie (${trigger}) : échec`, err.message);
      await query(`UPDATE treasury_exports SET status = 'error', finished_at = NOW(), error = $2 WHERE id = $1`, [id, String(err.message).slice(0, 1000)]);
    }
    return (await query('SELECT * FROM treasury_exports WHERE id = $1', [id])).rows[0];
  })();
  try {
    return await running;
  } finally {
    running = null;
  }
}

const isRunning = () => Boolean(running);

async function exportStatus() {
  const { rows } = await query(
    `SELECT e.*, u.full_name AS requested_by_name FROM treasury_exports e LEFT JOIN users u ON u.id = e.requested_by
      ORDER BY e.started_at DESC LIMIT 1`
  );
  const { rows: ok } = await query(
    `SELECT treasury_file_id, expenses_file_id, finished_at FROM treasury_exports WHERE status = 'ok' ORDER BY finished_at DESC LIMIT 1`
  );
  const last = rows[0];
  return {
    enabled: isEnabled(),
    hour: HOUR,
    archiveDays: ARCHIVE_DAYS,
    running: isRunning(),
    folderUrl: FOLDER_ID ? folderUrl(FOLDER_ID) : null,
    treasuryUrl: ok[0]?.treasury_file_id ? sheetUrl(ok[0].treasury_file_id) : null,
    expensesUrl: ok[0]?.expenses_file_id ? sheetUrl(ok[0].expenses_file_id) : null,
    lastSuccessAt: ok[0]?.finished_at || null,
    last: last
      ? {
          status: last.status,
          trigger: last.trigger,
          requestedBy: last.requested_by_name || null,
          startedAt: last.started_at,
          finishedAt: last.finished_at,
          operationCount: last.operation_count,
          reportCount: last.report_count,
          receiptsUploaded: last.receipts_uploaded,
          warning: last.warning,
          error: last.error,
        }
      : null,
  };
}

async function autoExportDue(now = new Date()) {
  if (parisHour(now) < HOUR) return false;
  const { rows } = await query(
    `SELECT COUNT(*) FILTER (WHERE status = 'ok')::int AS ok,
            COUNT(*) FILTER (WHERE status = 'error' AND trigger = 'auto')::int AS failed
       FROM treasury_exports WHERE export_date = $1`,
    [parisToday(now)]
  );
  return rows[0].ok === 0 && rows[0].failed < MAX_AUTO_ATTEMPTS;
}

function startTreasuryExportScheduler() {
  if (!isEnabled()) return console.log('📤 Export trésorerie vers le Drive : désactivé (TREASURY_EXPORT_FOLDER_ID vide)');
  console.log(`📤 Export trésorerie et notes de frais vers le Drive : chaque jour à partir de ${HOUR} h (heure de Paris)`);
  const tick = async () => {
    try {
      await query(`UPDATE treasury_exports SET status = 'error', finished_at = NOW(), error = 'Interrompu (redémarrage)' WHERE status = 'running' AND started_at < NOW() - INTERVAL '30 minutes'`);
      if (!isRunning() && (await autoExportDue())) await runExport({ trigger: 'auto' });
    } catch (err) {
      console.error('📤 Export trésorerie : planification en erreur', err);
    }
  };
  setTimeout(tick, 120 * 1000).unref();
  setInterval(tick, CHECK_EVERY_MS).unref();
}

module.exports = { runExport, exportStatus, isRunning, startTreasuryExportScheduler, loadTreasury, loadExpenses, archiveOldReceipts, TARGETS, RECEIPT_RETENTION_DAYS };
