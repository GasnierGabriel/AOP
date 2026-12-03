// Notes de frais.
//  - Public (sans compte) : dépôt par une personne extérieure (nom, mail, IBAN, justificatifs), puis suivi et complément
//    par le lien secret envoyé par mail.
//  - Membres : déposer leurs notes et suivre les leurs.
//  - Bureau : toutes les notes, IBAN complet, changement de statut (mail au demandeur), dépense en trésorerie.
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { query, pool } = require('../db');
const { authenticateToken, requireMember } = require('../auth');
const {
  EXPENSE_STATUSES,
  IBAN_RETENTION_DAYS,
  ExpenseError,
  parseReport,
  decodeFiles,
  maskIban,
  formatIban,
  newTrackingToken,
  TOKEN_RE,
} = require('../expenses');
const { prepareReceipt } = require('../expenseFiles');
const { notifySubmittedLater, notifyStatusLater, notifyCompletedLater } = require('../notifications/expenses');

const router = express.Router();

const wrap = (fn) => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err instanceof ExpenseError) return res.status(400).json({ error: err.message });
    next(err);
  }
};

const limiter = (windowMinutes, limit, message, options = {}) =>
  rateLimit({
    windowMs: windowMinutes * 60 * 1000,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    ...options,
    handler: (req, res) => res.status(429).json({ error: message }),
  });
// Formulaire public : 5 notes acceptées par heure et par connexion (une erreur de saisie ne compte pas), et 30 essais
const publicSubmitLimit = limiter(60, 5, 'Trop de notes de frais envoyées depuis cette connexion : réessaie dans une heure.', {
  skipFailedRequests: true,
  keyGenerator: (req) => `ndf-public-${req.ip}`,
});
const publicAttemptLimit = limiter(60, 30, 'Trop d’essais depuis cette connexion : réessaie dans une heure.', { keyGenerator: (req) => `ndf-try-${req.ip}` });
const completeLimit = limiter(60, 20, 'Trop de compléments envoyés : réessaie dans une heure.', { keyGenerator: (req) => `ndf-complete-${req.ip}` });
const trackingLimit = limiter(15, 120, 'Trop de requêtes : réessaie dans quelques minutes.');

async function transaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/* ---------- Lecture et mise en forme ---------- */

const SELECT = `
  SELECT r.*, p.name AS pole_name FROM expense_reports r LEFT JOIN task_poles p ON p.id = r.pole_id`;

/**
 * view : 'bureau' (tout, IBAN complet si fullIban), 'owner' (le demandeur : ses infos, IBAN masqué, pas de notes internes).
 */
function formatReport(r, { view, files = [], events = [], fullIban = false }) {
  const bureau = view === 'bureau';
  return {
    id: r.id,
    reference: r.reference,
    title: r.title,
    description: r.description || '',
    expenseDate: r.expense_date,
    amount: Number(r.amount),
    pole: r.pole_id ? { id: r.pole_id, name: r.pole_name } : null,
    status: r.status,
    statusMessage: r.status_message || '',
    submitter: { name: r.submitter_name, email: r.submitter_email, isExternal: r.is_external, userId: r.submitter_user_id },
    iban: r.iban ? (bureau && fullIban ? formatIban(r.iban) : maskIban(r.iban)) : null,
    ibanHolder: r.iban_holder || '',
    ibanErasedAt: r.iban_erased_at,
    files: files.map((f) => ({
      id: f.id,
      name: f.filename,
      mime: f.mime,
      size: f.size,
      archivedAt: f.archived_at,
      // Copie dans le Drive du bureau (lien utile au bureau seulement : le Drive partagé lui est réservé)
      ...(bureau && f.drive_file_id ? { driveUrl: `https://drive.google.com/file/d/${encodeURIComponent(f.drive_file_id)}/view` } : {}),
    })),
    events: events
      .filter((e) => bureau || !e.internal)
      .map((e) => ({
        id: e.id,
        kind: e.kind,
        status: e.status,
        note: e.note || '',
        internal: e.internal,
        // Le demandeur voit « le bureau », pas le nom de chaque membre
        author: e.actor_name || (bureau ? e.full_name : e.user_id && e.user_id === r.submitter_user_id ? r.submitter_name : 'Le bureau'),
        date: e.created_at,
      })),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    decidedAt: r.decided_at,
    ...(bureau ? { treasuryOperationId: r.treasury_operation_id } : {}),
  };
}

