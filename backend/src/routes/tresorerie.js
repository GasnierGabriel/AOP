// Trésorerie : comptes bancaires de l'asso, opérations, catégories. Réservée au bureau (y compris via l'assistant IA).
const crypto = require('crypto');
const express = require('express');
const { query, pool } = require('../db');
const { authenticateToken, requireBureau } = require('../auth');
const {
  TreasuryError,
  parseOperation,
  parseAccount,
  parseCategory,
  centsToNumber,
  centsToSql,
  parseCents,
  sqlToCents,
  isValidDate,
  seasonOf,
} = require('../treasury');

const treasuryExport = require('../treasuryExport');

const router = express.Router();
router.use(authenticateToken, requireBureau);

// Erreurs de validation → 400 avec le message ; le reste remonte
const wrap = (fn) => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err instanceof TreasuryError) return res.status(400).json({ error: err.message });
    next(err);
  }
};

const amount = (v) => centsToNumber(sqlToCents(v));

const formatAccount = (r) => ({
  id: r.id,
  name: r.name,
  bank: r.bank || '',
  openingBalance: amount(r.opening_balance),
  openingDate: r.opening_date,
  archived: r.archived,
  position: r.position,
  // Solde = solde de départ + toutes les opérations ; solde pointé = départ + opérations vues sur le relevé
  balance: centsToNumber(sqlToCents(r.opening_balance) + sqlToCents(r.total)),
  reconciledBalance: centsToNumber(sqlToCents(r.opening_balance) + sqlToCents(r.reconciled_total)),
  unreconciledCount: Number(r.unreconciled_count || 0),
  operationCount: Number(r.operation_count || 0),
  lastOperationDate: r.last_date || null,
});

const formatCategory = (r) => ({ id: r.id, name: r.name, kind: r.kind, color: r.color, position: r.position });

