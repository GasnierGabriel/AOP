// Notes de frais : statuts, IBAN, justificatifs et validation des demandes (logique pure, testée)
const crypto = require('crypto');
const { parseCents, centsToSql, isValidDate } = require('./treasury');

const EXPENSE_STATUSES = ['submitted', 'reviewing', 'needs_info', 'approved', 'paid', 'rejected'];
const STATUS_LABEL = {
  submitted: 'Soumise',
  reviewing: 'En vérification',
  needs_info: 'À compléter',
  approved: 'Validée',
  paid: 'Remboursée',
  rejected: 'Refusée',
};
const IBAN_RETENTION_DAYS = 90; // IBAN effacé 90 jours après le remboursement (ou le refus)

const MAX_FILES = 6;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_BYTES = 25 * 1024 * 1024;

class ExpenseError extends Error {
  status = 400; // erreur de saisie : renvoyée telle quelle au client par le gestionnaire d'erreurs global
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const text = (value, max, label, { required = false } = {}) => {
  if (value === null || value === undefined) {
    if (required) throw new ExpenseError(`${label} requis`);
    return null;
  }
  if (typeof value !== 'string') throw new ExpenseError(`${label} invalide`);
  const v = value.trim().replace(/[ \t]+/g, ' ');
  if (required && !v) throw new ExpenseError(`${label} requis`);
  if (v.length > max) throw new ExpenseError(`${label} trop long (${max} caractères max)`);
  return v || null;
};

/** IBAN normalisé (sans espaces, majuscules) s'il est valide (longueur et clé de contrôle mod 97), sinon null. */
function normalizeIban(value) {
  const iban = String(value || '').replace(/[\s-]/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return null;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  const digits = rearranged.replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let rest = 0;
  for (const d of digits) rest = (rest * 10 + Number(d)) % 97;
  return rest === 1 ? iban : null;
}

/** « FR76 •••• •••• 1234 » : jamais l'IBAN complet hors de la fiche bureau. */
const maskIban = (iban) => (iban ? `${iban.slice(0, 4)} •••• •••• ${iban.slice(-4)}` : null);
/** « FR76 3000 6000 0112 3456 7890 189 » */
const formatIban = (iban) => (iban ? iban.replace(/(.{4})/g, '$1 ').trim() : null);

/**
 * Corps d'une note de frais → colonnes. external : saisie depuis le formulaire public (identité et mail requis).
 */
function parseReport(body = {}, { external = false } = {}) {
  const v = {};
  if (external) {
    v.submitter_name = text(body.name, 150, 'Nom et prénom', { required: true });
    v.submitter_email = text(body.email, 254, 'Adresse mail', { required: true });
    if (!EMAIL_RE.test(v.submitter_email)) throw new ExpenseError('Adresse mail invalide');
    v.submitter_email = v.submitter_email.toLowerCase();
  }
  v.title = text(body.title, 200, 'Objet', { required: true });
  v.description = text(body.description ?? null, 5000, 'Détails');
  if (!isValidDate(body.expenseDate)) throw new ExpenseError('Date de la dépense invalide (AAAA-MM-JJ)');
  v.expense_date = body.expenseDate;
  const cents = parseCents(body.amount);
  if (cents === null || cents <= 0) throw new ExpenseError('Montant invalide (ex : 42,50)');
  v.amount = centsToSql(cents);
  if (!external) {
    const pole = body.poleId === null || body.poleId === '' || body.poleId === undefined ? null : Number(body.poleId);
    if (pole !== null && (!Number.isInteger(pole) || pole <= 0)) throw new ExpenseError('Pôle invalide');
    v.pole_id = pole;
  }
  v.iban = normalizeIban(body.iban);
  if (!v.iban) throw new ExpenseError('IBAN invalide : vérifie qu’il est complet (ex : FR76 3000 6000 0112 3456 7890 189)');
  v.iban_holder = text(body.ibanHolder, 150, 'Titulaire du compte', { required: true });
  return v;
}

// Justificatifs : type reconnu d'après les premiers octets (jamais d'après le nom ou le type annoncé)
function sniffFile(buffer) {
  if (buffer.length < 12) return null;
  const head = buffer.subarray(0, 12);
  if (head.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg';
  if (head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (head.subarray(0, 4).toString('latin1') === 'RIFF' && head.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  const brand = head.subarray(4, 12).toString('latin1');
  if (/^ftyp(heic|heix|hevc|heim|heis|mif1|msf1)/.test(brand)) return 'image/heic';
  return null;
}

/** Fichiers envoyés en base64 ({ name, data }) → [{ name, buffer, kind }], avec les limites de nombre et de taille. */
function decodeFiles(files, { required = true } = {}) {
  if (files === undefined || files === null) files = [];
  if (!Array.isArray(files)) throw new ExpenseError('Justificatifs invalides');
  if (required && files.length === 0) throw new ExpenseError('Ajoute au moins un justificatif (facture, ticket : PDF ou photo)');
  if (files.length > MAX_FILES) throw new ExpenseError(`${MAX_FILES} justificatifs au plus`);
  let total = 0;
  return files.map((f, i) => {
    if (!f || typeof f.data !== 'string') throw new ExpenseError(`Justificatif ${i + 1} invalide`);
    const buffer = Buffer.from(f.data.replace(/^data:[^,]*,/, ''), 'base64');
    total += buffer.length;
    if (buffer.length > MAX_FILE_BYTES) throw new ExpenseError(`« ${f.name || `Justificatif ${i + 1}`} » dépasse 10 Mo`);
    if (total > MAX_TOTAL_BYTES) throw new ExpenseError('Justificatifs trop lourds au total (25 Mo au plus)');
    const kind = sniffFile(buffer);
    if (!kind) throw new ExpenseError(`« ${f.name || `Justificatif ${i + 1}`} » : format non pris en charge (PDF, JPEG, PNG, WebP ou HEIC)`);
    const name = String(f.name || `justificatif-${i + 1}`).replace(/[\\/\u0000-\u001f]/g, '_').slice(0, 150);
    return { name, buffer, kind };
  });
}

// Lien de suivi : jeton aléatoire (192 bits) donné par mail ; il est remis dans chaque mail de statut, donc stocké
const newTrackingToken = () => crypto.randomBytes(24).toString('base64url');
const TOKEN_RE = /^[A-Za-z0-9_-]{32}$/;

module.exports = {
  EXPENSE_STATUSES,
  STATUS_LABEL,
  IBAN_RETENTION_DAYS,
  MAX_FILES,
  ExpenseError,
  normalizeIban,
  maskIban,
  formatIban,
  parseReport,
  sniffFile,
  decodeFiles,
  newTrackingToken,
  TOKEN_RE,
};
