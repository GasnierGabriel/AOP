// Images du wiki : envoyées depuis l'éditeur, converties en WebP (2000 px max, redressées, sans métadonnées ni GPS)
// et stockées dans la base (incluses dans les sauvegardes). Servies aux seuls membres connectés.
const { query } = require('./db');

const MAX_INPUT_BYTES = 20 * 1024 * 1024;
const MAX_SIDE = 2000;
const QUALITY = 82;
const MAX_PIXELS = 60 * 1000 * 1000; // garde-fou contre les images démesurées
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Référence d'une image dans le Markdown : /api/wiki/images/<uuid>?w=…&h=…
const IMAGE_REF_RE = /\/api\/wiki\/images\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(\?w=\d+&h=\d+)?/i;

let sharpLib = null;
const sharp = () => {
  if (!sharpLib) {
    sharpLib = require('sharp');
    sharpLib.cache(false);
  }
  return sharpLib;
};

class ImageError extends Error {}

async function toWebp(input) {
  const meta = await sharp()(input, { failOn: 'none', limitInputPixels: MAX_PIXELS }).metadata();
  const animated = (meta.pages || 1) > 1 && ['gif', 'webp'].includes(meta.format);
  const { data, info } = await sharp()(input, { failOn: 'none', limitInputPixels: MAX_PIXELS, animated })
    .rotate() // orientation EXIF appliquée, puis oubliée
    .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: QUALITY }) // sans withMetadata : aucune donnée EXIF / GPS conservée
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.pageHeight || info.height };
}

// Image envoyée (octets bruts) → WebP ; HEIC d'iPhone converti d'abord en JPEG (sharp ne lit pas le HEVC)
async function convert(input, filename = '') {
  try {
    return await toWebp(input);
  } catch (err) {
    const heic = /\.(heic|heif)$/i.test(filename) || input.slice(4, 12).toString('latin1').startsWith('ftyphei');
    if (!heic) throw new ImageError("Format d'image non reconnu (JPEG, PNG, WebP, GIF, AVIF ou HEIC)");
    const jpeg = Buffer.from(await require('heic-convert')({ buffer: input, format: 'JPEG', quality: 0.9 }));
    return toWebp(jpeg);
  }
}

// Texte alternatif proposé : nom du fichier sans extension ni tirets
function altFromFilename(filename) {
  return (
    String(filename || '')
      .replace(/\.[a-z0-9]{2,5}$/i, '')
      .replace(/[_-]+/g, ' ')
      .replace(/[[\]()]/g, '')
      .trim()
      .slice(0, 120) || 'Image'
  );
}

async function saveImage(input, { filename, userId }) {
  if (!Buffer.isBuffer(input) || input.length === 0) throw new ImageError('Aucune image reçue');
  const { data, width, height } = await convert(input, filename);
  const { rows } = await query(
    `INSERT INTO wiki_images (data, width, height, size_bytes, original_name, uploaded_by)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [data, width, height, data.length, String(filename || '').slice(0, 255) || null, userId]
  );
  const url = `/api/wiki/images/${rows[0].id}?w=${width}&h=${height}`;
  const alt = altFromFilename(filename);
  return { id: rows[0].id, width, height, sizeBytes: data.length, url, markdown: `![${alt}](${url})` };
}

async function getImage(id) {
  if (!ID_RE.test(id)) return null;
  const { rows } = await query('SELECT data, mime_type FROM wiki_images WHERE id = $1', [id]);
  return rows[0] || null;
}

// Première image du wiki citée dans une page (vignette des listes)
function firstImage(content) {
  const match = IMAGE_REF_RE.exec(content || '');
  return match ? match[0] : null;
}

module.exports = { MAX_INPUT_BYTES, ImageError, convert, saveImage, getImage, firstImage, altFromFilename };