const formatOperation = (r) => ({
  id: r.id,
  accountId: r.account_id,
  date: r.op_date,
  label: r.label,
  amount: amount(r.amount),
  categoryId: r.category_id,
  poleId: r.pole_id,
  sponsorId: r.sponsor_id,
  transferGroup: r.transfer_group,
  reconciled: r.reconciled,
  reconciledAt: r.reconciled_at,
  notes: r.notes || '',
  createdBy: r.created_by ? { id: r.created_by, fullName: r.created_by_name } : null,
  updatedBy: r.updated_by ? { id: r.updated_by, fullName: r.updated_by_name } : null,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const SELECT_ACCOUNTS = `
  SELECT a.*,
         COALESCE(SUM(o.amount), 0) AS total,
         COALESCE(SUM(o.amount) FILTER (WHERE o.reconciled), 0) AS reconciled_total,
         COUNT(o.id) FILTER (WHERE NOT o.reconciled) AS unreconciled_count,
         COUNT(o.id) AS operation_count,
         MAX(o.op_date) AS last_date
    FROM treasury_accounts a
    LEFT JOIN treasury_operations o ON o.account_id = a.id`;

const SELECT_OPERATIONS = `
  SELECT o.*, cu.full_name AS created_by_name, uu.full_name AS updated_by_name
    FROM treasury_operations o
    LEFT JOIN users cu ON cu.id = o.created_by
    LEFT JOIN users uu ON uu.id = o.updated_by`;

async function loadAccount(id, client = { query }) {
  const { rows } = await client.query(`${SELECT_ACCOUNTS} WHERE a.id = $1 GROUP BY a.id`, [id]);
  return rows[0] ? formatAccount(rows[0]) : null;
}

async function loadOperations(where = '', params = [], client = { query }, { lock = false } = {}) {
  const { rows } = await client.query(`${SELECT_OPERATIONS} ${where} ORDER BY o.op_date DESC, o.id DESC${lock ? ' FOR UPDATE OF o' : ''}`, params);
  return rows.map(formatOperation);
}

async function log(client, req, action, entityId, summary, before = null, after = null) {
  await client.query(
    `INSERT INTO treasury_log (user_id, via_mcp, action, entity_id, summary, before, after)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    // JSON.stringify : pg convertirait un tableau JavaScript en tableau PostgreSQL, pas en JSON
    [req.user.id, Boolean(req.viaAssistant), action, entityId, summary.slice(0, 400), before && JSON.stringify(before), after && JSON.stringify(after)]
  );
}

const euro = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const describe = (op) => `${op.label} (${euro.format(op.amount)}, ${op.date})`;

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

// Vérifie que les rattachements existent et que la date n'est pas avant le solde de départ du compte
async function checkLinks(client, values) {
  if (values.account_id !== undefined) {
    const { rows } = await client.query('SELECT id, name, opening_date, archived FROM treasury_accounts WHERE id = $1', [values.account_id]);
    if (!rows[0]) throw new TreasuryError('Compte introuvable');
    if (rows[0].archived) throw new TreasuryError(`Le compte « ${rows[0].name} » est archivé`);
  }
  const checks = [
    ['category_id', 'treasury_categories', 'Catégorie introuvable'],
    ['pole_id', 'task_poles', 'Pôle introuvable'],
    ['sponsor_id', 'sponsors', 'Partenaire introuvable'],
  ];
  for (const [column, table, message] of checks) {
    if (values[column]) {
      const { rowCount } = await client.query(`SELECT 1 FROM ${table} WHERE id = $1`, [values[column]]);
      if (rowCount === 0) throw new TreasuryError(message);
    }
  }
}

async function checkDate(client, accountId, date) {
  const { rows } = await client.query('SELECT name, opening_date FROM treasury_accounts WHERE id = $1', [accountId]);
  if (rows[0] && date < rows[0].opening_date) {
    throw new TreasuryError(
      `Date antérieure au solde de départ du compte « ${rows[0].name} » (${rows[0].opening_date}) : avance la date de départ du compte si besoin`
    );
  }
}

/* ---------- Vue d'ensemble ---------- */

// GET /api/tresorerie — comptes (soldes), catégories, opérations, pôles et partenaires pour les rattachements
router.get(
  '/',
  wrap(async (req, res) => {
    const [accounts, categories, operations, poles, sponsors] = await Promise.all([
      query(`${SELECT_ACCOUNTS} GROUP BY a.id ORDER BY a.archived, a.position, a.id`),
      query('SELECT * FROM treasury_categories ORDER BY position, LOWER(name)'),
      loadOperations(),
      query('SELECT id, name FROM task_poles ORDER BY position, name'),
      query('SELECT id, name, status FROM sponsors ORDER BY LOWER(name)'),
    ]);
    const today = new Date().toISOString().slice(0, 10);
    res.json({
      accounts: accounts.rows.map(formatAccount),
      categories: categories.rows.map(formatCategory),
      operations,
      poles: poles.rows,
      sponsors: sponsors.rows,
      season: seasonOf(today),
    });
  })
);

// GET /api/tresorerie/historique — dernières modifications
router.get(
  '/historique',
  wrap(async (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limite) || 50, 1), 200);
    const { rows } = await query(
      `SELECT l.id, l.action, l.entity_id, l.summary, l.via_mcp, l.created_at, u.full_name
         FROM treasury_log l LEFT JOIN users u ON u.id = l.user_id
        ORDER BY l.created_at DESC, l.id DESC LIMIT $1`,
      [limit]
    );
    res.json({
      log: rows.map((r) => ({
        id: r.id,
        action: r.action,
        entityId: r.entity_id,
        summary: r.summary,
        viaAssistant: r.via_mcp,
        author: r.full_name || null,
        date: r.created_at,
      })),
    });
  })
);

/* ---------- Export vers le Drive (Bureau › Trésorerie › S27) ---------- */

// GET /api/tresorerie/export — réglages, dernier export, liens des fichiers
router.get(
  '/export',
  wrap(async (req, res) => {
    res.json(await treasuryExport.exportStatus());
  })
);

// POST /api/tresorerie/export — export immédiat (en plus de l'export quotidien)
let lastManualExport = 0;
router.post(
  '/export',
  wrap(async (req, res) => {
    const status = await treasuryExport.exportStatus();
    if (!status.enabled) return res.status(503).json({ error: "L'export vers le Drive n'est pas configuré sur le serveur" });
    if (status.running) return res.status(409).json({ error: 'Un export est déjà en cours' });
    if (Date.now() - lastManualExport < 60 * 1000) return res.status(429).json({ error: 'Un export vient d’être lancé : réessaie dans une minute' });
    lastManualExport = Date.now();
    const result = await treasuryExport.runExport({ trigger: 'manual', userId: req.user.id });
    const fresh = await treasuryExport.exportStatus();
    if (result.status !== 'ok') return res.status(502).json({ error: `L'export a échoué : ${result.error}`, export: fresh });
    res.json({ export: fresh });
  })
);

/* ---------- Opérations ---------- */

router.post(
  '/operations',
  wrap(async (req, res) => {
    const values = parseOperation(req.body);
    const op = await transaction(async (client) => {
      await checkLinks(client, values);
      await checkDate(client, values.account_id, values.op_date);
      const { rows } = await client.query(
        `INSERT INTO treasury_operations
           (account_id, op_date, label, amount, category_id, pole_id, sponsor_id, reconciled, reconciled_at, reconciled_by,
            notes, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CASE WHEN $8 THEN NOW() END, CASE WHEN $8 THEN $10::int END, $9, $10, $10)
         RETURNING id`,
        [values.account_id, values.op_date, values.label, values.amount, values.category_id, values.pole_id, values.sponsor_id,
          values.reconciled, values.notes, req.user.id]
      );
      const [created] = await loadOperations('WHERE o.id = $1', [rows[0].id], client);
      await log(client, req, 'operation.create', created.id, `Ajout : ${describe(created)}`, null, created);
      return created;
    });
    res.status(201).json({ operation: op, account: await loadAccount(op.accountId) });
  })
);

router.patch(
  '/operations/:id',
  wrap(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Opération introuvable' });
    const values = parseOperation(req.body, { partial: true });
    if (Object.keys(values).length === 0) return res.status(400).json({ error: 'Aucun champ à modifier' });

    const result = await transaction(async (client) => {
      const [before] = await loadOperations('WHERE o.id = $1', [id], client, { lock: true });
      if (!before) return null;
      if (before.transferGroup) {
        // Virement : compte et rattachements fixes ; date, libellé et montant appliqués aux deux côtés
        for (const field of ['account_id', 'category_id', 'pole_id', 'sponsor_id']) {
          if (values[field] !== undefined && values[field] !== before[{ account_id: 'accountId', category_id: 'categoryId', pole_id: 'poleId', sponsor_id: 'sponsorId' }[field]]) {
            throw new TreasuryError('Virement entre comptes : seuls la date, le libellé, le montant, le pointage et les notes se modifient');
          }
        }
        if (values.amount !== undefined && Math.sign(Number(values.amount)) !== Math.sign(before.amount)) {
          throw new TreasuryError('Virement : garde le même sens (supprime le virement pour l’inverser)');
        }
      }
      await checkLinks(client, values);
      await checkDate(client, values.account_id ?? before.accountId, values.op_date ?? before.date);

      const sets = [];
      const params = [];
      for (const [column, value] of Object.entries(values)) {
        params.push(value);
        sets.push(`${column} = $${params.length}`);
      }
      if (values.reconciled !== undefined && values.reconciled !== before.reconciled) {
        params.push(values.reconciled ? req.user.id : null);
        sets.push(`reconciled_at = ${values.reconciled ? 'NOW()' : 'NULL'}`, `reconciled_by = $${params.length}`);
      }
      params.push(req.user.id, id);
      await client.query(
        `UPDATE treasury_operations SET ${sets.join(', ')}, updated_by = $${params.length - 1}, updated_at = NOW() WHERE id = $${params.length}`,
        params
      );
      if (before.transferGroup && (values.op_date || values.label || values.amount)) {
        const mirror = [];
        const mirrorParams = [];
        if (values.op_date) {
          mirrorParams.push(values.op_date);
          mirror.push(`op_date = $${mirrorParams.length}`);
        }
        if (values.label) {
          mirrorParams.push(values.label);
          mirror.push(`label = $${mirrorParams.length}`);
        }
        if (values.amount) {
          mirrorParams.push(centsToSql(-parseCents(values.amount)));
          mirror.push(`amount = $${mirrorParams.length}`);
        }
        mirrorParams.push(req.user.id, before.transferGroup, id);
        const n = mirrorParams.length;
        await client.query(
          `UPDATE treasury_operations SET ${mirror.join(', ')}, updated_by = $${n - 2}, updated_at = NOW()
            WHERE transfer_group = $${n - 1} AND id <> $${n}`,
          mirrorParams
        );
        for (const other of await loadOperations('WHERE o.transfer_group = $1 AND o.id <> $2', [before.transferGroup, id], client)) {
          await checkDate(client, other.accountId, other.date);
        }
      }
      const [after] = await loadOperations('WHERE o.id = $1', [id], client);
      const what =
        Object.keys(values).length === 1 && values.reconciled !== undefined
          ? `${after.reconciled ? 'Pointage' : 'Dépointage'} : ${describe(after)}`
          : `Modification : ${describe(after)}${before.amount !== after.amount ? ` (avant : ${euro.format(before.amount)})` : ''}`;
      await log(client, req, 'operation.update', id, what, before, after);
      return after;
    });
    if (!result) return res.status(404).json({ error: 'Opération introuvable' });
    const accountIds = result.transferGroup
      ? (await query('SELECT DISTINCT account_id FROM treasury_operations WHERE transfer_group = $1', [result.transferGroup])).rows.map((r) => r.account_id)
      : [result.accountId];
    res.json({
      operation: result,
      operations: result.transferGroup ? await loadOperations('WHERE o.transfer_group = $1', [result.transferGroup]) : [result],
      accounts: await Promise.all(accountIds.map((a) => loadAccount(a))),
    });
  })
);

