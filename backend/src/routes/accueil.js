// Page d'accueil (tableau de bord de l'asso) : une seule requête qui agrège ce que le membre a le droit de voir.
// Lecture seule. Droits identiques aux pages d'origine : tâches et wiki (membres validés), annuaire (canViewUser),
// galerie (canViewGallery), sponsoring (hasSponsoringAccess), inscriptions en attente (bureau).
const express = require('express');
const { query } = require('../db');
const { authenticateToken, canViewUser, canViewGallery } = require('../auth');
const { hasSponsoringAccess } = require('../sponsoring');
const galleryService = require('../gallery/galleryService');
const accueil = require('../accueil');

const router = express.Router();
router.use(authenticateToken);

const UPCOMING_LIMIT = 8;
const RECENT_LIMIT = 5;
const PENDING_LIMIT = 5;

const TASK_COLUMNS = `t.id, t.title, t.status, t.priority, t.due_date, t.completed_at, t.pole_id,
       p.name AS pole_name, p.color AS pole_color`;

// Responsables des tâches listées : nom du membre, ou nom saisi à la main
async function assigneeNames(taskIds) {
  const map = new Map(taskIds.map((id) => [id, []]));
  if (taskIds.length === 0) return map;
  const { rows } = await query(
    `SELECT a.task_id, a.user_id, COALESCE(u.full_name, a.name) AS name
       FROM task_assignees a LEFT JOIN users u ON u.id = a.user_id
      WHERE a.task_id = ANY($1::int[]) ORDER BY a.position, a.id`,
    [taskIds]
  );
  for (const r of rows) map.get(r.task_id)?.push(r.name);
  return map;
}

// Bloc « membre validé » : mes tâches, échéances, chiffres des tâches / du wiki / de l'annuaire, activité récente
async function loadMemberBlocks(user, today) {
  const [mine, taskStats, upcoming, done, wikiStats, wikiRecent, users] = await Promise.all([
    query(
      `SELECT ${TASK_COLUMNS}
         FROM tasks t JOIN task_assignees a ON a.task_id = t.id LEFT JOIN task_poles p ON p.id = t.pole_id
        WHERE a.user_id = $1 AND t.status <> 'done'`,
      [user.id]
    ),
    query(
      `SELECT COUNT(*) FILTER (WHERE status <> 'done')::int AS open,
              COUNT(*) FILTER (WHERE status = 'doing')::int AS doing,
              COUNT(*) FILTER (WHERE status <> 'done' AND due_date < $1::date)::int AS overdue,
              COUNT(*) FILTER (WHERE status = 'done'
                                 AND completed_at >= ($2::date::timestamp AT TIME ZONE '${accueil.TIME_ZONE}'))::int AS done_this_month
         FROM tasks`,
      [today, accueil.monthStart(today)]
    ),
    query(
      `SELECT ${TASK_COLUMNS}, (COUNT(*) OVER ())::int AS total
         FROM tasks t LEFT JOIN task_poles p ON p.id = t.pole_id
        WHERE t.status <> 'done' AND t.due_date BETWEEN $1::date AND $2::date
        ORDER BY t.due_date, CASE t.priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, t.id
        LIMIT ${UPCOMING_LIMIT}`,
      [today, accueil.addDays(today, accueil.UPCOMING_DAYS)]
    ),
    query(
      `SELECT ${TASK_COLUMNS}
         FROM tasks t LEFT JOIN task_poles p ON p.id = t.pole_id
        WHERE t.status = 'done' AND t.completed_at IS NOT NULL
        ORDER BY t.completed_at DESC, t.id DESC
        LIMIT ${RECENT_LIMIT}`
    ),
    query(
      `SELECT (SELECT COUNT(*)::int FROM wiki_pages) AS pages,
              (SELECT COUNT(*)::int FROM wiki_categories) AS categories,
              (SELECT COUNT(*)::int FROM wiki_pages WHERE updated_at >= NOW() - INTERVAL '30 days') AS updated_30d`
    ),
    query(
      `SELECT p.title, p.slug, p.updated_at, c.name AS category_name, c.slug AS category_slug, c.emoji AS category_emoji,
              u.full_name AS updated_by_name
         FROM wiki_pages p
         JOIN wiki_categories c ON c.id = p.category_id
         LEFT JOIN users u ON u.id = p.updated_by
        ORDER BY p.updated_at DESC, p.id DESC
        LIMIT ${RECENT_LIMIT}`
    ),
    query('SELECT id, status, is_bureau, level FROM users'),
  ]);

  const names = await assigneeNames([...upcoming.rows, ...done.rows].map((r) => r.id));
  const withAssignees = (row) => ({ ...accueil.formatTaskLine(row), assignees: names.get(row.id) || [] });
  const ts = taskStats.rows[0];

  return {
    myTasks: accueil.summarizeMyTasks(mine.rows, today),
    upcoming: {
      days: accueil.UPCOMING_DAYS,
      total: upcoming.rows[0]?.total || 0,
      items: upcoming.rows.map(withAssignees),
    },
    stats: {
      members: accueil.countVisibleMembers(user, users.rows, canViewUser),
      tasks: { open: ts.open, doing: ts.doing, overdue: ts.overdue, doneThisMonth: ts.done_this_month },
      wiki: { pages: wikiStats.rows[0].pages, categories: wikiStats.rows[0].categories, updated30d: wikiStats.rows[0].updated_30d },
    },
    activity: {
      wiki: wikiRecent.rows.map((r) => ({
        title: r.title,
        slug: r.slug,
        updatedAt: r.updated_at,
        updatedBy: r.updated_by_name || null,
        category: { name: r.category_name, slug: r.category_slug, emoji: r.category_emoji },
      })),
      tasksDone: done.rows.map((r) => ({ ...withAssignees(r), completedAt: r.completed_at })),
    },
  };
}

