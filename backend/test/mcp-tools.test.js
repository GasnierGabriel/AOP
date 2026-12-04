// Outils MCP : chemins d'albums de la galerie, repérage des images du wiki (garde-fou de wiki_modifier_page)
const test = require('node:test');
const assert = require('node:assert/strict');
const { albumPaths, wikiImages, findTask, dependsOnList, taskView } = require('../src/mcp/tools');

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

const TASKS = [
  { id: 1, title: 'Réserver la salle', status: 'done', priority: 'medium', assignees: [], dependsOn: [] },
  { id: 2, title: 'Devis traiteur', status: 'doing', priority: 'medium', assignees: [], dependsOn: [] },
  { id: 3, title: 'Envoyer les invitations', status: 'todo', priority: 'medium', assignees: [], dependsOn: [1] },
  { id: 4, title: 'Budget du gala', status: 'todo', priority: 'medium', assignees: [], dependsOn: [1, 2] },
  { id: 5, title: 'Budget du forum', status: 'todo', priority: 'medium', assignees: [], dependsOn: [] },
];

test('tâche désignée par id ou par titre (exact, partie unique), sinon erreur explicite', () => {
  assert.equal(findTask(TASKS, 3).id, 3);
  assert.equal(findTask(TASKS, '4').id, 4);
  assert.equal(findTask(TASKS, 'reserver la SALLE').id, 1);
  assert.equal(findTask(TASKS, 'traiteur').id, 2);
  assert.throws(() => findTask(TASKS, 'budget'), /plusieurs tâches : 4 « Budget du gala », 5 « Budget du forum »/);
  assert.throws(() => findTask(TASKS, 'piste'), /Aucune tâche/);
  assert.throws(() => findTask(TASKS, 99), /introuvable/);
});

test('liste « dépend de » : remplacer, ajouter, retirer', () => {
  assert.deepEqual(dependsOnList({ depend_de: ['traiteur', 1] }, TASKS, [5]), [2, 1]);
  assert.deepEqual(dependsOnList({ depend_de: [] }, TASKS, [1, 2]), []);
  assert.deepEqual(dependsOnList({ ajouter_depend_de: [2, 'salle'] }, TASKS, [1]), [1, 2]);
  assert.deepEqual(dependsOnList({ retirer_depend_de: ['salle'] }, TASKS, [1, 2]), [2]);
});

test('vue d’une tâche : dépendances et état « bloquée »', () => {
  const byId = new Map(TASKS.map((t) => [t.id, t]));
  assert.equal(taskView(TASKS[2], byId).bloquee, undefined); // la salle est réservée
  assert.deepEqual(taskView(TASKS[2], byId).depend_de, [1]);
  assert.equal(taskView(TASKS[3], byId).bloquee, true); // le devis traiteur est en cours
  assert.equal('depend_de' in taskView(TASKS[4], byId), false);
  assert.equal(taskView(TASKS[3], 0).bloquee, undefined); // appelé par Array.map (index) : pas d'erreur
});

test('trésorerie : compte par id ou nom, compte unique implicite, rattachements par nom', () => {
  const { findAccount, linkIds } = require('../src/mcp/tools');
  const accounts = [
    { id: 1, name: 'Compte courant', archived: false },
    { id: 2, name: 'Livret A', archived: false },
    { id: 3, name: 'Ancien compte', archived: true },
  ];
  assert.equal(findAccount(accounts, 2).name, 'Livret A');
  assert.equal(findAccount(accounts, 'livret').id, 2);
  assert.equal(findAccount(accounts, '1').id, 1);
  assert.throws(() => findAccount(accounts, undefined), /Précise le compte : Compte courant, Livret A/);
  assert.equal(findAccount(accounts.slice(0, 1), undefined).id, 1);
  assert.throws(() => findAccount([], undefined), /créer un compte/);
  const data = {
    categories: [{ id: 7, name: 'Pièces et matériel' }, { id: 8, name: 'Sponsoring' }],
    poles: [{ id: 4, name: 'Mécanique' }],
    sponsors: [{ id: 9, name: 'Safran' }],
  };
  assert.deepEqual(linkIds({ categorie: 'pieces', pole: 'méca', partenaire: null }, data), { categoryId: 7, poleId: 4, sponsorId: null });
  assert.deepEqual(linkIds({}, data), {});
  assert.throws(() => linkIds({ categorie: 'Voyage' }, data), /introuvable/);
});

test('arguments d’un outil → corps de l’API : seulement les champs fournis (null compris)', () => {
  const { pick } = require('../src/mcp/tools');
  assert.deepEqual(pick({ titre: 'x', echeance: null, statut: undefined }, { titre: 'title', statut: 'status', echeance: 'dueDate' }), { title: 'x', dueDate: null });
  assert.deepEqual(pick({}, { titre: 'title' }), {});
});

test('notes de frais : vue du membre et vue du bureau, jamais d’IBAN complet', () => {
  const { expenseView } = require('../src/mcp/tools');
  const r = {
    id: 4, reference: 'NDF-2026-0004', title: 'Péage', amount: 42.5, expenseDate: '2026-11-20', status: 'needs_info', createdAt: '2026-12-02T10:00:00Z',
    pole: null, files: [{}, {}], statusMessage: 'Ticket retour ?', submitter: { name: 'Jeanne', email: 'j@x.org', isExternal: true },
    iban: 'FR76 •••• •••• 0189', treasuryOperationId: null,
  };
  const member = expenseView(r);
  assert.equal(member.statut, 'À compléter');
  assert.equal(member.justificatifs, 2);
  assert.equal(member.dernier_message_du_bureau, 'Ticket retour ?');
  assert.equal('demandeur' in member, false);
  assert.equal('iban' in member, false);
  const bureau = expenseView(r, { bureau: true });
  assert.equal(bureau.demandeur, 'Jeanne');
  assert.equal(bureau.externe, true);
  assert.equal(bureau.iban, 'FR76 •••• •••• 0189 (masqué)');
});
