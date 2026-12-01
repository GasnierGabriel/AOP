// Export quotidien du sponsoring : planification (heure de Paris), journal en base, export à la demande.
const { query } = require('../db');
const config = require('./config');
const { createExporter } = require('./exporter');

const CHECK_EVERY_MS = 10 * 60 * 1000;
const PUBLIC_URL = (process.env.PUBLIC_URL || 'http://localhost').replace(/\/+$/, '');

const parisToday = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(now);
const parisHour = (now = new Date()) =>
  Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hour: '2-digit', hourCycle: 'h23' }).format(now));

let exporter = null;
let running = null; // export en cours (promesse) : jamais deux à la fois

/**
 * Lance un export et le journalise. loadSponsors : fonction qui renvoie tous les partenaires (format de l'API).
 * Renvoie l'enregistrement du journal (statut ok ou error).
 */
async function runExport({ loadSponsors, trigger = 'auto', userId = null, now = new Date() }) {
  if (running) return running;
  running = (async () => {
    const { rows } = await query(
      `INSERT INTO sponsoring_exports (trigger, requested_by, export_date) VALUES ($1, $2, $3) RETURNING id`,
      [trigger, userId, parisToday(now)]
    );
    const id = rows[0].id;
    try {
      const sponsors = await loadSponsors();
      exporter = exporter || createExporter();
      const result = await exporter.run(sponsors, { now, sourceUrl: `${PUBLIC_URL}/sponsoring` });
      await query(
        `UPDATE sponsoring_exports SET status = 'ok', finished_at = NOW(), sponsor_count = $2, file_id = $3, archive_name = $4 WHERE id = $1`,
        [id, sponsors.length, result.fileId, result.archiveName]
      );
      console.log(`📤 Export sponsoring (${trigger}) : ${sponsors.length} partenaire(s), archive « ${result.archiveName} »${result.trashed ? `, ${result.trashed} archive(s) ancienne(s) à la corbeille` : ''}`);
    } catch (err) {
      console.error(`📤 Export sponsoring (${trigger}) : échec`, err.message);
      await query(`UPDATE sponsoring_exports SET status = 'error', finished_at = NOW(), error = $2 WHERE id = $1`, [id, String(err.message).slice(0, 1000)]);
    }
    return (await query('SELECT * FROM sponsoring_exports WHERE id = $1', [id])).rows[0];
  })();
  try {
    return await running;
  } finally {
    running = null;
  }
}

const isRunning = () => Boolean(running);

// État affiché sur la page Sponsoring : dernier export, lien du fichier à jour
async function exportStatus() {
  const { rows } = await query(
    `SELECT e.*, u.full_name AS requested_by_name FROM sponsoring_exports e LEFT JOIN users u ON u.id = e.requested_by
      ORDER BY e.started_at DESC LIMIT 1`
  );
  const { rows: ok } = await query(`SELECT file_id, finished_at FROM sponsoring_exports WHERE status = 'ok' ORDER BY finished_at DESC LIMIT 1`);
  const last = rows[0];
  return {
    enabled: config.isEnabled(),
    hour: config.HOUR,
    archiveDays: config.ARCHIVE_DAYS,
    running: isRunning(),
    folderUrl: config.FOLDER_ID ? config.folderUrl(config.FOLDER_ID) : null,
    fileUrl: ok[0]?.file_id ? config.sheetUrl(ok[0].file_id) : null,
    lastSuccessAt: ok[0]?.finished_at || null,
    last: last
      ? {
          status: last.status,
          trigger: last.trigger,
          requestedBy: last.requested_by_name || null,
          startedAt: last.started_at,
          finishedAt: last.finished_at,
          sponsorCount: last.sponsor_count,
          archiveName: last.archive_name,
          error: last.error,
        }
      : null,
  };
}

// Export automatique dû : après l'heure prévue, pas encore réussi aujourd'hui, moins de MAX_AUTO_ATTEMPTS échecs
async function autoExportDue(now = new Date()) {
  if (parisHour(now) < config.HOUR) return false;
  const { rows } = await query(
    `SELECT COUNT(*) FILTER (WHERE status = 'ok')::int AS ok,
            COUNT(*) FILTER (WHERE status = 'error' AND trigger = 'auto')::int AS failed
       FROM sponsoring_exports WHERE export_date = $1`,
    [parisToday(now)]
  );
  return rows[0].ok === 0 && rows[0].failed < config.MAX_AUTO_ATTEMPTS;
}

function startSponsoringExportScheduler({ loadSponsors }) {
  if (!config.isEnabled()) return console.log('📤 Export sponsoring vers le Drive : désactivé (SPONSORING_EXPORT_FOLDER_ID vide)');
  console.log(`📤 Export sponsoring vers le Drive : chaque jour à partir de ${config.HOUR} h (heure de Paris)`);
  const tick = async () => {
    try {
      // Export interrompu par un redémarrage : marqué en erreur pour ne pas bloquer le suivant
      await query(`UPDATE sponsoring_exports SET status = 'error', finished_at = NOW(), error = 'Interrompu (redémarrage)' WHERE status = 'running' AND started_at < NOW() - INTERVAL '30 minutes'`);
      if (!isRunning() && (await autoExportDue())) await runExport({ loadSponsors, trigger: 'auto' });
    } catch (err) {
      console.error('📤 Export sponsoring : planification en erreur', err);
    }
  };
  setTimeout(tick, 90 * 1000).unref();
  setInterval(tick, CHECK_EVERY_MS).unref();
}

module.exports = { runExport, exportStatus, isRunning, autoExportDue, startSponsoringExportScheduler, parisToday };
