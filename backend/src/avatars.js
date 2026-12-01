// Photos de profil : envoyées par le membre, recadrées en carré 512 px (centrées sur la zone la plus intéressante),
// converties en WebP sans métadonnées (ni GPS ni appareil), stockées dans la base (donc dans les sauvegardes).
// Servies à une adresse au nom aléatoire (UUID), changée à chaque nouvelle photo : l'adresse n'est donnée que par les
// API qui montrent déjà ce membre (annuaire, tâches…), et une ancienne adresse cesse de fonctionner.
const { pool, query } = require('./db');
const { ImageError } = require('./wikiImages');

const MAX_INPUT_BYTES = 15 * 1024 * 1024;
const SIZE = 512;
const MAX_PIXELS = 60 * 1000 * 1000;
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const avatarUrl = (avatarId) => (avatarId ? `/avatars/${avatarId}` : null); // relatif à l'adresse de l'API

let sharpLib = null;
const sharp = () => {
  if (!sharpLib) {
    sharpLib = require('sharp');
    sharpLib.cache(false);
  }
  return sharpLib;
};

async function toSquareWebp(input) {
  return sharp()(input, { failOn: 'none', limitInputPixels: MAX_PIXELS }) // GIF animé : première image seulement
    .rotate() // orientation EXIF appliquée puis oubliée
    .resize(SIZE, SIZE, { fit: 'cover', position: 'attention' })
    .webp({ quality: 82 }) // sans withMetadata : aucune donnée EXIF / GPS conservée
    .toBuffer();
}

/** Image envoyée → carré WebP ; HEIC d'iPhone converti d'abord en JPEG (sharp ne lit pas le HEVC). */
async function convertAvatar(input, filename = '') {
  if (!Buffer.isBuffer(input) || input.length === 0) throw new ImageError('Aucune image reçue');
  try {
    return await toSquareWebp(input);
  } catch {
    const heic = /\.(heic|heif)$/i.test(filename) || input.slice(4, 12).toString('latin1').startsWith('ftyphei');
    if (!heic) throw new ImageError("Format d'image non reconnu (JPEG, PNG, WebP, GIF, AVIF ou HEIC)");
    const jpeg = Buffer.from(await require('heic-convert')({ buffer: input, format: 'JPEG', quality: 0.9 }));
    return toSquareWebp(jpeg);
  }
}

/** Nouvelle photo d'un membre (ses anciennes sont supprimées) ; renvoie son adresse. */
async function setAvatar(userId, input, filename) {
  const data = await convertAvatar(input, filename);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [userId]);
    const { rows } = await client.query(
      'INSERT INTO user_avatars (user_id, data, size_bytes) VALUES ($1, $2, $3) RETURNING id',
      [userId, data, data.length]
    );
    await client.query('UPDATE users SET avatar_id = $2 WHERE id = $1', [userId, rows[0].id]);
    await client.query('DELETE FROM user_avatars WHERE user_id = $1 AND id <> $2', [userId, rows[0].id]);
    await client.query('COMMIT');
    return avatarUrl(rows[0].id);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Retire la photo d'un membre : plus aucune image de lui en base, son ancienne adresse ne répond plus. */
async function removeAvatar(userId) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('UPDATE users SET avatar_id = NULL WHERE id = $1', [userId]);
    const { rowCount } = await client.query('DELETE FROM user_avatars WHERE user_id = $1', [userId]);
    await client.query('COMMIT');
    return rowCount > 0;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function getAvatar(id) {
  if (!ID_RE.test(id || '')) return null;
  const { rows } = await query('SELECT data FROM user_avatars WHERE id = $1', [id]);
  return rows[0] || null;
}

module.exports = { MAX_INPUT_BYTES, SIZE, avatarUrl, convertAvatar, setAvatar, removeAvatar, getAvatar };
