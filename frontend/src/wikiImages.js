import api from './api';

// Images du wiki : réservées aux membres connectés. Une balise <img> n'envoie pas la session (en-tête Authorization),
// donc on les télécharge avec elle puis on les affiche via une adresse locale (blob:), gardée en mémoire.
export const WIKI_IMAGE_RE = /^(?:https?:\/\/[^/]+)?\/api\/wiki\/images\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\?w=(\d+)&h=(\d+))?$/i;

export function parseWikiImage(src) {
  const match = WIKI_IMAGE_RE.exec(src || '');
  return match ? { id: match[1].toLowerCase(), width: Number(match[2]) || null, height: Number(match[3]) || null } : null;
}

const cache = new Map(); // id → Promise<adresse blob:>

export function loadWikiImage(id) {
  if (!cache.has(id)) {
    const promise = api.get(`/wiki/images/${id}`, { responseType: 'blob' }).then(({ data }) => URL.createObjectURL(data));
    promise.catch(() => cache.delete(id)); // on retentera au prochain affichage
    cache.set(id, promise);
  }
  return cache.get(id);
}

// Envoi d'une image depuis l'éditeur ; renvoie { id, url, markdown, width, height }
export async function uploadWikiImage(file) {
  const { data } = await api.post('/wiki/images', file, {
    headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name || 'image') },
  });
  return data.image;
}
