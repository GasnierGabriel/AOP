// Images du wiki : conversion WebP (taille, rotation, aucune métadonnée), formats refusés, référence dans les pages
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');

let sharp = null;
try {
  sharp = require('sharp');
} catch {
  // sharp absent : tests de conversion ignorés
}
const { convert, firstImage, altFromFilename, ImageError } = require('../src/wikiImages');
const skip = !sharp && 'sharp non installé';

test('grande photo couchée avec GPS : WebP 2000 px max, redressée, sans métadonnées', { skip }, async () => {
  const input = await sharp({ create: { width: 4000, height: 3000, channels: 3, background: '#e6172f' } })
    .jpeg()
    .withExif({ IFD0: { Make: 'Apple', Model: 'iPhone 15' } })
    .withMetadata({ orientation: 6 })
    .toBuffer();
  const { data, width, height } = await convert(input, 'IMG_0001.jpg');
  const meta = await sharp(data).metadata();
  assert.equal(meta.format, 'webp');
  assert.deepEqual([width, height], [1500, 2000]); // redressée (portrait) et réduite à 2000 px
  assert.deepEqual([meta.width, meta.height], [1500, 2000]);
  assert.equal(meta.exif, undefined);
  assert.equal(meta.icc, undefined);
});

test('petite image : jamais agrandie ; GIF animé : reste animé', { skip }, async () => {
  const small = await sharp({ create: { width: 320, height: 200, channels: 4, background: '#000f2e' } }).png().toBuffer();
  const converted = await convert(small, 'schema.png');
  assert.deepEqual([converted.width, converted.height], [320, 200]);

  const frame = (color) => sharp({ create: { width: 50, height: 40, channels: 3, background: color } }).png().toBuffer();
  const gif = await sharp([await frame('#ff0000'), await frame('#00ff00')], { join: { animated: true } }).gif({ loop: 0 }).toBuffer();
  assert.equal((await sharp(gif).metadata()).pages, 2);
  const animated = await convert(gif, 'anim.gif');
  const meta = await sharp(animated.data).metadata();
  assert.equal(meta.pages, 2); // toujours animé
  assert.deepEqual([animated.width, animated.height], [50, 40]); // dimensions d'une image, pas de la pile
});

test('fichier qui n’est pas une image : refusé proprement', { skip }, async () => {
  await assert.rejects(convert(Buffer.from('%PDF-1.4 pas une image'), 'doc.pdf'), ImageError);
});

const heicFile = process.env.TEST_HEIC_FILE;
test('photo HEIC d’iPhone : convertie', { skip: (!sharp || !heicFile) && 'TEST_HEIC_FILE non défini' }, async () => {
  const { data } = await convert(fs.readFileSync(heicFile), 'IMG_4242.HEIC');
  assert.equal((await sharp(data).metadata()).format, 'webp');
});

test('première image citée dans une page, texte alternatif proposé', () => {
  const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
  assert.equal(firstImage(`Intro\n\n![Châssis](/api/wiki/images/${id}?w=1600&h=900)\n`), `/api/wiki/images/${id}?w=1600&h=900`);
  assert.equal(firstImage('![Logo](https://exemple.fr/logo.png)'), null);
  assert.equal(altFromFilename('photo_equipe-silverstone.JPG'), 'photo equipe silverstone');
  assert.equal(altFromFilename(''), 'Image');
});