// Galerie : albums de premier niveau (miniatures signées pour ce membre, comme GET /api/gallery/albums)
async function loadGallery(user) {
  const albums = await galleryService.listAlbums({ id: user.id, canManage: false });
  return accueil.galleryOverview(albums);
}

// Sponsoring : mêmes indicateurs que la page Sponsoring
async function loadSponsoring(today) {
  const [sponsors, counterparts] = await Promise.all([
    query('SELECT id, name, status, amount, next_action_date FROM sponsors'),
    query(
      `SELECT c.due_date, c.done_at, s.status AS sponsor_status
         FROM sponsor_counterparts c JOIN sponsors s ON s.id = c.sponsor_id
        WHERE c.done_at IS NULL AND c.due_date IS NOT NULL`
    ),
  ]);
  return accueil.summarizeSponsoring(sponsors.rows, counterparts.rows, today);
}

// Bureau : inscriptions en attente de validation (les plus récentes)
async function loadBureau() {
  const { rows } = await query(
    `SELECT id, full_name, created_at, (COUNT(*) OVER ())::int AS total
       FROM users WHERE status = 'prospect'
      ORDER BY created_at DESC, id DESC
      LIMIT ${PENDING_LIMIT}`
  );
  return {
    pendingCount: rows[0]?.total || 0,
    pending: rows.map((r) => ({ id: r.id, fullName: r.full_name, createdAt: r.created_at })),
  };
}

// Un bloc en panne (galerie, sponsoring…) n'empêche pas d'afficher le reste de la page
async function settle(name, loader, errors) {
  try {
    return await loader();
  } catch (err) {
    console.error(`Accueil : bloc « ${name} » indisponible`, err);
    errors.push(name);
    return null;
  }
}

// GET /api/accueil
router.get('/', async (req, res) => {
  const user = req.user;
  const today = accueil.parisDate();
  const sections = accueil.sectionsFor({
    isBureau: user.is_bureau,
    status: user.status,
    canViewGallery: canViewGallery(user),
    canAccessSponsoring: await hasSponsoringAccess(user),
  });
  const base = { today, user: { firstName: accueil.firstName(user.full_name) } };
  if (!sections.member) return res.json(accueil.assembleDashboard(sections, base));
  const layout = accueil.layoutFor(sections, await loadPrefs(user.id));

  const errors = [];
  const [member, gallery, sponsoring, bureau] = await Promise.all([
    loadMemberBlocks(user, today), // bloc principal : une erreur ici renvoie une erreur 500
    sections.gallery ? settle('galerie', () => loadGallery(user), errors) : null,
    sections.sponsoring ? settle('sponsoring', () => loadSponsoring(today), errors) : null,
    sections.bureau ? settle('bureau', loadBureau, errors) : null,
  ]);

  res.json({
    ...accueil.assembleDashboard(sections, {
      ...base,
      ...member,
      stats: { ...member.stats, gallery: gallery?.stats || null },
      activity: { ...member.activity, albums: gallery?.recent || [] },
      sponsoring,
      bureau,
    }),
    layout,
    errors,
  });
});

async function loadPrefs(userId) {
  const { rows } = await query('SELECT dashboard_prefs FROM users WHERE id = $1', [userId]);
  return rows[0]?.dashboard_prefs || null;
}

// PUT /api/accueil/preferences { order, hidden } — disposition personnelle ; { reset: true } = disposition par défaut
router.put('/preferences', async (req, res) => {
  const user = req.user;
  const sections = accueil.sectionsFor({
    isBureau: user.is_bureau,
    status: user.status,
    canViewGallery: canViewGallery(user),
    canAccessSponsoring: await hasSponsoringAccess(user),
  });
  if (!sections.member) return res.status(403).json({ error: 'Compte en attente de validation' });
  const prefs = req.body?.reset ? null : accueil.normalizePrefs(req.body);
  await query('UPDATE users SET dashboard_prefs = $2 WHERE id = $1', [user.id, prefs ? JSON.stringify(prefs) : null]);
  res.json({ layout: accueil.layoutFor(sections, prefs) });
});

module.exports = router;
