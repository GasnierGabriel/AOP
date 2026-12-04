// Page d'accueil (tableau de bord) : logique pure, sans base de données, testée dans test/accueil.test.js.
// Chaque bloc n'est calculé et renvoyé que si le membre a le droit correspondant ailleurs dans Périclès.

const TIME_ZONE = 'Europe/Paris';
const TASK_SOON_DAYS = 3; // même seuil que le badge « Tâches » du menu
const COUNTERPART_SOON_DAYS = 7; // même seuil que la page Sponsoring
const UPCOMING_DAYS = 14; // prochaines échéances de l'asso
const MY_TASKS_LIMIT = 6;

// Date du jour à Paris (AAAA-MM-JJ), comme la voient les membres
function parisDate(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

// '2026-12-30' + 3 → '2027-01-02' (calcul en UTC : pas de décalage d'heure d'été)
function addDays(iso, days) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

const monthStart = (iso) => `${iso.slice(0, 8)}01`;

// « Marie-Claire Dupont » → « Marie-Claire »
function firstName(fullName) {
  return String(fullName || '').trim().split(/\s+/)[0] || '';
}

/**
 * Blocs auxquels le membre a droit. rights = { isBureau, status, canViewGallery, canAccessSponsoring }.
 * - prospect (hors bureau) : rien, seulement le message d'attente
 * - membre validé : tâches, wiki, chiffres de l'annuaire (mêmes droits que /api/tasks, /api/wiki, /api/annuaire)
 * - galerie : canViewGallery ; sponsoring : hasSponsoringAccess ; bureau : is_bureau
 */
function sectionsFor(rights = {}) {
  const isMember = Boolean(rights.isBureau) || (Boolean(rights.status) && rights.status !== 'prospect');
  return {
    pending: !isMember,
    member: isMember,
    gallery: isMember && Boolean(rights.canViewGallery),
    sponsoring: isMember && Boolean(rights.canAccessSponsoring),
    bureau: Boolean(rights.isBureau),
  };
}

/**
 * Blocs du tableau de bord, dans l'ordre par défaut. section : droit nécessaire (voir sectionsFor).
 * Un membre peut masquer ou réordonner les blocs ; il ne peut jamais en afficher un auquel il n'a pas droit.
 */
const DASHBOARD_BLOCKS = [
  { id: 'chiffres', label: 'L’asso en chiffres', section: 'member' },
  { id: 'mes-taches', label: 'Mes tâches', section: 'member' },
  { id: 'echeances', label: 'Prochaines échéances', section: 'member' },
  { id: 'bureau', label: 'Bureau : inscriptions', section: 'bureau' },
  { id: 'sponsoring', label: 'Sponsoring', section: 'sponsoring' },
  { id: 'wiki', label: 'Wiki : derniers changements', section: 'member' },
  { id: 'terminees', label: 'Récemment terminé', section: 'member' },
  { id: 'albums', label: 'Derniers albums', section: 'gallery' },
];
const BLOCK_IDS = new Set(DASHBOARD_BLOCKS.map((b) => b.id));

/** Préférences enregistrées nettoyées : identifiants connus uniquement, sans doublon. */
function normalizePrefs(raw) {
  const list = (value) => [...new Set((Array.isArray(value) ? value : []).filter((id) => typeof id === 'string' && BLOCK_IDS.has(id)))];
  return { order: list(raw?.order), hidden: list(raw?.hidden) };
}

/**
 * Disposition affichée : blocs autorisés seulement, dans l'ordre choisi par le membre puis les autres (nouveaux blocs
 * compris) dans l'ordre par défaut ; visible = false pour les blocs masqués.
 */
function layoutFor(sections, prefs) {
  const { order, hidden } = normalizePrefs(prefs);
  const allowed = DASHBOARD_BLOCKS.filter((b) => sections[b.section]);
  const rank = (b) => {
    const i = order.indexOf(b.id);
    return i === -1 ? order.length + DASHBOARD_BLOCKS.indexOf(b) : i;
  };
  return allowed
    .map((b) => ({ id: b.id, label: b.label, visible: !hidden.includes(b.id) }))
    .sort((a, b) => rank(DASHBOARD_BLOCKS.find((x) => x.id === a.id)) - rank(DASHBOARD_BLOCKS.find((x) => x.id === b.id)));
}

/**
 * Réponse finale : ne garde que les blocs autorisés (défense en profondeur, même si un chargeur a tourné par erreur).
 * data = { user, today, myTasks, upcoming, stats: { members, tasks, wiki, gallery }, activity: { wiki, tasksDone, albums }, sponsoring, bureau }
 */
function assembleDashboard(sections, data = {}) {
  const base = { today: data.today, user: data.user, sections: { ...sections } };
  if (!sections.member) return { ...base, pending: true };
  const stats = data.stats || {};
  const activity = data.activity || {};
  return {
    ...base,
    pending: false,
    myTasks: data.myTasks,
    upcoming: data.upcoming || null,
    stats: {
      members: stats.members,
      tasks: stats.tasks,
      wiki: stats.wiki,
      gallery: sections.gallery ? stats.gallery || null : null,
    },
    activity: {
      wiki: activity.wiki || [],
      tasksDone: activity.tasksDone || [],
      albums: sections.gallery ? activity.albums || [] : [],
    },
    sponsoring: sections.sponsoring ? data.sponsoring || null : null,
    bureau: sections.bureau ? data.bureau || null : null,
  };
}

/**
 * Chiffres de l'annuaire limités aux membres que le visiteur peut voir (canViewUser, comme GET /api/annuaire/members).
 * Les prospects ne sont jamais comptés ici (le bureau a son propre bloc « inscriptions en attente »).
 */
function countVisibleMembers(viewer, users, canViewUser) {
  const counts = { total: 0, active: 0, alumni: 0, honorary: 0, bureau: 0 };
  for (const user of users) {
    if (user.status === 'prospect' || !canViewUser(viewer, user)) continue;
    counts.total += 1;
    if (counts[user.status] !== undefined) counts[user.status] += 1;
    if (user.is_bureau) counts.bureau += 1;
  }
  return counts;
}

// État de l'échéance d'une tâche non faite (même règle que dueState côté interface)
function dueState(dueDate, today) {
  if (!dueDate) return null;
  if (dueDate < today) return 'overdue';
  if (dueDate === today) return 'today';
  return dueDate <= addDays(today, TASK_SOON_DAYS) ? 'soon' : null;
}

const STATE_RANK = { overdue: 0, today: 1, soon: 2 };

/**
 * Mes tâches non faites (lignes { id, title, status, priority, due_date, pole_* }) :
 * compteurs et courte liste, les plus urgentes d'abord (retard, aujourd'hui, bientôt, en cours, puis par échéance).
 */
function summarizeMyTasks(rows, today, limit = MY_TASKS_LIMIT) {
  const open = rows.filter((r) => r.status !== 'done');
  const items = open.map((r) => ({ row: r, due: dueState(r.due_date, today) }));
  const counts = { open: open.length, overdue: 0, today: 0, soon: 0, doing: 0 };
  for (const { row, due } of items) {
    if (due) counts[due] += 1;
    if (row.status === 'doing') counts.doing += 1;
  }
  const rank = ({ row, due }) => (due ? STATE_RANK[due] : row.status === 'doing' ? 3 : 4);
  items.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (a.row.due_date || '9999').localeCompare(b.row.due_date || '9999') ||
      a.row.id - b.row.id
  );
  return {
    counts,
    items: items.slice(0, limit).map(({ row, due }) => ({ ...formatTaskLine(row), dueState: due })),
  };
}

