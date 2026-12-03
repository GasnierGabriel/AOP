// Commandes : demandes d'achat des membres et leur suivi (statut, n° de commande, colis, livraison).
// Tous les membres validés voient et demandent ; le demandeur et le bureau modifient ; le bureau relie la dépense
// à la trésorerie. Suppression : le bureau, ou le demandeur tant que la demande n'est pas traitée.
const express = require('express');
const { query, pool } = require('../db');
const { authenticateToken, requireMember } = require('../auth');
const { avatarUrl } = require('../avatars');
const { CARRIERS, STATUS_LABEL, parseOrder, trackingUrl, OrderError } = require('../orders');
const { notifyNewOrderLater, notifyOrderUpdateLater } = require('../notifications/orders');

const router = express.Router();
router.use(authenticateToken, requireMember);

const wrap = (fn) => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err instanceof OrderError) return res.status(400).json({ error: err.message });
    next(err);
  }
};

const amount = (v) => (v === null || v === undefined ? null : Number(v));
const canEdit = (row, user) => user.is_bureau || row.requested_by === user.id;
const canDelete = (row, user) => user.is_bureau || (row.requested_by === user.id && row.status === 'requested');

const SELECT = `
  SELECT o.*, p.name AS pole_name, u.full_name AS requester_name, u.avatar_id AS requester_avatar
    FROM purchase_orders o
    LEFT JOIN task_poles p ON p.id = o.pole_id
    LEFT JOIN users u ON u.id = o.requested_by`;

function formatOrder(r, viewer, events = []) {
  const order = {
    id: r.id,
    title: r.title,
    supplier: r.supplier || '',
    url: r.url || '',
    quantity: r.quantity,
    estimatedAmount: amount(r.estimated_amount),
    finalAmount: amount(r.final_amount),
    pole: r.pole_id ? { id: r.pole_id, name: r.pole_name } : null,
    neededBy: r.needed_by,
    details: r.details || '',
    status: r.status,
    orderReference: r.order_reference || '',
    carrier: r.carrier || '',
    trackingNumber: r.tracking_number || '',
    trackingUrl: trackingUrl(r.carrier, r.tracking_number),
    expectedDelivery: r.expected_delivery,
    orderedAt: r.ordered_at,
    deliveredAt: r.delivered_at,
    requestedBy: r.requested_by ? { id: r.requested_by, fullName: r.requester_name, avatarUrl: avatarUrl(r.requester_avatar) } : null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    canEdit: canEdit(r, viewer),
    canDelete: canDelete(r, viewer),
    events,
  };
  // Le lien vers la trésorerie ne concerne que le bureau
  if (viewer.is_bureau) order.treasuryOperationId = r.treasury_operation_id;
  return order;
}

async function eventsByOrder(ids, client = { query }) {
  const map = new Map(ids.map((id) => [id, []]));
  if (ids.length === 0) return map;
  const { rows } = await client.query(
    `SELECT e.*, u.full_name FROM purchase_order_events e LEFT JOIN users u ON u.id = e.user_id
      WHERE e.order_id = ANY($1::int[]) ORDER BY e.created_at, e.id`,
    [ids]
  );
  for (const e of rows) {
    map.get(e.order_id)?.push({
      id: e.id,
      kind: e.kind,
      status: e.status,
      note: e.note || '',
      author: e.full_name || null,
      viaAssistant: e.via_mcp,
      date: e.created_at,
    });
  }
  return map;
}

async function loadOrder(id, viewer, client = { query }) {
  const { rows } = await client.query(`${SELECT} WHERE o.id = $1`, [id]);
  if (!rows[0]) return null;
  const events = await eventsByOrder([id], client);
  return formatOrder(rows[0], viewer, events.get(id));
}

const addEvent = (client, req, orderId, kind, { status = null, note = null } = {}) =>
  client.query(
    'INSERT INTO purchase_order_events (order_id, user_id, via_mcp, kind, status, note) VALUES ($1, $2, $3, $4, $5, $6)',
    [orderId, req.user.id, Boolean(req.viaAssistant), kind, status, note]
  );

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

async function checkPole(client, poleId) {
  if (!poleId) return;
  const { rowCount } = await client.query('SELECT 1 FROM task_poles WHERE id = $1', [poleId]);
  if (rowCount === 0) throw new OrderError('Pôle introuvable');
}

const parseNote = (value) => {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new OrderError('Message invalide');
  const v = value.trim();
  if (v.length > 1000) throw new OrderError('Message trop long (1000 caractères max)');
  return v || null;
};


