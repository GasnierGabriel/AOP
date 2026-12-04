// Justificatifs des notes de frais : les photos sont réenregistrées en JPEG (2400 px au plus, orientation appliquée,
// sans métadonnées ni GPS ; HEIC d'iPhone converti) ; les PDF sont gardés tels quels. Stockés dans la base.
const MAX_SIDE = 2400;
const MAX_PIXELS = 80 * 1000 * 1000;
const { sharp, heicToJpeg } = require('./images');

const toJpeg = (input) =>
  sharp()(input, { failOn: 'none', limitInputPixels: MAX_PIXELS })
    .rotate()
    .resize(MAX_SIDE, MAX_SIDE, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 85, mozjpeg: true })
    .toBuffer();

/** { name, buffer, kind } → { name, mime, data } prêt à stocker. */
async function prepareReceipt({ name, buffer, kind }) {
  if (kind === 'application/pdf') return { name, mime: kind, data: buffer };
  const jpeg = await toJpeg(kind === 'image/heic' ? await heicToJpeg(buffer) : buffer);
  return { name: name.replace(/\.(heic|heif|png|webp|jpe?g)$/i, '') + '.jpg', mime: 'image/jpeg', data: jpeg };
}

module.exports = { prepareReceipt };
