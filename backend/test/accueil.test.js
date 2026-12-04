// Page d'accueil : calculs du tableau de bord et filtrage des blocs selon les droits (logique pure, sans base)
const test = require('node:test');
const assert = require('node:assert/strict');
const accueil = require('../src/accueil');

const TODAY = '2026-12-01';

test('date du jour à Paris, y compris autour de minuit UTC', () => {
  assert.equal(accueil.parisDate(new Date('2026-12-01T10:00:00Z')), '2026-12-01');
  assert.equal(accueil.parisDate(new Date('2026-11-30T23:30:00Z')), '2026-12-01'); // déjà le 1er à Paris
  assert.equal(accueil.parisDate(new Date('2026-07-31T22:30:00Z')), '2026-08-01'); // heure d'été (UTC+2)
});

test('heure de Paris (exports quotidiens, notifications), y compris minuit et heure d’été', () => {
  const { parisParts } = require('../src/notifications/time');
  assert.equal(parisParts(new Date('2026-12-01T05:30:00Z')).hour, 6);
  assert.equal(parisParts(new Date('2026-11-30T23:30:00Z')).hour, 0); // minuit : 0, pas 24
  assert.equal(parisParts(new Date('2026-07-31T04:10:00Z')).hour, 6); // UTC+2
});