async function children(ids, client = { query }) {
  const files = new Map(ids.map((id) => [id, []]));
  const events = new Map(ids.map((id) => [id, []]));
  if (ids.length === 0) return { files, events };
  const [f, e] = await Promise.all([
    client.query(
      'SELECT id, report_id, filename, mime, size, drive_file_id, archived_at FROM expense_report_files WHERE report_id = ANY($1::int[]) ORDER BY created_at, filename',
      [ids]
    ),
    client.query(
      `SELECT e.*, u.full_name FROM expense_report_events e LEFT JOIN users u ON u.id = e.user_id
        WHERE e.report_id = ANY($1::int[]) ORDER BY e.created_at, e.id`,
      [ids]
    ),
  ]);
  for (const row of f.rows) files.get(row.report_id)?.push(row);
  for (const row of e.rows) events.get(row.report_id)?.push(row);
  return { files, events };
}

async function loadOne(where, params, opts, client = { query }) {
  const { rows } = await client.query(`${SELECT} WHERE ${where}`, params);
  if (!rows[0]) return null;
  const { files, events } = await children([rows[0].id], client);
  return { row: rows[0], report: formatReport(rows[0], { ...opts, files: files.get(rows[0].id), events: events.get(rows[0].id) }) };
}

// IBAN effacés 90 jours après le remboursement ou le refus (au plus tard à la consultation suivante par le bureau)
async function purgeExpiredIbans() {
  const { rows } = await query(
    `UPDATE expense_reports SET iban = NULL, iban_erased_at = NOW()
      WHERE iban IS NOT NULL AND status IN ('paid', 'rejected') AND decided_at < NOW() - ($1 || ' days')::interval
      RETURNING id`,
    [String(IBAN_RETENTION_DAYS)]
  );
  for (const r of rows) {
    await query("INSERT INTO expense_report_events (report_id, kind, note) VALUES ($1, 'iban_erased', $2)", [
      r.id,
      `IBAN effacé ${IBAN_RETENTION_DAYS} jours après la clôture`,
    ]);
  }
  return rows.length;
}

/* ---------- Création (commune aux membres et aux externes) ---------- */

async function createReport(values, files, { userId, external, ip, note }) {
  const receipts = [];
  for (const f of files) receipts.push(await prepareReceipt(f));
  const token = newTrackingToken();
  const id = await transaction(async (client) => {
    if (values.pole_id) {
      const { rowCount } = await client.query('SELECT 1 FROM task_poles WHERE id = $1', [values.pole_id]);
      if (rowCount === 0) throw new ExpenseError('Pôle introuvable');
    }
    const { rows: seq } = await client.query("SELECT nextval('expense_report_number_seq') AS n");
    const reference = `NDF-${new Date().getFullYear()}-${String(seq[0].n).padStart(4, '0')}`;
    const { rows } = await client.query(
      `INSERT INTO expense_reports
         (reference, tracking_token, submitter_user_id, submitter_name, submitter_email, is_external, title, description,
          expense_date, amount, pole_id, iban, iban_holder, submitter_ip)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING id`,
      [reference, token, userId, values.submitter_name, values.submitter_email, external, values.title, values.description,
        values.expense_date, values.amount, values.pole_id ?? null, values.iban, values.iban_holder, ip]
    );
    for (const r of receipts) {
      await client.query('INSERT INTO expense_report_files (report_id, filename, mime, size, data) VALUES ($1, $2, $3, $4, $5)', [
        rows[0].id, r.name, r.mime, r.data.length, r.data,
      ]);
    }
    await client.query(
      'INSERT INTO expense_report_events (report_id, user_id, actor_name, kind, status, note) VALUES ($1, $2, $3, $4, $5, $6)',
      [rows[0].id, userId, external ? values.submitter_name : null, 'submitted', 'submitted', note]
    );
    return rows[0].id;
  });
  notifySubmittedLater(id, token, userId);
  return { id, token };
}