// GET|PUT /notifications — destinataires du mail « nouvelle … » (bureau). Liste vide = tout le bureau.
function recipientsRoutesOrders(router, topic, wrapFn) {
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
recipientsRoutesOrders(router, 'orders', wrap);

// GET /api/commandes — toutes les commandes (plus récentes d'abord), pôles et transporteurs
router.get(
  '/',
  wrap(async (req, res) => {
    const [orders, poles] = await Promise.all([
      query(`${SELECT} ORDER BY o.created_at DESC, o.id DESC`),
      query('SELECT id, name FROM task_poles ORDER BY position, name'),
    ]);
    const events = await eventsByOrder(orders.rows.map((r) => r.id));
    res.json({
      orders: orders.rows.map((r) => formatOrder(r, req.user, events.get(r.id))),
      poles: poles.rows,
      carriers: Object.entries(CARRIERS).map(([key, c]) => ({ key, label: c.label })),
    });
  })
);

// POST /api/commandes — nouvelle demande (statut « Demandée »)
router.post(
  '/',
  wrap(async (req, res) => {
    const v = parseOrder(req.body);
    const note = parseNote(req.body?.note);
    const order = await transaction(async (client) => {
      await checkPole(client, v.pole_id);
      const { rows } = await client.query(
        `INSERT INTO purchase_orders (title, supplier, url, quantity, estimated_amount, pole_id, needed_by, details, requested_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [v.title, v.supplier, v.url, v.quantity, v.estimated_amount, v.pole_id, v.needed_by, v.details, req.user.id]
      );
      await addEvent(client, req, rows[0].id, 'created', { status: 'requested', note });
      return loadOrder(rows[0].id, req.user, client);
    });
    notifyNewOrderLater(order.id, req.user);
    res.status(201).json({ order });
  })
);

// PATCH /api/commandes/:id — demandeur ou bureau ; note : message facultatif joint au changement
router.patch(
  '/:id',
  wrap(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Commande introuvable' });
    const v = parseOrder(req.body, { partial: true });
    const note = parseNote(req.body?.note);

    let treasuryOperationId;
    if (req.body?.treasuryOperationId !== undefined) {
      if (!req.user.is_bureau) return res.status(403).json({ error: 'Seul le bureau relie une commande à la trésorerie' });
      treasuryOperationId = req.body.treasuryOperationId === null ? null : Number(req.body.treasuryOperationId);
      if (treasuryOperationId !== null && (!Number.isInteger(treasuryOperationId) || treasuryOperationId <= 0)) {
        throw new OrderError('Opération de trésorerie invalide');
      }
    }
    if (Object.keys(v).length === 0 && treasuryOperationId === undefined && !note) {
      return res.status(400).json({ error: 'Aucun champ à modifier' });
    }

    const result = await transaction(async (client) => {
      const { rows } = await client.query('SELECT * FROM purchase_orders WHERE id = $1 FOR UPDATE', [id]);
      const before = rows[0];
      if (!before) return { status: 404, error: 'Commande introuvable' };
      if (!canEdit(before, req.user)) {
        return { status: 403, error: 'Seuls le demandeur et le bureau peuvent modifier cette commande' };
      }
      await checkPole(client, v.pole_id);
      if (treasuryOperationId) {
        const { rowCount } = await client.query('SELECT 1 FROM treasury_operations WHERE id = $1', [treasuryOperationId]);
        if (rowCount === 0) throw new OrderError('Opération de trésorerie introuvable');
      }

      const values = { ...v };
      if (treasuryOperationId !== undefined) values.treasury_operation_id = treasuryOperationId;
      const statusChanged = v.status !== undefined && v.status !== before.status;
      const entries = Object.entries(values);
      if (entries.length) {
        const extra = [];
        if (statusChanged && v.status === 'ordered' && !before.ordered_at) extra.push('ordered_at = NOW()');
        if (statusChanged && v.status === 'delivered') extra.push('delivered_at = NOW()', 'ordered_at = COALESCE(ordered_at, NOW())');
        if (statusChanged && v.status !== 'delivered') extra.push('delivered_at = NULL');
        await client.query(
          `UPDATE purchase_orders SET ${[...entries.map(([c], i) => `${c} = $${i + 1}`), ...extra, 'updated_at = NOW()'].join(', ')}
            WHERE id = $${entries.length + 1}`,
          [...entries.map(([, val]) => val), id]
        );
      }

      // Fil : statut (avec le message), suivi du colis, dépense en trésorerie, autres modifications
      const trackingChanged =
        (v.tracking_number !== undefined && (v.tracking_number || null) !== (before.tracking_number || null)) ||
        (v.carrier !== undefined && (v.carrier || null) !== (before.carrier || null));
      const edited = Object.keys(v).some((k) => !['status', 'tracking_number', 'carrier'].includes(k) && String(v[k] ?? '') !== String(before[k] ?? ''));
      if (statusChanged) await addEvent(client, req, id, 'status', { status: v.status, note });
      if (trackingChanged && (v.tracking_number ?? before.tracking_number)) {
        await addEvent(client, req, id, 'tracking', { note: statusChanged ? null : note });
      }
      if (treasuryOperationId !== undefined && treasuryOperationId !== before.treasury_operation_id && treasuryOperationId) {
        await addEvent(client, req, id, 'expense');
      }
      if (!statusChanged && !trackingChanged && (edited || note)) await addEvent(client, req, id, edited ? 'edited' : 'comment', { note });

      return { order: await loadOrder(id, req.user, client), notify: statusChanged || trackingChanged || (!edited && note), note };
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    if (result.notify) notifyOrderUpdateLater(id, req.user, result.note);
    res.json({ order: result.order });
  })
);

// DELETE /api/commandes/:id — bureau, ou demandeur tant que la demande est « Demandée »
router.delete(
  '/:id',
  wrap(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ error: 'Commande introuvable' });
    const { rows } = await query('SELECT * FROM purchase_orders WHERE id = $1', [id]);
    if (!rows[0]) return res.status(404).json({ error: 'Commande introuvable' });
    if (!canDelete(rows[0], req.user)) {
      return res.status(403).json({
        error: `Une commande ${STATUS_LABEL[rows[0].status].toLowerCase()} ne peut être supprimée que par le bureau : passe-la plutôt en « Annulée »`,
      });
    }
    await query('DELETE FROM purchase_orders WHERE id = $1', [id]);
    res.status(204).end();
  })
);

module.exports = router;
