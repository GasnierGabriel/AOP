// Petites validations d'entrée communes aux routes

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Identifiant d'URL : entier strictement positif tenant dans une colonne INTEGER, sinon null
function parseId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 && id < 2 ** 31 ? id : null;
}

// Date AAAA-MM-JJ qui existe vraiment (refuse le 31 février)
function isValidDate(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

// Texte facultatif nettoyé : null si vide, undefined si invalide
function optionalText(value, max) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  if (!text) return null;
  return text.length <= max ? text : undefined;
}

// .catch(unique('…')) : violation d'unicité (23505) → 409 { error: message } via le gestionnaire global ; autre erreur relancée
const unique = (message) => (err) => {
  throw err.code === '23505' ? Object.assign(new Error(message), { status: 409 }) : err;
};

class InputError extends Error {
  status = 400; // erreur de saisie : renvoyée telle quelle au client par le gestionnaire d'erreurs global
}

// Texte saisi : null si absent ou vide, InputError si invalide, requis ou trop long. Espaces internes réduits sauf keepSpaces.
const text = (value, max, label, { required = false, keepSpaces = false } = {}) => {
  if (value === null || value === undefined) {
    if (required) throw new InputError(`${label} requis`);
    return null;
  }
  if (typeof value !== 'string') throw new InputError(`${label} invalide`);
  const v = keepSpaces ? value.trim() : value.trim().replace(/[ \t]+/g, ' ');
  if (required && !v) throw new InputError(`${label} requis`);
  if (v.length > max) throw new InputError(`${label} trop long (${max} caractères max)`);
  return v || null;
};

// Identifiant facultatif : null si absent ou vide, sinon id valide (parseId) ; InputError « <label> invalide » sinon
const optionalId = (value, label) => {
  if (value === null || value === '' || value === undefined) return null;
  const id = parseId(value);
  if (!id) throw new InputError(`${label} invalide`);
  return id;
};

module.exports = { parseId, isValidDate, optionalText, unique, InputError, text, optionalId };
