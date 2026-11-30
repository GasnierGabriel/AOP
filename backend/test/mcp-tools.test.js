// Outils MCP : chemins d'albums de la galerie, repérage des images du wiki (garde-fou de wiki_modifier_page)
const test = require('node:test');
const assert = require('node:assert/strict');
const { albumPaths, wikiImages } = require('../src/mcp/tools');

test('chemin lisible des albums, sans le dossier racine du Drive', () => {
  const albums = [
    { id: 1, name: 'Galerie Photo', parentId: null, isUnsorted: true },
    { id: 2, name: '2025', parentId: 1 },
    { id: 3, name: 'Silverstone', parentId: 2 },
    { id: 4, name: 'Jour 1', parentId: 3 },
    { id: 5, name: 'Orphelin', parentId: 99 },
  ];
  const paths = albumPaths(albums);
  assert.equal(paths.get(4), '2025 › Silverstone › Jour 1');
  assert.equal(paths.get(2), '2025');
  assert.equal(paths.get(1), 'Galerie Photo');
  assert.equal(paths.get(5), 'Orphelin');
});

test('images du wiki repérées dans le Markdown, liens externes ignorés', () => {
  const a = '0f8fad5b-d9cb-469f-a165-70867728950e';
  const b = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
  const md = `Intro\n\n![Châssis 2026](/api/wiki/images/${a}?w=1600&h=900)\n\ntexte ![](https://pericles.arece.eu/api/wiki/images/${b.toUpperCase()})\n\n![Logo](https://exemple.fr/logo.png)`;
  const found = wikiImages(md);
  assert.deepEqual(found.map((i) => i.id), [a, b]);
  assert.equal(found[0].legende, 'Châssis 2026');
  assert.equal(found[0].markdown, `![Châssis 2026](/api/wiki/images/${a}?w=1600&h=900)`);
  assert.deepEqual(wikiImages(''), []);
});