const parseNote = (value, max = 1000) => {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new ExpenseError('Message invalide');
  const v = value.trim();
  if (v.length > max) throw new ExpenseError(`Message trop long (${max} caractères max)`);
  return v || null;
};

// Complément par le demandeur (note « À compléter ») : message et/ou justificatifs, la note repart au bureau
async function completeReport(row, { message, files, userId, actorName }) {
  if (row.status !== 'needs_info') throw new ExpenseError('Cette note de frais n’attend pas de complément');
  const note = parseNote(message);
  const decoded = decodeFiles(files, { required: false });
  if (!note && decoded.length === 0) throw new ExpenseError('Ajoute un message ou un justificatif');
  const { rows: count } = await query('SELECT COUNT(*)::int AS n FROM expense_report_files WHERE report_id = $1', [row.id]);
  if (count[0].n + decoded.length > 12) throw new ExpenseError('12 justificatifs au plus par note de frais');
  const receipts = [];
  for (const f of decoded) receipts.push(await prepareReceipt(f));
  await transaction(async (client) => {
    for (const r of receipts) {
      await client.query('INSERT INTO expense_report_files (report_id, filename, mime, size, data) VALUES ($1, $2, $3, $4, $5)', [
        row.id, r.name, r.mime, r.data.length, r.data,
      ]);
    }
    await client.query("UPDATE expense_reports SET status = 'submitted', updated_at = NOW() WHERE id = $1", [row.id]);
    const added = receipts.length ? `${receipts.length} justificatif${receipts.length > 1 ? 's' : ''} ajouté${receipts.length > 1 ? 's' : ''}` : null;
    await client.query(
      'INSERT INTO expense_report_events (report_id, user_id, actor_name, kind, status, note) VALUES ($1, $2, $3, $4, $5, $6)',
      [row.id, userId, actorName, 'completed', 'submitted', [note, added].filter(Boolean).join(' · ') || null]
    );
  });
  notifyCompletedLater(row.id, note, userId);
}

async function sendFile(res, reportId, fileId) {
  if (!/^[0-9a-f-]{36}$/i.test(String(fileId))) return res.status(404).json({ error: 'Justificatif introuvable' });
  const { rows } = await query('SELECT filename, mime, data FROM expense_report_files WHERE id = $1 AND report_id = $2', [fileId, reportId]);
  if (!rows[0]) return res.status(404).json({ error: 'Justificatif introuvable' });
  if (rows[0].data === null) return res.status(410).json({ error: 'Justificatif archivé dans le Drive du bureau (retiré de Périclès après la clôture de la note)' });
  res.set({
    'Content-Type': rows[0].mime,
    'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(rows[0].filename)}`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
  });
  res.send(rows[0].data);
}

/* ---------- Public : dépôt et suivi sans compte ---------- */

router.post(
  '/public',
  publicAttemptLimit,
  publicSubmitLimit,
  wrap(async (req, res) => {
    const body = req.body || {};
    if (body.website) return res.status(400).json({ error: 'Envoi refusé' }); // champ piège invisible : robot
    if (body.consent !== true) throw new ExpenseError('Coche la case d’accord sur l’utilisation de tes informations');
    const values = parseReport(body, { external: true });
    const files = decodeFiles(body.files);
    const note = parseNote(body.message);
    const { id } = await createReport(values, files, { userId: null, external: true, ip: req.ip, note });
    const { rows } = await query('SELECT reference FROM expense_reports WHERE id = $1', [id]);
    res.status(201).json({ reference: rows[0].reference, email: values.submitter_email });
  })
);

