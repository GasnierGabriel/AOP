// Commandes : statuts dans l'ordre du parcours, et regroupement « en cours »
export const ORDER_STATUSES = [
  { key: 'requested', label: 'Demandée', hint: 'Envoyée, pas encore traitée' },
  { key: 'pending', label: 'En attente', hint: 'Validation, devis, fonds ou stock en attente' },
  { key: 'ordered', label: 'Commandée', hint: 'Commande passée, colis en route' },
  { key: 'delivered', label: 'Livrée', hint: 'Reçue par l’asso' },
  { key: 'cancelled', label: 'Annulée', hint: 'Abandonnée ou refusée' },
];
export const ORDER_STATUS_LABEL = Object.fromEntries(ORDER_STATUSES.map((s) => [s.key, s.label]));
export const OPEN_STATUSES = ['requested', 'pending', 'ordered'];

const euro = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
export const formatAmount = (n) => (n === null || n === undefined ? '' : euro.format(n));

/** Montant saisi (« 49,90 ») → nombre ≥ 0, null si vide, NaN si invalide. */
export function parseOptionalAmount(value) {
  const s = String(value ?? '').replace(/[\s  €]/g, '').replace(',', '.');
  if (!s) return null;
  return /^\d+(\.\d{1,2})?$/.test(s) ? Number(s) : NaN;
}