test('ajout de jours et début de mois', () => {
  assert.equal(accueil.addDays('2026-12-30', 3), '2027-01-02');
  assert.equal(accueil.addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(accueil.addDays('2026-03-28', 2), '2026-03-30'); // passage à l'heure d'été sans décalage
  assert.equal(accueil.monthStart('2026-12-17'), '2026-12-01');
});

test('prénom tiré du nom complet', () => {
  assert.equal(accueil.firstName('Marie-Claire Dupont'), 'Marie-Claire');
  assert.equal(accueil.firstName('  Léo   Martin '), 'Léo');
  assert.equal(accueil.firstName(''), '');
  assert.equal(accueil.firstName(undefined), '');
  assert.equal(accueil.firstName(null), ''); // nom absent (ex : note de frais d'un membre) : pas de « null »
});

test('blocs autorisés selon le profil', () => {
  assert.deepEqual(accueil.sectionsFor({ status: 'prospect' }), {
    pending: true, member: false, gallery: false, sponsoring: false, bureau: false,
  });
  // Un prospect ne voit rien, même si un droit lui était attribué par erreur
  assert.deepEqual(accueil.sectionsFor({ status: 'prospect', canViewGallery: true, canAccessSponsoring: true }), {
    pending: true, member: false, gallery: false, sponsoring: false, bureau: false,
  });
  assert.deepEqual(accueil.sectionsFor({ status: 'active', canViewGallery: true }), {
    pending: false, member: true, gallery: true, sponsoring: false, bureau: false,
  });
  // Honoraire L1 : membre validé sans galerie
  assert.deepEqual(accueil.sectionsFor({ status: 'honorary', canViewGallery: false }), {
    pending: false, member: true, gallery: false, sponsoring: false, bureau: false,
  });
  assert.deepEqual(accueil.sectionsFor({ status: 'active', canViewGallery: true, canAccessSponsoring: true }), {
    pending: false, member: true, gallery: true, sponsoring: true, bureau: false,
  });
  assert.deepEqual(accueil.sectionsFor({ status: 'alumni', isBureau: true, canViewGallery: true, canAccessSponsoring: true }), {
    pending: false, member: true, gallery: true, sponsoring: true, bureau: true,
  });
  assert.equal(accueil.sectionsFor({}).member, false); // profil inconnu : rien
});

const FULL_DATA = {
  today: TODAY,
  user: { firstName: 'Léa' },
  myTasks: { counts: { open: 1 }, items: [] },
  upcoming: { days: 14, total: 0, items: [] },
  stats: { members: { total: 3 }, tasks: { open: 2 }, wiki: { pages: 4 }, gallery: { albums: 1, photos: 9 } },
  activity: { wiki: [{ slug: 'a' }], tasksDone: [], albums: [{ id: 1 }] },
  sponsoring: { signed: { count: 1, amount: 500 } },
  bureau: { pendingCount: 2, pending: [] },
};

test('réponse d’un prospect : uniquement le message d’attente', () => {
  const out = accueil.assembleDashboard(accueil.sectionsFor({ status: 'prospect' }), FULL_DATA);
  assert.equal(out.pending, true);
  assert.deepEqual(out.user, { firstName: 'Léa' });
  for (const key of ['myTasks', 'upcoming', 'stats', 'activity', 'sponsoring', 'bureau']) assert.equal(out[key], undefined, key);
});

test('réponse d’un membre sans galerie ni sponsoring : ces blocs sont retirés', () => {
  const out = accueil.assembleDashboard(accueil.sectionsFor({ status: 'honorary' }), FULL_DATA);
  assert.equal(out.pending, false);
  assert.equal(out.stats.gallery, null);
  assert.deepEqual(out.activity.albums, []);
  assert.equal(out.sponsoring, null);
  assert.equal(out.bureau, null);
  assert.equal(out.stats.wiki.pages, 4);
});

test('réponse du bureau : tous les blocs', () => {
  const sections = accueil.sectionsFor({ status: 'active', isBureau: true, canViewGallery: true, canAccessSponsoring: true });
  const out = accueil.assembleDashboard(sections, FULL_DATA);
  assert.equal(out.sponsoring.signed.amount, 500);
  assert.equal(out.bureau.pendingCount, 2);
  assert.equal(out.stats.gallery.photos, 9);
  assert.equal(out.activity.albums.length, 1);
});

test('chiffres de l’annuaire limités aux membres visibles, sans les prospects', () => {
  const users = [
    { id: 1, status: 'active', is_bureau: true },
    { id: 2, status: 'active', is_bureau: false },
    { id: 3, status: 'alumni', is_bureau: false },
    { id: 4, status: 'honorary', is_bureau: false },
    { id: 5, status: 'prospect', is_bureau: false },
  ];
  const all = () => true;
  assert.deepEqual(accueil.countVisibleMembers({ id: 1 }, users, all), { total: 4, active: 2, alumni: 1, honorary: 1, bureau: 1 });
  // Règle de visibilité appliquée à chaque membre (ici : seulement les actifs)
  const activesOnly = (viewer, target) => target.status === 'active';
  assert.deepEqual(accueil.countVisibleMembers({ id: 2 }, users, activesOnly), { total: 2, active: 2, alumni: 0, honorary: 0, bureau: 1 });
  // Le prospect n'est jamais compté, même si la règle le laisse voir (bureau)
  const seen = [];
  accueil.countVisibleMembers({ id: 1 }, users, (v, t) => seen.push(t.id) && true);
  assert.ok(!seen.includes(5));
});

test('échéance d’une tâche', () => {
  assert.equal(accueil.dueState(null, TODAY), null);
  assert.equal(accueil.dueState('2026-11-30', TODAY), 'overdue');
  assert.equal(accueil.dueState(TODAY, TODAY), 'today');
  assert.equal(accueil.dueState('2026-12-04', TODAY), 'soon');
  assert.equal(accueil.dueState('2026-12-05', TODAY), null);
});

test('mes tâches : compteurs et ordre d’urgence', () => {
  const rows = [
    { id: 1, title: 'Sans date', status: 'todo', priority: 'medium', due_date: null },
    { id: 2, title: 'En cours', status: 'doing', priority: 'medium', due_date: null },
    { id: 3, title: 'Bientôt', status: 'todo', priority: 'high', due_date: '2026-12-03' },
    { id: 4, title: 'En retard', status: 'doing', priority: 'low', due_date: '2026-11-20', pole_id: 7, pole_name: 'Technique', pole_color: '#1f8b4c' },
    { id: 5, title: 'Aujourd’hui', status: 'todo', priority: 'medium', due_date: TODAY },
    { id: 6, title: 'Plus tard', status: 'todo', priority: 'medium', due_date: '2026-12-20' },
    { id: 7, title: 'Faite', status: 'done', priority: 'medium', due_date: '2026-11-01' },
  ];
  const { counts, items } = accueil.summarizeMyTasks(rows, TODAY);
  assert.deepEqual(counts, { open: 6, overdue: 1, today: 1, soon: 1, doing: 2 });
  assert.deepEqual(items.map((t) => t.id), [4, 5, 3, 2, 6, 1]);
  assert.deepEqual(items[0].pole, { id: 7, name: 'Technique', color: '#1f8b4c' });
  assert.equal(items[0].dueState, 'overdue');
  assert.equal(items[5].pole, null);
  assert.equal(accueil.summarizeMyTasks(rows, TODAY, 2).items.length, 2);
  assert.deepEqual(accueil.summarizeMyTasks([], TODAY), { counts: { open: 0, overdue: 0, today: 0, soon: 0, doing: 0 }, items: [] });
});

test('sponsoring : mêmes indicateurs que la page Sponsoring', () => {
  const sponsors = [
    { id: 1, name: 'Acme', status: 'signed', amount: '1500.50', next_action_date: '2026-11-01' }, // signé : pas de relance
    { id: 2, name: 'Beta', status: 'signed', amount: null, next_action_date: null },
    { id: 3, name: 'Gamma', status: 'negotiation', amount: '800', next_action_date: '2026-11-28' }, // relance en retard
    { id: 4, name: 'Delta', status: 'contacted', amount: null, next_action_date: '2026-12-05' },
    { id: 5, name: 'Epsilon', status: 'declined', amount: '300', next_action_date: '2026-10-01' }, // refusé : ignoré
  ];
  const counterparts = [
    { sponsor_status: 'signed', due_date: '2026-11-25', done_at: null }, // en retard
    { sponsor_status: 'signed', due_date: TODAY, done_at: null }, // aujourd'hui
    { sponsor_status: 'signed', due_date: '2026-12-08', done_at: null }, // sous 7 jours
    { sponsor_status: 'signed', due_date: '2026-12-09', done_at: null }, // trop loin
    { sponsor_status: 'signed', due_date: '2026-11-20', done_at: '2026-11-19T10:00:00Z' }, // faite
    { sponsor_status: 'declined', due_date: '2026-11-20', done_at: null }, // partenaire refusé
    { sponsor_status: 'signed', due_date: null, done_at: null }, // sans date
  ];
  const s = accueil.summarizeSponsoring(sponsors, counterparts, TODAY);
  assert.deepEqual(s.signed, { count: 2, amount: 1500.5 });
  assert.deepEqual(s.negotiation, { count: 1, amount: 800 });
  assert.equal(s.total, 5);
  assert.equal(s.followUpsOverdue, 1);
  assert.equal(s.counterpartsOverdue, 1);
  assert.equal(s.counterpartsUrgent, 3);
  assert.deepEqual(s.nextFollowUps, [
    { id: 3, name: 'Gamma', status: 'negotiation', date: '2026-11-28', overdue: true },
    { id: 4, name: 'Delta', status: 'contacted', date: '2026-12-05', overdue: false },
  ]);
});

test('galerie : albums de premier niveau, « Non classé » compté mais pas listé', () => {
  const albums = [
    { id: 10, name: 'Non classé', parentId: null, isUnsorted: true, totalPhotoCount: 4, cover: null },
    { id: 1, name: 'FS Allemagne', parentId: null, isUnsorted: false, totalPhotoCount: 120, cover: { id: 5, thumbSm: '/gallery/photos/5/thumb?size=sm', thumbLg: 'x' } },
    { id: 2, name: 'Jour 1', parentId: 1, isUnsorted: false, totalPhotoCount: 60, cover: null },
    { id: 3, name: 'Soirée', parentId: null, isUnsorted: false, totalPhotoCount: 30, cover: null },
    { id: 4, name: 'Orphelin', parentId: 99, isUnsorted: false, totalPhotoCount: 2, cover: null }, // parent invisible
  ];
  const { stats, recent } = accueil.galleryOverview(albums, 2);
  assert.deepEqual(stats, { albums: 3, photos: 156 });
  assert.deepEqual(recent.map((a) => a.id), [1, 3]);
  assert.deepEqual(recent[0].cover, { thumbSm: '/gallery/photos/5/thumb?size=sm' }); // pas de lien grande taille inutile
  assert.deepEqual(accueil.galleryOverview([]), { stats: { albums: 0, photos: 0 }, recent: [] });
});

test('préférences : seuls les blocs connus sont gardés, sans doublon', () => {
  assert.deepEqual(accueil.normalizePrefs({ order: ['wiki', 'inconnu', 'wiki', 42, 'chiffres'], hidden: ['albums', 'pirate'] }), {
    order: ['wiki', 'chiffres'],
    hidden: ['albums'],
  });
  assert.deepEqual(accueil.normalizePrefs(null), { order: [], hidden: [] });
});

test('disposition : ordre du membre puis blocs restants, jamais un bloc non autorisé', () => {
  const member = { member: true, gallery: false, sponsoring: false, bureau: false };
  const ids = (layout) => layout.map((b) => `${b.id}${b.visible ? '' : '(masqué)'}`);
  // Par défaut : ordre de référence, blocs du bureau / sponsoring / galerie absents
  assert.deepEqual(ids(accueil.layoutFor(member, null)), ['chiffres', 'mes-taches', 'echeances', 'wiki', 'terminees']);
  // Ordre choisi, bloc masqué ; « sponsoring » demandé mais non autorisé : ignoré
  const layout = accueil.layoutFor(member, { order: ['wiki', 'sponsoring', 'mes-taches'], hidden: ['terminees', 'sponsoring'] });
  assert.deepEqual(ids(layout), ['wiki', 'mes-taches', 'chiffres', 'echeances', 'terminees(masqué)']);
  // Bureau avec tous les droits : les blocs absents de l'ordre enregistré arrivent ensuite, dans l'ordre par défaut
  const all = { member: true, gallery: true, sponsoring: true, bureau: true };
  assert.deepEqual(ids(accueil.layoutFor(all, { order: ['albums'] })), [
    'albums', 'chiffres', 'mes-taches', 'echeances', 'bureau', 'sponsoring', 'wiki', 'terminees',
  ]);
});