function formatTaskLine(row) {
  return {
    id: row.id,
    title: row.title,
    status: row.status,
    priority: row.priority,
    dueDate: row.due_date || null,
    pole: row.pole_id ? { id: row.pole_id, name: row.pole_name, color: row.pole_color } : null,
  };
}

/**
 * Sponsoring : mêmes calculs que les indicateurs de la page Sponsoring.
 * sponsors : { id, name, status, amount, next_action_date } ; counterparts : { sponsor_status, due_date, done_at }
 */
function summarizeSponsoring(sponsors, counterparts, today, { followUpsLimit = 4 } = {}) {
  const amount = (s) => (s.amount === null || s.amount === undefined ? 0 : Number(s.amount));
  const result = {
    signed: { count: 0, amount: 0 },
    negotiation: { count: 0, amount: 0 },
    total: sponsors.length,
    followUpsOverdue: 0,
    counterpartsOverdue: 0,
    counterpartsUrgent: 0,
    nextFollowUps: [],
  };
  const followUps = [];
  for (const s of sponsors) {
    if (s.status === 'signed' || s.status === 'negotiation') {
      result[s.status].count += 1;
      result[s.status].amount += amount(s);
    }
    if (s.next_action_date && !['signed', 'declined'].includes(s.status)) {
      if (s.next_action_date < today) result.followUpsOverdue += 1;
      followUps.push(s);
    }
  }
  const soon = addDays(today, COUNTERPART_SOON_DAYS);
  for (const c of counterparts) {
    if (c.done_at || !c.due_date || c.sponsor_status === 'declined') continue;
    if (c.due_date < today) result.counterpartsOverdue += 1;
    if (c.due_date <= soon) result.counterpartsUrgent += 1;
  }
  result.signed.amount = Math.round(result.signed.amount * 100) / 100;
  result.negotiation.amount = Math.round(result.negotiation.amount * 100) / 100;
  result.nextFollowUps = followUps
    .sort((a, b) => a.next_action_date.localeCompare(b.next_action_date) || a.id - b.id)
    .slice(0, followUpsLimit)
    .map((s) => ({
      id: s.id,
      name: s.name,
      status: s.status,
      date: s.next_action_date,
      overdue: s.next_action_date < today,
    }));
  return result;
}

// Albums de premier niveau (comme la page Galerie), hors « Non classé » pour la liste des derniers albums
function galleryOverview(albums, limit = 4) {
  const ids = new Set(albums.map((a) => a.id));
  const topLevel = albums.filter((a) => !a.parentId || !ids.has(a.parentId));
  return {
    stats: {
      albums: topLevel.filter((a) => !a.isUnsorted).length,
      photos: topLevel.reduce((n, a) => n + (a.totalPhotoCount || 0), 0),
    },
    recent: topLevel
      .filter((a) => !a.isUnsorted)
      .slice(0, limit) // listAlbums les renvoie déjà du plus récent au plus ancien
      .map((a) => ({
        id: a.id,
        name: a.name,
        totalPhotoCount: a.totalPhotoCount,
        firstTakenAt: a.firstTakenAt,
        lastTakenAt: a.lastTakenAt,
        cover: a.cover ? { thumbSm: a.cover.thumbSm } : null,
      })),
  };
}

module.exports = {
  DASHBOARD_BLOCKS,
  normalizePrefs,
  layoutFor,
  TIME_ZONE,
  TASK_SOON_DAYS,
  COUNTERPART_SOON_DAYS,
  UPCOMING_DAYS,
  parisDate,
  addDays,
  monthStart,
  firstName,
  sectionsFor,
  assembleDashboard,
  countVisibleMembers,
  dueState,
  summarizeMyTasks,
  formatTaskLine,
  summarizeSponsoring,
  galleryOverview,
};