const byToken = async (req, res) => {
  const token = req.params.token;
  if (!TOKEN_RE.test(token)) {
    res.status(404).json({ error: 'Lien de suivi invalide' });
    return null;
  }
  const found = await loadOne('r.tracking_token = $1', [token], { view: 'owner' });
  if (!found) res.status(404).json({ error: 'Lien de suivi invalide ou note de frais supprimée' });
  return found;
};

router.get(
  '/suivi/:token',
  trackingLimit,
  wrap(async (req, res) => {
    const found = await byToken(req, res);
    if (found) res.json({ report: found.report });
  })
);

router.get(
  '/suivi/:token/fichiers/:fileId',
  trackingLimit,
  wrap(async (req, res) => {
    const found = await byToken(req, res);
    if (found) await sendFile(res, found.row.id, req.params.fileId);
  })
);

router.post(
  '/suivi/:token/completer',
  completeLimit,
  wrap(async (req, res) => {
    const found = await byToken(req, res);
    if (!found) return;
    await completeReport(found.row, { message: req.body?.message, files: req.body?.files, userId: found.row.submitter_user_id, actorName: found.row.submitter_name });
    const again = await loadOne('r.id = $1', [found.row.id], { view: 'owner' });
    res.json({ report: again.report });
  })
);

/* ---------- Membres connectés ---------- */

router.use(authenticateToken, requireMember);

const isOwner = (row, user) => row.submitter_user_id === user.id;


// GET|PUT /notifications — destinataires du mail « nouvelle … » (bureau). Liste vide = tout le bureau.
function recipientsRoutesExpenses(router, topic, wrapFn) {
  const { getRecipients, getCandidates, setRecipients, RecipientsError } = require('../notificationRecipients');
  router.get(
    '/notifications',
    wrapFn(async (req, res) => {
      if (!req.user.is_bureau) return res.status(403).json({ error: 'Réservé aux membres du bureau' });
      const [recipients, candidates] = await Promise.all([getRecipients(topic), getCandidates(topic)]);
      res.json({ recipients, candidates });
    })
  );
  router.put(
    '/notifications',
    wrapFn(async (req, res) => {
      if (!req.user.is_bureau) return res.status(403).json({ error: 'Réservé aux membres du bureau' });
      try {
        res.json({ recipients: await setRecipients(topic, req.body?.userIds, req.user.id) });
      } catch (err) {
        if (err instanceof RecipientsError) return res.status(400).json({ error: err.message });
        throw err;
      }
    })
  );
}
recipientsRoutesExpenses(router, 'expenses', wrap);

// GET /api/notes-de-frais/mes-notes — notes du membre connecté
router.get(
  '/mes-notes',
  wrap(async (req, res) => {
    const { rows } = await query(`${SELECT} WHERE r.submitter_user_id = $1 ORDER BY r.created_at DESC`, [req.user.id]);
    const { files, events } = await children(rows.map((r) => r.id));
    const [poles] = await Promise.all([query('SELECT id, name FROM task_poles ORDER BY position, name')]);
    res.json({
      reports: rows.map((r) => formatReport(r, { view: 'owner', files: files.get(r.id), events: events.get(r.id) })),
      poles: poles.rows,
    });
  })
);

// POST /api/notes-de-frais — note d'un membre (nom et mail de son compte)
router.post(
  '/',
  limiter(60, 20, 'Trop de notes de frais envoyées : réessaie dans une heure.', { keyGenerator: (req) => `ndf-${req.user.id}` }),
  wrap(async (req, res) => {
    const values = parseReport(req.body || {}, { external: false });
    values.submitter_name = req.user.full_name;
    values.submitter_email = req.user.email;
    const files = decodeFiles(req.body?.files);
    const note = parseNote(req.body?.message);
    const { id } = await createReport(values, files, { userId: req.user.id, external: false, ip: req.ip, note });
    const found = await loadOne('r.id = $1', [id], { view: 'owner' });
    res.status(201).json({ report: found.report });
  })
);

