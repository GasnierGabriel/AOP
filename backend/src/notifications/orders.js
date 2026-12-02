// Mails des commandes : nouvelle demande → bureau ; statut ou suivi du colis modifié → demandeur.
// Jamais à l'auteur de la modification ; désactivable par chacun (Informations de connexion → Notifications).
const { query } = require('../db');
const mailer = require('../mailer');
const { STATUS_LABEL, CARRIERS, trackingUrl } = require('../orders');
const { frDate } = require('./time');

const euro = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const link = (id) => `${mailer.PUBLIC_URL}/commandes?commande=${id}`;
const FOOTER = 'Mail envoyé par Périclès pour le suivi des commandes. Pour ne plus le recevoir : Informations de connexion → Notifications par mail.';

async function loadOrder(id) {
  const { rows } = await query(
    `SELECT o.*, to_char(o.needed_by, 'YYYY-MM-DD') AS needed_by_iso, to_char(o.expected_delivery, 'YYYY-MM-DD') AS expected_iso,
            p.name AS pole, u.full_name AS requester_name, u.email AS requester_email, u.status AS requester_status,
            u.notify_orders AS requester_notify
       FROM purchase_orders o
       LEFT JOIN task_poles p ON p.id = o.pole_id
       LEFT JOIN users u ON u.id = o.requested_by
      WHERE o.id = $1`,
    [id]
  );
  return rows[0] || null;
}

const describe = (o) =>
  [
    o.supplier,
    o.quantity > 1 ? `× ${o.quantity}` : null,
    o.estimated_amount !== null ? `≈ ${euro.format(Number(o.estimated_amount))}` : null,
    o.pole,
    o.needed_by_iso ? `pour le ${frDate(o.needed_by_iso)}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

function buildNewOrderMail({ recipient, actor, order }) {
  const firstName = String(recipient.full_name || '').split(' ')[0] || '';
  const paragraphs = [`Bonjour ${firstName},`, `${actor.full_name} demande une commande :`, { item: order.title, note: describe(order) }];
  if (order.details) paragraphs.push(`Détails : ${order.details.length > 500 ? `${order.details.slice(0, 500).trimEnd()}…` : order.details}`);
  if (order.url) paragraphs.push(`Lien : ${order.url}`);
  const { text, html } = mailer.layout({
    title: 'Nouvelle demande de commande',
    paragraphs,
    button: { label: 'Voir la demande', url: link(order.id) },
    footer: FOOTER,
  });
  return { subject: `Périclès · Demande de commande : ${order.title}`, text, html };
}

function buildStatusMail({ actor, order, note }) {
  const firstName = String(order.requester_name || '').split(' ')[0] || '';
  const paragraphs = [`Bonjour ${firstName},`, `${actor.full_name} a mis à jour ta demande :`, { item: order.title, note: `${STATUS_LABEL[order.status]}` }];
  if (note) paragraphs.push(`Message : ${note}`);
  if (order.expected_iso && order.status === 'ordered') paragraphs.push(`Livraison prévue le ${frDate(order.expected_iso)}.`);
  if (order.tracking_number) {
    const url = trackingUrl(order.carrier, order.tracking_number);
    paragraphs.push(`Suivi du colis${order.carrier ? ` (${CARRIERS[order.carrier]?.label || order.carrier})` : ''} : ${order.tracking_number}${url && url !== order.tracking_number ? ` · ${url}` : ''}`);
  }
  const { text, html } = mailer.layout({
    title: `Commande ${STATUS_LABEL[order.status].toLowerCase()}`,
    paragraphs,
    button: { label: 'Voir la commande', url: link(order.id) },
    footer: FOOTER,
  });
  return { subject: `Périclès · ${order.title} : ${STATUS_LABEL[order.status].toLowerCase()}`, text, html };
}

const enabled = () => mailer.isEnabled() && process.env.ORDER_NOTIFICATIONS !== 'off';

async function notifyNewOrder(orderId, actor) {
  if (!enabled()) return { sent: 0 };
  const order = await loadOrder(orderId);
  if (!order) return { sent: 0 };
  const { rows: recipients } = await query(
    `SELECT id, email, full_name FROM users WHERE is_bureau AND status <> 'prospect' AND notify_orders AND id <> $1`,
    [actor.id]
  );
  let sent = 0;
  for (const recipient of recipients) {
    try {
      await mailer.sendMail({ to: recipient.email, ...buildNewOrderMail({ recipient, actor, order }) });
      sent += 1;
    } catch (err) {
      console.error(`📧 Commande ${orderId} : échec de l'envoi à ${recipient.email} : ${err.message}`);
    }
  }
  return { sent };
}

async function notifyOrderUpdate(orderId, actor, note) {
  if (!enabled()) return { sent: 0 };
  const order = await loadOrder(orderId);
  if (!order || !order.requested_by || order.requested_by === actor.id) return { sent: 0 };
  if (!order.requester_notify || !['active', 'honorary', 'alumni'].includes(order.requester_status)) return { sent: 0 };
  await mailer.sendMail({ to: order.requester_email, ...buildStatusMail({ actor, order, note }) });
  return { sent: 1 };
}

// Envois sans retarder la réponse de l'API
const later = (promise, label) => promise.catch((err) => console.error(`📧 ${label} : échec`, err));
const notifyNewOrderLater = (orderId, actor) => later(notifyNewOrder(orderId, actor), 'Nouvelle commande');
const notifyOrderUpdateLater = (orderId, actor, note) => later(notifyOrderUpdate(orderId, actor, note), 'Suivi de commande');

module.exports = { notifyNewOrder, notifyOrderUpdate, notifyNewOrderLater, notifyOrderUpdateLater, buildNewOrderMail, buildStatusMail };
