// Couleur d'accent d'une catégorie du wiki, stable (calculée à partir de son identifiant texte)
const PALETTE = ['#2563eb', '#e6172f', '#16a34a', '#9333ea', '#ea580c', '#0891b2', '#ca8a04', '#db2777', '#4f46e5', '#0d9488'];

export function categoryColor(slug = '') {
  let hash = 0;
  for (const ch of String(slug)) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  return PALETTE[hash % PALETTE.length];
}