// GET /api/notes-de-frais — toutes les notes (bureau)
router.get(
  '/',
  wrap(async (req, res) => {
    if (!req.user.is_bureau) return res.status(403).json({ error: 'Réservé aux membres du bureau' });
    await purgeExpiredIbans();
    const [{ rows }, poles] = await Promise.all([
      query(`${SELECT} ORDER BY r.created_at DESC, r.id DESC`),
      query('SELECT id, name FROM task_poles ORDER BY position, name'),
    ]);
    const { files, events } = await children(rows.map((r) => r.id));
    res.json({
      reports: rows.map((r) => formatReport(r, { view: 'bureau', files: files.get(r.id), events: events.get(r.id) })),
      poles: poles.rows,
    });
  })
);

const loadForUser = async (req, res, { fullIban = false } = {}) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(404).json({ error: 'Note de frais introuvable' });
    return null;
  }
  const { rows } = await query('SELECT submitter_user_id FROM expense_reports WHERE id = $1', [id]);
  if (!rows[0] || (!req.user.is_bureau && !isOwner(rows[0], req.user))) {
    res.status(404).json({ error: 'Note de frais introuvable' });
    return null;
  }
  return loadOne('r.id = $1', [id], { view: req.user.is_bureau ? 'bureau' : 'owner', fullIban: req.user.is_bureau && fullIban });
};

// GET /api/notes-de-frais/:id — détail ; ?iban=complet : IBAN complet pour le bureau (pour faire le virement)
router.get(
  '/:id',
  wrap(async (req, res) => {
    // IBAN complet : bureau dans Périclès seulement, jamais à un assistant IA
    const found = await loadForUser(req, res, { fullIban: req.query.iban === 'complet' && !req.viaAssistant });
    if (found) res.json({ report: found.report });
  })
);

router.get(
  '/:id/fichiers/:fileId',
  wrap(async (req, res) => {
    const found = await loadForUser(req, res);
    if (found) await sendFile(res, found.row.id, req.params.fileId);
  })
);

router.post(
  '/:id/completer',
  wrap(async (req, res) => {
    const found = await loadForUser(req, res);
    if (!found) return;
    if (!isOwner(found.row, req.user)) return res.status(403).json({ error: 'Seul le demandeur complète sa note de frais' });
    await completeReport(found.row, { message: req.body?.message, files: req.body?.files, userId: req.user.id, actorName: null });
    const again = await loadOne('r.id = $1', [found.row.id], { view: req.user.is_bureau ? 'bureau' : 'owner' });
    res.json({ report: again.report });
  })
);

