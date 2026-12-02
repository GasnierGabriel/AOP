// Justificatifs des notes de frais : les photos sont réenregistrées en JPEG (2400 px au plus, orientation appliquée,
// sans métadonnées ni GPS ; HEIC d'iPhone converti) ; les PDF sont gardés tels quels. Stockés dans la base.
const MAX_SIDE = 2400;
const MAX_PIXELS = 80 * 1000 * 1000;

let sharpLib = null;
const sharp = () => {
  if (!sharpLib) {
    sharpLib = require('sharp');
    sharpLib.cache(false);
  }
  return sharpLib;
};

const toJpeg = (input) =>
  sharp()(input, { failOn: 'none', limitInputPixels: MAX_PIXELS })
    .rotate()
    .resize(MAX_SIDE, MAX_SIDE, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 85, mozjpeg: true })
    .toBuffer();

/** { name, buffer, kind } → { name, mime, data } prêt à stocker. */
async function prepareReceipt({ name, buffer, kind }) {
  if (kind === 'application/pdf') return { name, mime: kind, data: buffer };
  let jpeg;
  if (kind === 'image/heic') {
    const decoded = Buffer.from(await require('heic-convert')({ buffer, format: 'JPEG', quality: 0.9 }));
    jpeg = await toJpeg(decoded);
  } else {
    jpeg = await toJpeg(buffer);
  }
  return { name: name.replace(/\.(heic|heif|png|webp|jpe?g)$/i, '') + '.jpg', mime: 'image/jpeg', data: jpeg };
}

module.exports = { prepareReceipt };
