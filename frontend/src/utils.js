export const STATUS_LABELS = {
  active: 'Actif',
  alumni: 'Alumni',
  honorary: 'Honoraire',
  prospect: 'Prospect',
};

// '2024-09-01' → '1 sept. 2024' (parsé en date locale pour éviter les décalages UTC)
export function formatDate(value) {
  if (!value) return '';
  const [y, m, d] = value.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function initials(fullName = '') {
  return fullName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('');
}

// Touche Entrée qui valide une composition IME (accents, japonais, emoji…) : ne doit ni envoyer ni ajouter.
// keyCode 229 : repli pour Safari, qui envoie keydown après compositionend.
export function isComposing(e) {
  return e.nativeEvent?.isComposing || e.isComposing || e.keyCode === 229;
}

// « il y a 3 jours », « il y a 2 h », « à l'instant » (dates passées)
export function timeAgo(value) {
  const seconds = Math.max(0, (Date.now() - new Date(value).getTime()) / 1000);
  const rtf = new Intl.RelativeTimeFormat('fr', { numeric: 'auto' });
  if (seconds < 60) return "à l'instant";
  const steps = [
    [60, 'minute'],
    [24, 'hour'],
    [30, 'day'],
    [12, 'month'],
    [Infinity, 'year'],
  ];
  let amount = seconds / 60;
  let unit = 'minute';
  for (const [size, name] of steps) {
    unit = name;
    if (amount < size) break;
    amount /= size;
  }
  return rtf.format(-Math.floor(amount), unit);
}

// Temps de lecture d'un texte Markdown (200 mots par minute, 1 min au moins)
export function readingMinutes(markdown = '') {
  const words = markdown.replace(/```[\s\S]*?```/g, ' ').replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 200));
}

export const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
export const today = () => new Date().toLocaleDateString('sv-SE'); // AAAA-MM-JJ, fuseau local
export const collator = new Intl.Collator('fr', { sensitivity: 'base' });
export const euroFormat = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