// Suppression (interface seulement : l'assistant IA ne supprime pas) ; un virement est supprimé des deux côtés
router.delete(
  '/operations/:id',
  wrap(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Opération introuvable' });
    const removed = await transaction(async (client) => {
      const [op] = await loadOperations('WHERE o.id = $1', [id], client, { lock: true });
      if (!op) return null;
      const all = op.transferGroup ? await loadOperations('WHERE o.transfer_group = $1', [op.transferGroup], client) : [op];
      await client.query('DELETE FROM treasury_operations WHERE id = ANY($1::int[])', [all.map((o) => o.id)]);
      for (const o of all) await log(client, req, 'operation.delete', o.id, `Suppression : ${describe(o)}`, o, null);
      return all;
    });
    if (!removed) return res.status(404).json({ error: 'Opération introuvable' });
    const accountIds = [...new Set(removed.map((o) => o.accountId))];
    res.json({ removedIds: removed.map((o) => o.id), accounts: await Promise.all(accountIds.map((a) => loadAccount(a))) });
  })
);

/* ---------- Virements entre comptes ---------- */

router.post(
  '/virements',
  wrap(async (req, res) => {
    const { fromAccountId, toAccountId, date, notes } = req.body || {};
    const from = Number(fromAccountId);
    const to = Number(toAccountId);
    if (!Number.isInteger(from) || !Number.isInteger(to) || from <= 0 || to <= 0) throw new TreasuryError('Choisis les deux comptes');
    if (from === to) throw new TreasuryError('Choisis deux comptes différents');
    if (!isValidDate(date)) throw new TreasuryError('Date invalide (AAAA-MM-JJ)');
    const cents = parseCents(req.body?.amount);
    if (cents === null || cents <= 0) throw new TreasuryError('Montant du virement invalide (positif)');
    const label = parseOperation({ label: req.body?.label || 'Virement entre comptes' }, { partial: true }).label;
    const noteText = parseOperation({ notes: notes ?? null }, { partial: true }).notes;

    const ops = await transaction(async (client) => {
      for (const accountId of [from, to]) {
        await checkLinks(client, { account_id: accountId });
        await checkDate(client, accountId, date);
      }
      const group = crypto.randomUUID();
      const ids = [];
      for (const [accountId, signed] of [
        [from, -cents],
        [to, cents],
      ]) {
        const { rows } = await client.query(
          `INSERT INTO treasury_operations (account_id, op_date, label, amount, transfer_group, notes, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $7) RETURNING id`,
          [accountId, date, label, centsToSql(signed), group, noteText, req.user.id]
        );
        ids.push(rows[0].id);
      }
      const created = await loadOperations('WHERE o.id = ANY($1::int[])', [ids], client);
      const names = (await client.query('SELECT id, name FROM treasury_accounts WHERE id = ANY($1::int[])', [[from, to]])).rows;
      const name = (id) => names.find((n) => n.id === id)?.name;
      await log(client, req, 'transfer.create', ids[0], `Virement de ${euro.format(cents / 100)} : ${name(from)} → ${name(to)} (${date})`, null, created);
      return created;
    });
    res.status(201).json({ operations: ops, accounts: await Promise.all([from, to].map((a) => loadAccount(a))) });
  })
);

