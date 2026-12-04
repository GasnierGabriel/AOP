// Destinataires des mails « nouvelle commande » et « nouvelle note de frais » : choisis par le bureau (ex : trésorier,
// président). Sans choix, tout le bureau est prévenu. Chacun garde sa préférence (Informations de connexion).
const { query, pool } = require('./db');

const TOPICS = {
  orders: { prefColumn: 'notify_orders', bureauOnly: true, label: 'nouvelle demande de commande' },
  expenses: { prefColumn: 'notify_expenses', bureauOnly: true, label: 'note de frais déposée ou complétée' },
};

class RecipientsError extends Error {
  status = 400; // erreur de saisie : renvoyée telle quelle au client par le gestionnaire d'erreurs global
}

/** Membres choisis pour un sujet (vide = tout le bureau). */
async function getRecipients(topic) {
  const { rows } = await query(
    `SELECT u.id, u.full_name, u.is_bureau, u.status FROM notification_recipients n JOIN users u ON u.id = n.user_id
      WHERE n.topic = $1 ORDER BY u.full_name`,
    [topic]
  );
  return rows.map((r) => ({ id: r.id, fullName: r.full_name, isBureau: r.is_bureau, status: r.status }));
}

/** Membres qu'on peut choisir : membres du bureau. */
async function getCandidates(topic) {
  const { rows } = await query(
    `SELECT id, full_name, is_bureau FROM users
      WHERE status <> 'prospect' AND ($1::boolean = FALSE OR is_bureau) AND (is_bureau OR status IN ('active', 'honorary'))
      ORDER BY is_bureau DESC, full_name`,
    [TOPICS[topic].bureauOnly]
  );
  return rows.map((r) => ({ id: r.id, fullName: r.full_name, isBureau: r.is_bureau }));
}

/** Remplace la liste (ids de membres) ; liste vide = retour au bureau entier. */
async function setRecipients(topic, userIds, byUserId) {
  if (!Array.isArray(userIds) || userIds.length > 30 || userIds.some((id) => !Number.isInteger(id) || id <= 0)) {
    throw new RecipientsError('Liste de membres invalide');
  }
  const ids = [...new Set(userIds)];
  const allowed = new Set((await getCandidates(topic)).map((c) => c.id));
  const refused = ids.filter((id) => !allowed.has(id));
  if (refused.length) {
    throw new RecipientsError(TOPICS[topic].bureauOnly ? 'Seuls des membres du bureau peuvent être choisis' : 'Membre introuvable ou non actif');
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM notification_recipients WHERE topic = $1', [topic]);
    for (const id of ids) {
      await client.query('INSERT INTO notification_recipients (topic, user_id, added_by) VALUES ($1, $2, $3)', [topic, id, byUserId]);
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
  return getRecipients(topic);
}

/**
 * Qui prévenir maintenant : les membres choisis (encore valides, préférence active), sinon tout le bureau.
 * exceptUserId : l'auteur de la demande n'est jamais prévenu de sa propre demande.
 */
async function recipientsFor(topic, { exceptUserId = null } = {}) {
  const { prefColumn, bureauOnly } = TOPICS[topic];
  const { rows: chosen } = await query(
    `SELECT u.id, u.email, u.full_name, (u.status <> 'prospect' AND ($2::boolean = FALSE OR u.is_bureau)) AS valid, u.${prefColumn} AS wants
       FROM notification_recipients n JOIN users u ON u.id = n.user_id WHERE n.topic = $1`,
    [topic, bureauOnly]
  );
  const valid = chosen.filter((u) => u.valid);
  // Membres choisis encore valides (même s'ils ont coupé ce mail ou sont l'auteur) : la liste s'applique ;
  // sinon (aucun choix, ou plus aucun membre choisi n'est au bureau / actif) : tout le bureau
  if (valid.length) return valid.filter((u) => u.wants && u.id !== exceptUserId).map(({ id, email, full_name }) => ({ id, email, full_name }));
  const { rows } = await query(`SELECT id, email, full_name FROM users WHERE is_bureau AND status <> 'prospect' AND ${prefColumn} AND id <> $1`, [
    exceptUserId || 0,
  ]);
  return rows;
}

// GET|PUT /notifications sur le routeur d'un module — destinataires du mail « nouvelle … » (bureau). Liste vide = tout le bureau.
function recipientsRoutes(router, topic) {
  const bureauOnly = (req, res, next) =>
    req.user.is_bureau ? next() : res.status(403).json({ error: 'Réservé aux membres du bureau' });
  router.get('/notifications', bureauOnly, async (req, res) => {
    const [recipients, candidates] = await Promise.all([getRecipients(topic), getCandidates(topic)]);
    res.json({ recipients, candidates });
  });
  router.put('/notifications', bureauOnly, async (req, res) => {
    res.json({ recipients: await setRecipients(topic, req.body?.userIds, req.user.id) });
  });
}

module.exports = { TOPICS, RecipientsError, getRecipients, getCandidates, setRecipients, recipientsFor, recipientsRoutes };