// PATCH /api/notes-de-frais/:id — bureau : statut (+ message au demandeur), note interne, montant retenu, pôle, trésorerie
router.patch(
  '/:id',
  wrap(async (req, res) => {
    if (!req.user.is_bureau) return res.status(403).json({ error: 'Réservé aux membres du bureau' });
    const id = Number(req.params.id);
    const body = req.body || {};
    const changes = {};
    if (body.status !== undefined) {
      if (!EXPENSE_STATUSES.includes(body.status)) throw new ExpenseError('Statut invalide');
      changes.status = body.status;
    }
    const message = parseNote(body.message);
    const internalNote = parseNote(body.internalNote);
    if (body.poleId !== undefined) {
      changes.pole_id = body.poleId === null || body.poleId === '' ? null : Number(body.poleId);
      if (changes.pole_id !== null && (!Number.isInteger(changes.pole_id) || changes.pole_id <= 0)) throw new ExpenseError('Pôle invalide');
    }
    if (body.treasuryOperationId !== undefined) {
      changes.treasury_operation_id = body.treasuryOperationId === null ? null : Number(body.treasuryOperationId);
      if (changes.treasury_operation_id !== null && (!Number.isInteger(changes.treasury_operation_id) || changes.treasury_operation_id <= 0)) {
        throw new ExpenseError('Opération de trésorerie invalide');
      }
    }
    if (changes.status === 'needs_info' && !message) throw new ExpenseError('Indique au demandeur ce qu’il doit compléter');
    if (changes.status === 'rejected' && !message) throw new ExpenseError('Indique au demandeur le motif du refus');
    if (Object.keys(changes).length === 0 && !internalNote && !message) return res.status(400).json({ error: 'Aucun changement' });

    const result = await transaction(async (client) => {
      const { rows } = await client.query('SELECT * FROM expense_reports WHERE id = $1 FOR UPDATE', [id]);
      const before = rows[0];
      if (!before) return null;
      if (changes.pole_id) {
        const { rowCount } = await client.query('SELECT 1 FROM task_poles WHERE id = $1', [changes.pole_id]);
        if (rowCount === 0) throw new ExpenseError('Pôle introuvable');
      }
      if (changes.treasury_operation_id) {
        const { rowCount } = await client.query('SELECT 1 FROM treasury_operations WHERE id = $1', [changes.treasury_operation_id]);
        if (rowCount === 0) throw new ExpenseError('Opération de trésorerie introuvable');
      }
      const statusChanged = changes.status !== undefined && changes.status !== before.status;
      const values = { ...changes };
      if (statusChanged || message) values.status_message = message;
      const entries = Object.entries(values);
      const extra = [];
      if (statusChanged) extra.push(['paid', 'rejected'].includes(changes.status) ? 'decided_at = NOW()' : 'decided_at = NULL');
      if (entries.length || extra.length) {
        await client.query(
          `UPDATE expense_reports SET ${[...entries.map(([c], i) => `${c} = $${i + 1}`), ...extra, 'updated_at = NOW()'].join(', ')}
            WHERE id = $${entries.length + 1}`,
          [...entries.map(([, v]) => v), id]
        );
      }
      const event = (kind, extraValues = {}) =>
        client.query('INSERT INTO expense_report_events (report_id, user_id, kind, status, note, internal) VALUES ($1, $2, $3, $4, $5, $6)', [
          id, req.user.id, kind, extraValues.status ?? null, extraValues.note ?? null, Boolean(extraValues.internal),
        ]);
      if (statusChanged) await event('status', { status: changes.status, note: message });
      else if (message) await event('message', { note: message });
      if (internalNote) await event('internal', { note: internalNote, internal: true });
      if (changes.treasury_operation_id && changes.treasury_operation_id !== before.treasury_operation_id) await event('expense', { internal: true });
      if (changes.pole_id !== undefined && changes.pole_id !== before.pole_id) await event('edited', { internal: true, note: 'Pôle modifié' });
      return { notify: statusChanged || Boolean(message), token: before.tracking_token, message };
    });
    if (!result) return res.status(404).json({ error: 'Note de frais introuvable' });
    if (result.notify) notifyStatusLater(id, result.token, result.message);
    const found = await loadOne('r.id = $1', [id], { view: 'bureau' });
    res.json({ report: found.report });
  })
);

// DELETE /api/notes-de-frais/:id — bureau (ex : envoi abusif)
router.delete(
  '/:id',
  wrap(async (req, res) => {
    if (!req.user.is_bureau) return res.status(403).json({ error: 'Réservé aux membres du bureau' });
    const { rowCount } = await query('DELETE FROM expense_reports WHERE id = $1', [Number(req.params.id)]);
    if (rowCount === 0) return res.status(404).json({ error: 'Note de frais introuvable' });
    res.status(204).end();
  })
);

module.exports = router;
module.exports.purgeExpiredIbans = purgeExpiredIbans;