/* ---------- Comptes ---------- */

router.post(
  '/comptes',
  wrap(async (req, res) => {
    const values = parseAccount(req.body);
    const account = await transaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO treasury_accounts (name, bank, opening_balance, opening_date, position, created_by)
         VALUES ($1, $2, $3, $4, (SELECT COALESCE(MAX(position), 0) + 1 FROM treasury_accounts), $5) RETURNING id`,
        [values.name, values.bank, values.opening_balance, values.opening_date, req.user.id]
      );
      const created = await loadAccount(rows[0].id, client);
      await log(client, req, 'account.create', created.id, `Nouveau compte « ${created.name} » : ${euro.format(created.openingBalance)} au ${created.openingDate}`, null, created);
      return created;
    });
    res.status(201).json({ account });
  })
);

router.patch(
  '/comptes/:id',
  wrap(async (req, res) => {
    const id = Number(req.params.id);
    const values = parseAccount(req.body, { partial: true });
    if (Object.keys(values).length === 0) return res.status(400).json({ error: 'Aucun champ à modifier' });
    const account = await transaction(async (client) => {
      const before = await loadAccount(id, client);
      if (!before) return null;
      if (values.opening_date) {
        const { rows } = await client.query('SELECT MIN(op_date) AS first FROM treasury_operations WHERE account_id = $1', [id]);
        if (rows[0].first && rows[0].first < values.opening_date) {
          throw new TreasuryError(`Des opérations sont datées avant le ${values.opening_date} (la première : ${rows[0].first})`);
        }
      }
      const entries = Object.entries(values);
      await client.query(
        `UPDATE treasury_accounts SET ${entries.map(([c], i) => `${c} = $${i + 1}`).join(', ')}, updated_at = NOW() WHERE id = $${entries.length + 1}`,
        [...entries.map(([, v]) => v), id]
      );
      const after = await loadAccount(id, client);
      await log(client, req, 'account.update', id, `Compte « ${after.name} » modifié`, before, after);
      return after;
    });
    if (!account) return res.status(404).json({ error: 'Compte introuvable' });
    res.json({ account });
  })
);

// Un compte sans opération peut être supprimé ; sinon, l'archiver
router.delete(
  '/comptes/:id',
  wrap(async (req, res) => {
    const id = Number(req.params.id);
    const done = await transaction(async (client) => {
      const before = await loadAccount(id, client);
      if (!before) return null;
      if (before.operationCount > 0) throw new TreasuryError('Ce compte a des opérations : archive-le plutôt');
      await client.query('DELETE FROM treasury_accounts WHERE id = $1', [id]);
      await log(client, req, 'account.delete', id, `Compte « ${before.name} » supprimé`, before, null);
      return true;
    });
    if (!done) return res.status(404).json({ error: 'Compte introuvable' });
    res.status(204).end();
  })
);

/* ---------- Catégories ---------- */

const uniqueName = (err) => {
  if (err.code === '23505') throw new TreasuryError('Une catégorie porte déjà ce nom');
  throw err;
};

router.post(
  '/categories',
  wrap(async (req, res) => {
    const values = parseCategory(req.body);
    const { rows } = await query(
      `INSERT INTO treasury_categories (name, kind, color, position)
       VALUES ($1, $2, $3, (SELECT COALESCE(MAX(position), 0) + 1 FROM treasury_categories)) RETURNING *`,
      [values.name, values.kind, values.color]
    ).catch(uniqueName);
    res.status(201).json({ category: formatCategory(rows[0]) });
  })
);

router.patch(
  '/categories/:id',
  wrap(async (req, res) => {
    const values = parseCategory(req.body, { partial: true });
    const entries = Object.entries(values);
    if (entries.length === 0) return res.status(400).json({ error: 'Aucun champ à modifier' });
    const { rows } = await query(
      `UPDATE treasury_categories SET ${entries.map(([c], i) => `${c} = $${i + 1}`).join(', ')} WHERE id = $${entries.length + 1} RETURNING *`,
      [...entries.map(([, v]) => v), Number(req.params.id)]
    ).catch(uniqueName);
    if (!rows[0]) return res.status(404).json({ error: 'Catégorie introuvable' });
    res.json({ category: formatCategory(rows[0]) });
  })
);

// Les opérations de la catégorie supprimée deviennent « sans catégorie »
router.delete(
  '/categories/:id',
  wrap(async (req, res) => {
    const id = Number(req.params.id);
    const done = await transaction(async (client) => {
      const { rows } = await client.query('DELETE FROM treasury_categories WHERE id = $1 RETURNING name', [id]);
      if (!rows[0]) return false;
      await log(client, req, 'category.delete', id, `Catégorie « ${rows[0].name} » supprimée`);
      return true;
    });
    if (!done) return res.status(404).json({ error: 'Catégorie introuvable' });
    res.status(204).end();
  })
);

module.exports = router;
