// Outils d'image communs : sharp chargé à la demande (sans cache d'images en mémoire), HEIC d'iPhone converti en JPEG
// par heic-convert (les binaires précompilés de sharp ne décodent pas le HEVC).
let sharpLib = null;
const sharp = () => {
  if (!sharpLib) {
    sharpLib = require('sharp');
    sharpLib.cache(false);
  }
  return sharpLib;
};

// HEIC d'après le nom du fichier ou la signature « ftyphei… »
const isHeic = (input, filename = '') => /\.(heic|heif)$/i.test(filename) || input.slice(4, 12).toString('latin1').startsWith('ftyphei');

const heicToJpeg = async (input, quality = 0.9) => Buffer.from(await require('heic-convert')({ buffer: input, format: 'JPEG', quality }));

module.exports = { sharp, isHeic, heicToJpeg };
