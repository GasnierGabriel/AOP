// Commandes (demandes d'achat) : statuts, transporteurs, validation des champs (logique pure, testée)
const { parseCents, centsToSql, isValidDate } = require('./treasury');

const ORDER_STATUSES = ['requested', 'pending', 'ordered', 'delivered', 'cancelled'];
const STATUS_LABEL = { requested: 'Demandée', pending: 'En attente', ordered: 'Commandée', delivered: 'Livrée', cancelled: 'Annulée' };

// Transporteurs : lien de suivi construit à partir du numéro
const CARRIERS = {
  laposte: { label: 'La Poste / Colissimo', url: (n) => `https://www.laposte.fr/outils/suivre-vos-envois?code=${n}` },
  chronopost: { label: 'Chronopost', url: (n) => `https://www.chronopost.fr/tracking-no-cms/suivi-page?listeNumerosLT=${n}` },
  dhl: { label: 'DHL', url: (n) => `https://www.dhl.com/fr-fr/home/tracking.html?tracking-id=${n}` },
  ups: { label: 'UPS', url: (n) => `https://www.ups.com/track?loc=fr_FR&tracknum=${n}` },
  fedex: { label: 'FedEx', url: (n) => `https://www.fedex.com/fedextrack/?trknbr=${n}` },
  dpd: { label: 'DPD', url: (n) => `https://trace.dpd.fr/fr/trace/${n}` },
  gls: { label: 'GLS', url: (n) => `https://gls-group.com/FR/fr/suivi-colis?match=${n}` },
  mondialrelay: { label: 'Mondial Relay', url: (n) => `https://www.mondialrelay.fr/suivi-de-colis/?NumeroExpedition=${n}` },
  other: { label: 'Autre', url: null },
};

const URL_RE = /^https?:\/\/[^\s]+\.[^\s]+$/i;

/** Lien de suivi du colis, ou null. Un « numéro » qui est déjà une adresse web est utilisé tel quel. */
function trackingUrl(carrier, number) {
  const n = String(number || '').trim();
  if (!n) return null;
  if (URL_RE.test(n)) return n;
  const c = CARRIERS[carrier];
  return c && c.url ? c.url(encodeURIComponent(n.replace(/\s+/g, ''))) : null;
}

class OrderError extends Error {
  status = 400; // erreur de saisie : renvoyée telle quelle au client par le gestionnaire d'erreurs global
}

const text = (value, max, label, { required = false } = {}) => {
  if (value === null || value === undefined) {
    if (required) throw new OrderError(`${label} requis`);
    return null;
  }
  if (typeof value !== 'string') throw new OrderError(`${label} invalide`);
  const v = value.trim();
  if (required && !v) throw new OrderError(`${label} requis`);
  if (v.length > max) throw new OrderError(`${label} trop long (${max} caractères max)`);
  return v || null;
};

const money = (value, label) => {
  if (value === null || value === undefined || value === '') return null;
  const cents = parseCents(value);
  if (cents === null || cents < 0) throw new OrderError(`${label} invalide (ex : 49,90)`);
  return centsToSql(cents);
};

const date = (value, label) => {
  if (value === null || value === undefined || value === '') return null;
  if (!isValidDate(value)) throw new OrderError(`${label} invalide (AAAA-MM-JJ)`);
  return value;
};

/**
 * Corps d'une commande → colonnes. partial : modification (seuls les champs présents).
 * Le suivi (statut, n° de commande, transporteur, n° de suivi, livraison prévue, montant final) se met à jour
 * en modification ; à la création, la demande part toujours au statut « Demandée ».
 */
function parseOrder(body = {}, { partial = false } = {}) {
  const has = (field) => body[field] !== undefined || !partial;
  const v = {};
  if (has('title')) v.title = text(body.title, 200, 'Article', { required: true });
  if (has('supplier')) v.supplier = text(body.supplier ?? null, 150, 'Fournisseur');
  if (has('url')) {
    v.url = text(body.url ?? null, 2000, 'Lien');
    if (v.url && !URL_RE.test(v.url)) throw new OrderError('Lien invalide : adresse web complète (https://…)');
  }
  if (has('quantity')) {
    const q = body.quantity === undefined || body.quantity === null || body.quantity === '' ? 1 : Number(body.quantity);
    if (!Number.isInteger(q) || q < 1 || q > 100000) throw new OrderError('Quantité invalide');
    v.quantity = q;
  }
  if (has('estimatedAmount')) v.estimated_amount = money(body.estimatedAmount, 'Montant estimé');
  if (has('poleId')) {
    const id = body.poleId === null || body.poleId === '' || body.poleId === undefined ? null : Number(body.poleId);
    if (id !== null && (!Number.isInteger(id) || id <= 0)) throw new OrderError('Pôle invalide');
    v.pole_id = id;
  }
  if (has('neededBy')) v.needed_by = date(body.neededBy, 'Date de besoin');
  if (has('details')) v.details = text(body.details ?? null, 5000, 'Détails');
  if (!partial) return v;

  if (body.status !== undefined) {
    if (!ORDER_STATUSES.includes(body.status)) throw new OrderError('Statut invalide');
    v.status = body.status;
  }
  if (body.orderReference !== undefined) v.order_reference = text(body.orderReference, 100, 'N° de commande');
  if (body.carrier !== undefined) {
    v.carrier = body.carrier || null;
    if (v.carrier !== null && !CARRIERS[v.carrier]) throw new OrderError('Transporteur invalide');
  }
  if (body.trackingNumber !== undefined) v.tracking_number = text(body.trackingNumber, 300, 'N° de suivi');
  if (body.expectedDelivery !== undefined) v.expected_delivery = date(body.expectedDelivery, 'Livraison prévue');
  if (body.finalAmount !== undefined) v.final_amount = money(body.finalAmount, 'Montant payé');
  return v;
}

module.exports = { ORDER_STATUSES, STATUS_LABEL, CARRIERS, trackingUrl, parseOrder, OrderError };
