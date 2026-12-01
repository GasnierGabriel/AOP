// Photos de profil : carré WebP 512 px, redressé, sans métadonnées ; formats refusés ; adresse exposée
const test = require('node:test');
const assert = require('node:assert/strict');

let sharp = null;
try {
  sharp = require('sharp');
} catch {
  // sharp absent : tests de conversion ignorés
}
const skip = !sharp && 'sharp non installé';

test('photo couchée d’iPhone avec métadonnées : carré 512 px, WebP, aucune donnée EXIF', { skip }, async () => {
  const { convertAvatar, SIZE } = require('../src/avatars');
  const input = await sharp({ create: { width: 4000, height: 3000, channels: 3, background: '#e6172f' } })
    .jpeg()
    .withExif({ IFD0: { Make: 'Apple', Model: 'iPhone 15' } })
    .withMetadata({ orientation: 6 })
    .toBuffer();
  const meta = await sharp(await convertAvatar(input, 'IMG_0001.JPG')).metadata();
  assert.equal(meta.format, 'webp');
  assert.deepEqual([meta.width, meta.height], [SIZE, SIZE]);
  assert.equal(meta.exif, undefined);
  assert.equal(meta.icc, undefined);
});

test('petite image et GIF animé : carré 512, une seule image', { skip }, async () => {
  const { convertAvatar } = require('../src/avatars');
  const frame = (color) => sharp({ create: { width: 60, height: 40, channels: 3, background: color } }).png().toBuffer();
  const gif = await sharp([await frame('#ff0000'), await frame('#00ff00')], { join: { animated: true } }).gif({ loop: 0 }).toBuffer();
  const meta = await sharp(await convertAvatar(gif, 'anim.gif')).metadata();
  assert.deepEqual([meta.width, meta.height, meta.pages || 1], [512, 512, 1]);
});

test('fichier qui n’est pas une image ou vide : refusé proprement', { skip }, async () => {
  const { convertAvatar } = require('../src/avatars');
  const { ImageError } = require('../src/wikiImages');
  await assert.rejects(convertAvatar(Buffer.from('%PDF-1.4 pas une image'), 'cv.pdf'), ImageError);
  await assert.rejects(convertAvatar(Buffer.alloc(0), 'vide.png'), ImageError);
});

test('adresse de la photo : relative à l’API, absente sans photo', { skip }, () => {
  const { avatarUrl } = require('../src/avatars');
  assert.equal(avatarUrl('0f8fad5b-d9cb-469f-a165-70867728950e'), '/avatars/0f8fad5b-d9cb-469f-a165-70867728950e');
  assert.equal(avatarUrl(null), null);
});
