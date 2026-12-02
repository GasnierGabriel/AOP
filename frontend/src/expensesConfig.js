import api from './api';

// Notes de frais : statuts dans l'ordre du parcours
export const EXPENSE_STATUSES = [
  { key: 'submitted', label: 'Soumise', hint: 'Déposée ou complétée, pas encore prise en main' },
  { key: 'reviewing', label: 'En vérification', hint: 'Le bureau vérifie les justificatifs' },
  { key: 'needs_info', label: 'À compléter', hint: 'Il manque une information ou un justificatif' },
  { key: 'approved', label: 'Validée', hint: 'Acceptée, virement à faire' },
  { key: 'paid', label: 'Remboursée', hint: 'Virement fait' },
  { key: 'rejected', label: 'Refusée', hint: 'Non acceptée (motif donné au demandeur)' },
];
export const EXPENSE_STATUS_LABEL = Object.fromEntries(EXPENSE_STATUSES.map((s) => [s.key, s.label]));
export const OPEN_EXPENSE_STATUSES = ['submitted', 'reviewing', 'needs_info', 'approved'];

const euro = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
export const formatEuro = (n) => euro.format(n || 0);

export const MAX_FILES = 6;
export const MAX_FILE_MB = 10;
export const ACCEPT_FILES = 'application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif,.pdf';

/** IBAN valide (longueur et clé mod 97) ? Même contrôle que le serveur, pour prévenir avant l'envoi. */
export function isValidIban(value) {
  const iban = String(value || '').replace(/[\s-]/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  const digits = (iban.slice(4) + iban.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let rest = 0;
  for (const d of digits) rest = (rest * 10 + Number(d)) % 97;
  return rest === 1;
}
export const formatIbanInput = (value) =>
  String(value || '')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase()
    .slice(0, 34)
    .replace(/(.{4})/g, '$1 ')
    .trim();

/** Montant saisi (« 42,50 ») → nombre > 0, ou null. */
export function parseAmount(value) {
  const s = String(value ?? '').replace(/[\s  €]/g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const n = Number(s);
  return n > 0 ? n : null;
}

/** Fichier choisi → { name, data } en base64 (envoyé dans le corps JSON). */
export const fileToPayload = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name: file.name, data: String(reader.result).replace(/^data:[^,]*,/, '') });
    reader.onerror = () => reject(new Error(`Lecture impossible de « ${file.name} »`));
    reader.readAsDataURL(file);
  });

export const formatSize = (bytes) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} Ko` : `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} Mo`);

/** Ouvre un justificatif (récupéré avec la session ou le lien de suivi) dans un nouvel onglet. */
export async function openReceipt(path) {
  const win = window.open('', '_blank'); // ouvert tout de suite (sinon bloqué comme fenêtre surgissante)
  try {
    const res = await api.get(path, { responseType: 'blob' });
    const url = URL.createObjectURL(res.data);
    if (win) win.location.href = url;
    else window.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 60 * 1000);
  } catch {
    if (win) win.close();
    window.alert('Impossible d’ouvrir ce justificatif');
  }
}
