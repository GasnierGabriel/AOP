// Outils MCP exposés aux assistants IA. Chaque outil appelle l'API de Périclès avec le jeton du membre :
// mêmes droits, mêmes validations que dans l'interface. Seule suppression possible : une tâche (tache_supprimer).
// Galerie en lecture seule, avec miniatures renvoyées comme images MCP pour que l'assistant les voie.
const { z } = require('zod');
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');

const PORT = Number(process.env.PORT) || 3000;
const API = `http://127.0.0.1:${PORT}/api`;
const PUBLIC_URL = (process.env.PUBLIC_URL || 'http://localhost:3000').replace(/\/+$/, '');

const TASK_STATUS = { todo: 'À faire', doing: 'En cours', done: 'Fait' };
const PRIORITY = { high: 'Haute', medium: 'Moyenne', low: 'Basse' };
const SPONSOR_STATUS = { to_contact: 'À contacter', contacted: 'Contacté', negotiation: 'En négociation', signed: 'Signé', declined: 'Refusé' };
const CONTRIBUTION = { money: 'Argent', material: 'Matériel', service: 'Service', mixed: 'Mixte' };

const norm = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

class ToolError extends Error {}

// Résultat d'un outil : texte JSON lisible par le modèle, suivi éventuellement d'images (légende puis image)
const IMAGES = Symbol('images');
const json = (data) => ({ type: 'text', text: JSON.stringify(data, null, 1) });
const ok = (data) =>
  data && data[IMAGES]
    ? { content: [json(data.data), ...data[IMAGES].flatMap(({ label, image }) => [{ type: 'text', text: label }, image])] }
    : { content: [json(data)] };
const withImages = (data, images) => ({ data, [IMAGES]: images.filter((i) => i.image) });
const fail = (message) => ({ content: [{ type: 'text', text: message }], isError: true });

function client(token) {
  return async function call(method, path, body) {
    const res = await fetch(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = res.status === 204 ? null : await res.json().catch(() => null);
    if (!res.ok) throw new ToolError(data?.error || `Erreur ${res.status}`);
    return data;
  };
}

// Encapsule un outil : erreurs de l'API renvoyées au modèle comme message lisible
const handler = (fn) => async (args) => {
  try {
    return ok(await fn(args));
  } catch (err) {
    if (err instanceof ToolError) return fail(err.message);
    console.error('Outil MCP en erreur :', err);
    return fail('Erreur interne de Périclès');
  }
};

function findByName(list, name, label) {
  const n = norm(name);
  const exact = list.filter((x) => norm(x.name) === n);
  if (exact.length === 1) return exact[0];
  const partial = list.filter((x) => norm(x.name).includes(n));
  if (partial.length === 1) return partial[0];
  const names = list.map((x) => x.name).join(', ');
  throw new ToolError(
    partial.length > 1
      ? `${label} « ${name} » ambigu : ${partial.map((x) => x.name).join(', ')}`
      : `${label} « ${name} » introuvable. Valeurs possibles : ${names || 'aucune'}`
  );
}

// Membre de Périclès reconnu par son nom (ou « moi ») ; sinon personne sans compte
function resolvePeople(names, members, me) {
  const notes = [];
  const people = names.map((raw) => {
    const name = String(raw).trim();
    if (['moi', 'me', 'myself'].includes(norm(name))) return { userId: me.id, fullName: me.fullName };
    const n = norm(name);
    const exact = members.filter((m) => norm(m.fullName) === n);
    // Nom partiel (« Tristan ») accepté s'il ne désigne qu'un membre
    const matches = exact.length ? exact : n.length >= 3 ? members.filter((m) => norm(m.fullName).split(' ').some((w) => w.startsWith(n)) || norm(m.fullName).startsWith(n)) : [];
    if (matches.length === 1) return { userId: matches[0].id, fullName: matches[0].fullName };
    if (matches.length > 1) throw new ToolError(`Responsable « ${name} » ambigu : ${matches.map((m) => m.fullName).join(', ')}`);
    notes.push(`« ${name} » n'a pas de compte Périclès : ajouté comme responsable sans compte`);
    return { name };
  });
  return { people, notes };
}

// Tâches pas encore faites dont t dépend (aucune si t est faite) ; byId : Map(id → tâche)
const blockersOf = (t, byId) =>
  t.status === 'done' ? [] : (t.dependsOn || []).map((id) => byId.get(id)).filter((d) => d && d.status !== 'done');

const taskBrief = (t) => ({ id: t.id, titre: t.title, statut: TASK_STATUS[t.status] });

// byId (facultatif) : pour indiquer si la tâche est bloquée
const taskView = (t, byId) => {
  const view = {
    id: t.id,
    titre: t.title,
    statut: TASK_STATUS[t.status],
    priorite: PRIORITY[t.priority],
    pole: t.pole?.name || null,
    echeance: t.dueDate,
    responsables: t.assignees.map((a) => a.fullName || `${a.name} (sans compte)`),
    commentaires: t.commentCount,
  };
  if ((t.dependsOn || []).length) view.depend_de = t.dependsOn;
  if (byId instanceof Map && blockersOf(t, byId).length) view.bloquee = true;
  return view;
};

// Tâche désignée par son id ou par son titre (exact, sinon partie unique du titre)
function findTask(tasks, ref) {
  const asId = typeof ref === 'number' ? ref : /^\s*\d+\s*$/.test(String(ref)) ? Number(ref) : null;
  if (asId !== null) {
    const t = tasks.find((x) => x.id === asId);
    if (t) return t;
    if (typeof ref === 'number') throw new ToolError(`Tâche ${ref} introuvable`);
  }
  const n = norm(ref);
  const exact = tasks.filter((t) => norm(t.title) === n);
  const matches = exact.length ? exact : tasks.filter((t) => norm(t.title).includes(n));
  if (matches.length === 1) return matches[0];
  if (matches.length === 0) throw new ToolError(`Aucune tâche ne correspond à « ${ref} »`);
  throw new ToolError(
    `« ${ref} » correspond à plusieurs tâches : ${matches
      .slice(0, 8)
      .map((t) => `${t.id} « ${t.title} »`)
      .join(', ')}${matches.length > 8 ? '…' : ''}. Précise l’id.`
  );
}

// Nouvelle liste « dépend de » d'une tâche : depend_de remplace la liste, ajouter_ / retirer_ la modifient
function dependsOnList(args, tasks, current = []) {
  const ids = (refs) => (refs || []).map((ref) => findTask(tasks, ref).id);
  let list = args.depend_de !== undefined ? ids(args.depend_de) : [...current];
  for (const id of ids(args.ajouter_depend_de)) if (!list.includes(id)) list.push(id);
  const removed = new Set(ids(args.retirer_depend_de));
  list = [...new Set(list)].filter((id) => !removed.has(id));
  return list;
}

const today = () => new Date().toISOString().slice(0, 10);

// Ancres des titres d'une page du wiki, calculées comme dans l'interface (frontend/src/components/Markdown.jsx)
const headingAnchor = (text) =>
  String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'section';

function wikiSections(content) {
  const seen = new Set(['root']);
  const sections = [];
  let fence = null;
  for (const line of String(content || '').split('\n')) {
    const f = line.match(/^\s*(```|~~~)/);
    if (f) fence = fence === null ? f[1] : fence === f[1] ? null : fence;
    const h = fence === null && line.match(/^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (!h) continue;
    const text = h[2].replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`~]/g, '').trim();
    const base = headingAnchor(text);
    let id = base;
    for (let n = 2; seen.has(id); n += 1) id = `${base}-${n}`;
    seen.add(id);
    sections.push({ niveau: h[1].length, titre: text, ancre: `#${id}` });
  }
  return sections;
}

// Images du wiki dans le Markdown : ![légende](/api/wiki/images/<uuid>?w=…&h=…), envoyées depuis l'éditeur de Périclès
const WIKI_IMAGE_MD_RE = /!\[([^\]]*)\]\(((?:https?:\/\/[^/\s)]+)?\/api\/wiki\/images\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})[^)\s]*)\)/gi;
const wikiImages = (content) =>
  [...String(content || '').matchAll(WIKI_IMAGE_MD_RE)].map((m) => ({ id: m[3].toLowerCase(), legende: m[1], markdown: m[0] }));

const sponsorView = (s) => ({
  id: s.id,
  nom: s.name,
  statut: SPONSOR_STATUS[s.status],
  rang: s.tier?.name || null,
  apport: s.amount,
  type_apport: CONTRIBUTION[s.contributionType],
  responsable: s.owner?.fullName || s.ownerExternal || null,
  contact_principal: s.contacts[0] ? [s.contacts[0].name, s.contacts[0].role].filter(Boolean).join(' · ') : null,
  prochaine_relance: s.nextActionDate,
  contreparties: `${s.counterparts.filter((c) => c.done).length}/${s.counterparts.length} faites`,
});

const sponsorDetails = (s) => ({
  ...sponsorView(s),
  detail_apport: s.contributionDetails,
  site_web: s.website,
  notes: s.notes,
  contacts: s.contacts.map((c) => ({ nom: c.name, fonction: c.role, email: c.email, telephone: c.phone })),
  contreparties: s.counterparts.map((c) => ({ id: c.id, intitule: c.label, precisions: c.details, echeance: c.dueDate, faite: c.done })),
  modifie_le: s.updatedAt,
});

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'format AAAA-MM-JJ');

function buildServer({ token, me }) {
  const call = client(token);
  const server = new McpServer(
    { name: 'pericles-arece', version: '1.0.0' },
    {
      instructions:
        "Périclès, l'outil interne de l'association ARECE (Formula Student, ECE Paris). Tu agis au nom du membre connecté, avec ses droits. " +
        (me.isBureau
          ? `${me.fullName} est membre du BUREAU : il voit et gère tout (commandes de tous, toutes les notes de frais, trésorerie). `
          : `${me.fullName} est un membre (pas du bureau) : il gère ses propres demandes ; la trésorerie et le traitement des notes de frais sont réservés au bureau. `) +
        'Tâches : Kanban de l’asso (À faire / En cours / Fait), avec pôle, priorité, échéance, responsables et commentaires. ' +
        'Une tâche peut dépendre d’autres tâches (à terminer avant elle) : elle est « bloquée » tant que l’une d’elles n’est pas faite, ' +
          'et Périclès refuse les boucles (A attend B qui attend A). La vue « Carte » de Périclès dessine ces chaînes. ' +
          'Wiki : documentation de l’asso, pages Markdown (diagrammes Mermaid acceptés dans des blocs ```mermaid) rangées par catégorie, avec historique des versions ; lis une page avant de la modifier et préfère des remplacements ciblés. ' +
        'Mise en forme du wiki : encadrés colorés en citation dont la première ligne est > [!INFO], > [!ASTUCE], > [!IMPORTANT], > [!ATTENTION] ou > [!DANGER] (titre facultatif après le type), ' +
        'pour mettre en avant une info, une astuce ou un risque ; une image seule dans son paragraphe s’affiche en figure avec sa légende. ' +
        'Les images du wiki (![légende](/api/wiki/images/…)) sont envoyées par les membres depuis l’éditeur de Périclès : tu ne peux pas en ajouter, ' +
        'mais garde leurs références intactes quand tu modifies une page (tu peux changer la légende ou les déplacer). ' +
        (me.canSponsoring ? 'Sponsoring : suivi des partenaires (statut, rang, contacts, contreparties promises). ' : '') +
        (me.canGallery
          ? 'Galerie : photos de l’asso en lecture seule, rangées par albums et sous-albums (galerie_chercher, galerie_album, galerie_photo) ; ' +
            'les outils renvoient des miniatures que tu peux regarder pour décrire ou choisir des photos, et des liens à donner au membre. '
          : '') +
        'Commandes : demandes d’achat de l’asso (commandes_lister, commande_details, commande_creer, commande_modifier), visibles par tous les membres ; ' +
          'statuts Demandée → En attente → Commandée → Livrée (ou Annulée), avec n° de commande et suivi du colis. Seuls le demandeur et le bureau modifient une commande. ' +
        'Notes de frais (remboursement de dépenses avancées pour l’asso) : statuts Soumise → En vérification → À compléter → Validée → Remboursée, ou Refusée. ' +
        (me.isBureau
          ? 'Le bureau voit toutes les notes (notes_de_frais_lister, note_de_frais_details) et les traite (note_de_frais_statut) : chaque changement de statut ' +
            'ou message est envoyé par mail au demandeur, « À compléter » et « Refusée » exigent un message ; les notes internes ne sont vues que par le bureau. ' +
            'Avant de passer une note en « Validée » ou « Remboursée », demande confirmation au membre. '
          : 'Le membre voit ses propres notes (notes_de_frais_lister, note_de_frais_details) et répond au bureau quand une note est « À compléter » (note_de_frais_completer). ') +
        `Une nouvelle note de frais se dépose dans Périclès (${PUBLIC_URL}/notes-de-frais), car il faut joindre les justificatifs ; une personne extérieure utilise ${PUBLIC_URL}/note-de-frais. ` +
        'L’IBAN n’est jamais transmis à l’assistant (seulement masqué). ' +
        (me.isBureau
          ? 'Trésorerie (bureau seulement) : comptes bancaires de l’asso, opérations (entrées et sorties) classées par catégorie, pôle et partenaire, ' +
            'pointées quand elles apparaissent sur le relevé bancaire (tresorerie_etat, tresorerie_operations, tresorerie_ajouter, tresorerie_modifier, tresorerie_virement). ' +
            'La trésorerie et les notes de frais sont sauvegardées chaque jour dans le Drive du bureau (Bureau › Trésorerie › S27) ; tresorerie_sauvegarder lance une sauvegarde immédiate. ' +
            'Avant d’enregistrer une opération, vérifie avec le membre le montant, le sens (entrée ou sortie), la date et le compte. ' +
            'Ce sont des données financières confidentielles : ne les communique qu’au membre du bureau connecté. '
          : '') +
        'Suppression : seules les tâches peuvent être supprimées depuis l’assistant (tache_supprimer), par leur auteur ou le bureau. ' +
        'C’est définitif : demande toujours une confirmation explicite au membre, en citant le titre exact, avant d’appeler tache_supprimer ; ' +
        'pour une tâche simplement terminée, préfère la passer en « Fait ». ' +
        `Tout le reste (commentaires, pages du wiki, partenaires, commandes${me.isBureau ? ', opérations de trésorerie, notes de frais' : ''}) se supprime dans Périclès (${PUBLIC_URL}). ` +
        'Appelle pericles_reference pour connaître les pôles, les membres et les valeurs possibles avant de créer ou modifier. ' +
        'Réponds en français.',
    }
  );
  const RO = { readOnlyHint: true, openWorldHint: false };
  const RW = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

  const loadTasks = () => call('GET', '/tasks');

  server.registerTool(
    'pericles_reference',
    {
      title: 'Référentiel de Périclès',
      description: 'Membre connecté, pôles, membres pouvant être responsables, et valeurs possibles (statuts, priorités, rangs de sponsoring).',
      inputSchema: {},
      annotations: RO,
    },
    handler(async () => {
      const data = await loadTasks();
      const result = {
        moi: {
          nom: me.fullName,
          bureau: me.isBureau,
          acces_sponsoring: me.canSponsoring,
          acces_galerie: me.canGallery,
          peut: [
            'tâches : lister, créer, modifier, commenter, supprimer les siennes' + (me.isBureau ? ' (et celles des autres)' : ''),
            'wiki : lire, créer, modifier des pages',
            'commandes : voir toutes, demander, modifier ' + (me.isBureau ? 'toutes' : 'les siennes'),
            me.isBureau ? 'notes de frais : voir et traiter toutes les notes' : 'notes de frais : voir les siennes, répondre quand elles sont « À compléter »',
            ...(me.canSponsoring ? ['sponsoring : suivre les partenaires'] : []),
            ...(me.canGallery ? ['galerie : consulter les photos'] : []),
            ...(me.isBureau ? ['trésorerie : comptes, opérations, virements, sauvegarde dans le Drive'] : []),
          ],
        },
        date_du_jour: today(),
        taches: {
          statuts: TASK_STATUS,
          priorites: PRIORITY,
          poles: data.poles.map((p) => p.name),
          membres: data.members.map((m) => m.fullName),
        },
      };
      result.commandes = { statuts: ORDER_STATUS };
      result.notes_de_frais = { statuts: EXPENSE_STATUS };
      if (me.canSponsoring) {
        const [tiers, team] = await Promise.all([call('GET', '/sponsoring/tiers'), call('GET', '/sponsoring/team')]);
        result.sponsoring = {
          statuts: SPONSOR_STATUS,
          types_apport: CONTRIBUTION,
          rangs: tiers.tiers.map((t) => t.name),
          equipe: team.team.map((m) => m.fullName),
        };
      }
      return result;
    })
  );

  /* ---------- Tâches ---------- */

  server.registerTool(
    'taches_lister',
    {
      title: 'Lister les tâches',
      description:
        'Liste les tâches du Kanban, avec filtres facultatifs. Les tâches faites sont exclues sauf si statut = done. ' +
        'Chaque tâche indique depend_de (ids des tâches à terminer avant) et bloquee quand l’une d’elles n’est pas faite.',
      inputSchema: {
        statut: z.enum(['todo', 'doing', 'done']).optional().describe('todo = À faire, doing = En cours, done = Fait'),
        pole: z.string().optional().describe('Nom du pôle'),
        responsable: z.string().optional().describe('« moi » ou nom d’un responsable'),
        en_retard: z.boolean().optional().describe('Seulement les tâches non faites dont l’échéance est passée ou aujourd’hui'),
        recherche: z.string().optional().describe('Texte cherché dans le titre et le contexte'),
        bloquee: z
          .boolean()
          .optional()
          .describe('true : seulement les tâches bloquées par une tâche pas encore faite ; false : seulement celles qui peuvent avancer'),
        limite: z.number().int().min(1).max(200).optional().describe('Nombre maximum de tâches (50 par défaut)'),
      },
      annotations: RO,
    },
    handler(async ({ statut, pole, responsable, en_retard, recherche, bloquee, limite = 50 }) => {
      const { tasks, poles, members } = await loadTasks();
      const byId = new Map(tasks.map((t) => [t.id, t]));
      let list = tasks.filter((t) => (statut ? t.status === statut : t.status !== 'done'));
      if (pole) {
        const p = findByName(poles, pole, 'Pôle');
        list = list.filter((t) => t.pole?.id === p.id);
      }
      if (responsable) {
        const { people } = resolvePeople([responsable], members, me);
        const who = people[0];
        list = list.filter((t) => t.assignees.some((a) => (who.userId ? a.userId === who.userId : norm(a.name) === norm(who.name))));
      }
      if (en_retard) list = list.filter((t) => t.status !== 'done' && t.dueDate && t.dueDate <= today());
      if (recherche) {
        const q = norm(recherche);
        list = list.filter((t) => norm(`${t.title} ${t.context}`).includes(q));
      }
      if (bloquee !== undefined) list = list.filter((t) => blockersOf(t, byId).length > 0 === bloquee);
      list.sort((a, b) => (a.status === b.status ? a.position - b.position : a.status.localeCompare(b.status)));
      return { total: list.length, taches: list.slice(0, limite).map((t) => taskView(t, byId)) };
    })
  );

  server.registerTool(
    'tache_details',
    {
      title: 'Détails d’une tâche',
      description: 'Contexte complet, dépendances (ce qu’elle attend, ce qu’elle débloque) et commentaires d’une tâche.',
      inputSchema: { id: z.number().int().positive() },
      annotations: RO,
    },
    handler(async ({ id }) => {
      const { tasks } = await loadTasks();
      const t = tasks.find((x) => x.id === id);
      if (!t) throw new ToolError(`Tâche ${id} introuvable`);
      const { comments } = await call('GET', `/tasks/${id}/comments`);
      const byId = new Map(tasks.map((x) => [x.id, x]));
      const { depend_de: _ids, ...view } = taskView(t, byId);
      return {
        ...view,
        depend_de: (t.dependsOn || []).map((d) => byId.get(d)).filter(Boolean).map(taskBrief),
        bloquee_par: blockersOf(t, byId).map(taskBrief),
        debloque: tasks.filter((x) => (x.dependsOn || []).includes(id)).map(taskBrief),
        contexte: t.context,
        cree_par: t.createdBy?.fullName || null,
        importee_de_notion: t.imported,
        faite_le: t.completedAt,
        commentaires: comments.map((c) => ({ auteur: c.author?.fullName || c.authorName, date: c.createdAt, texte: c.body })),
      };
    })
  );

  const taskRef = z.union([z.number().int().positive(), z.string().min(1).max(300)]);
  const taskFields = {
    contexte: z.string().max(5000).optional().describe('Détails, liens, prochaines étapes'),
    statut: z.enum(['todo', 'doing', 'done']).optional().describe('todo = À faire, doing = En cours, done = Fait'),
    priorite: z.enum(['high', 'medium', 'low']).optional().describe('high = Haute, medium = Moyenne, low = Basse'),
    responsables: z.array(z.string()).max(10).optional().describe('Noms des responsables (« moi » accepté) ; remplace la liste'),
    depend_de: z
      .array(taskRef)
      .max(20)
      .optional()
      .describe('Tâches à terminer avant celle-ci (id ou titre) ; remplace la liste, [] pour la vider'),
  };

  // Champs communs à la création et à la modification → corps de l'API
  async function taskBody(args, data, current = null) {
    const body = {};
    const notes = [];
    if (args.titre !== undefined) body.title = args.titre;
    if (args.contexte !== undefined) body.context = args.contexte;
    if (args.statut !== undefined) body.status = args.statut;
    if (args.priorite !== undefined) body.priority = args.priorite;
    if (args.echeance !== undefined) body.dueDate = args.echeance;
    if (args.pole !== undefined) body.poleId = args.pole === null ? null : findByName(data.poles, args.pole, 'Pôle').id;
    if (args.responsables !== undefined) {
      const resolved = resolvePeople(args.responsables, data.members, me);
      body.assignees = resolved.people.map((p) => (p.userId ? { userId: p.userId } : { name: p.name }));
      notes.push(...resolved.notes);
    }
    if (args.depend_de !== undefined || args.ajouter_depend_de?.length || args.retirer_depend_de?.length) {
      body.dependsOn = dependsOnList(args, data.tasks, current?.dependsOn || []);
    }
    return { body, notes };
  }

  server.registerTool(
    'tache_creer',
    {
      title: 'Créer une tâche',
      description: 'Crée une tâche dans le Kanban (en haut de sa colonne).',
      inputSchema: {
        titre: z.string().min(1).max(300),
        ...taskFields,
        pole: z.string().optional().describe('Nom du pôle'),
        echeance: dateSchema.optional().describe('Date AAAA-MM-JJ'),
      },
      annotations: RW,
    },
    handler(async (args) => {
      const data = await loadTasks();
      const { body, notes } = await taskBody(args, data);
      const { task } = await call('POST', '/tasks', body);
      return { creee: taskView(task, new Map(data.tasks.map((t) => [t.id, t]))), remarques: notes };
    })
  );

  server.registerTool(
    'tache_modifier',
    {
      title: 'Modifier une tâche',
      description:
        'Modifie une tâche : seuls les champs fournis changent. Déplacer une tâche = changer son statut. ' +
        'Dépendances : depend_de remplace la liste ; ajouter_depend_de et retirer_depend_de la modifient.',
      inputSchema: {
        id: z.number().int().positive(),
        titre: z.string().min(1).max(300).optional(),
        ...taskFields,
        pole: z.string().nullable().optional().describe('Nom du pôle, ou null pour le retirer'),
        echeance: dateSchema.nullable().optional().describe('Date AAAA-MM-JJ, ou null pour la retirer'),
        ajouter_depend_de: z.array(taskRef).max(20).optional().describe('Tâches (id ou titre) à ajouter à « dépend de »'),
        retirer_depend_de: z.array(taskRef).max(20).optional().describe('Tâches (id ou titre) à retirer de « dépend de »'),
      },
      annotations: { ...RW, idempotentHint: true },
    },
    handler(async ({ id, ...args }) => {
      const data = await loadTasks();
      const current = data.tasks.find((t) => t.id === id);
      if (!current) throw new ToolError(`Tâche ${id} introuvable`);
      const { body, notes } = await taskBody(args, data, current);
      if (Object.keys(body).length === 0) throw new ToolError('Aucun champ à modifier');
      const { task } = await call('PATCH', `/tasks/${id}`, body);
      return { modifiee: taskView(task, new Map(data.tasks.map((t) => [t.id, t]))), remarques: notes };
    })
  );

  server.registerTool(
    'tache_commenter',
    {
      title: 'Commenter une tâche',
      description: 'Ajoute un commentaire à une tâche, au nom du membre connecté.',
      inputSchema: { id: z.number().int().positive(), texte: z.string().min(1).max(5000) },
      annotations: RW,
    },
    handler(async ({ id, texte }) => {
      const { comment } = await call('POST', `/tasks/${id}/comments`, { body: texte });
      return { commentaire_ajoute: { id: comment.id, date: comment.createdAt } };
    })
  );

  server.registerTool(
    'tache_supprimer',
    {
      title: 'Supprimer une tâche',
      description:
        'Supprime DÉFINITIVEMENT une tâche du Kanban, avec ses commentaires (aucune corbeille). ' +
        'Réservé à l’auteur de la tâche et au bureau. Demande d’abord la confirmation explicite du membre. ' +
        'Le titre exact de la tâche est exigé en plus de son id, pour ne jamais supprimer la mauvaise.',
      inputSchema: {
        id: z.number().int().positive(),
        titre: z.string().min(1).max(300).describe('Titre exact de la tâche à supprimer (vérification)'),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    handler(async ({ id, titre }) => {
      const { tasks } = await loadTasks();
      const t = tasks.find((x) => x.id === id);
      if (!t) throw new ToolError(`Tâche ${id} introuvable (déjà supprimée ?)`);
      if (norm(titre) !== norm(t.title)) {
        throw new ToolError(`Rien n'a été supprimé : la tâche ${id} s'appelle « ${t.title} », pas « ${titre} ». Vérifie avec le membre.`);
      }
      if (!t.canDelete) throw new ToolError(`Seuls l'auteur de la tâche (${t.createdBy?.fullName || 'inconnu'}) et le bureau peuvent la supprimer`);
      await call('DELETE', `/tasks/${id}`);
      return { supprimee: { id, titre: t.title, statut: TASK_STATUS[t.status] } };
    })
  );

  /* ---------- Wiki (tous les membres validés) ---------- */

  const pageView = (p) => ({
    page: p.slug,
    titre: p.title,
    categorie: p.category.name,
    modifiee_le: p.updatedAt,
    modifiee_par: p.updatedBy?.fullName || null,
    ...(p.excerpt !== undefined ? { apercu: p.excerpt } : {}),
  });

  // Page désignée par son identifiant (slug) ou, à défaut, par son titre exact ou partiel s'il est unique
  async function resolvePage(ref) {
    const slug = String(ref).trim();
    const direct = await fetch(`${API}/wiki/pages/${encodeURIComponent(slug)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (direct.ok) return (await direct.json()).page;
    if (direct.status !== 404) {
      const data = await direct.json().catch(() => null);
      throw new ToolError(data?.error || `Erreur ${direct.status}`);
    }
    const { pages } = await call('GET', `/wiki/pages?q=${encodeURIComponent(slug)}&tri=titre`);
    const n = norm(slug);
    const exact = pages.filter((p) => norm(p.title) === n);
    const matches = exact.length ? exact : pages.filter((p) => norm(p.title).includes(n));
    if (matches.length !== 1) {
      throw new ToolError(
        matches.length > 1
          ? `Page « ${slug} » ambiguë : ${matches.slice(0, 15).map((p) => `${p.title} (${p.slug})`).join(', ')}`
          : `Page « ${slug} » introuvable : utilise wiki_chercher pour trouver son identifiant`
      );
    }
    return (await call('GET', `/wiki/pages/${encodeURIComponent(matches[0].slug)}`)).page;
  }

  async function categoryId(name) {
    const { categories } = await call('GET', '/wiki/categories');
    return findByName(categories, name, 'Catégorie').id;
  }

  server.registerTool(
    'wiki_chercher',
    {
      title: 'Chercher dans le wiki',
      description: 'Liste les pages du wiki (titre, catégorie, aperçu), avec recherche plein texte et filtre par catégorie. Sans argument : les catégories et les pages récemment modifiées.',
      inputSchema: {
        recherche: z.string().optional().describe('Texte cherché dans le titre et le contenu'),
        categorie: z.string().optional().describe('Nom de la catégorie'),
        tri: z.enum(['recent', 'titre']).optional().describe('recent (par défaut) ou titre'),
        limite: z.number().int().min(1).max(100).optional().describe('Nombre maximum de pages (30 par défaut)'),
      },
      annotations: RO,
    },
    handler(async ({ recherche, categorie, tri = 'recent', limite = 30 }) => {
      const { categories } = await call('GET', '/wiki/categories');
      const params = new URLSearchParams({ tri });
      if (recherche) params.set('q', recherche);
      if (categorie) params.set('categorie', findByName(categories, categorie, 'Catégorie').slug);
      const { pages } = await call('GET', `/wiki/pages?${params}`);
      return {
        categories: categories.map((c) => ({ nom: c.name, pages: c.pageCount, description: c.description || undefined })),
        total: pages.length,
        pages: pages.slice(0, limite).map(pageView),
      };
    })
  );

  server.registerTool(
    'wiki_lire',
    {
      title: 'Lire une page du wiki',
      description:
        'Contenu Markdown complet d’une page, ses sections (titres et ancres), ses images et sa « version », à repasser à wiki_modifier_page. ' +
        'Lien vers une section : [texte](#ancre) dans la même page, ou [texte](/wiki/p/<page>#ancre) depuis une autre page.',
      inputSchema: { page: z.string().min(1).describe('Identifiant de la page (ex : reglement-fsuk) ou son titre') },
      annotations: RO,
    },
    handler(async ({ page }) => {
      const p = await resolvePage(page);
      return {
        ...pageView(p),
        creee_par: p.createdBy?.fullName || null,
        creee_le: p.createdAt,
        nombre_de_versions: p.revisionCount,
        version: p.updatedAt,
        lien: `${PUBLIC_URL}/wiki/p/${p.slug}`,
        sections: wikiSections(p.content),
        images: wikiImages(p.content).map(({ legende, markdown }) => ({ legende, markdown })),
        contenu: p.content,
      };
    })
  );

  server.registerTool(
    'wiki_creer_page',
    {
      title: 'Créer une page du wiki',
      description: 'Crée une page du wiki en Markdown dans une catégorie existante (les catégories se gèrent dans Périclès).',
      inputSchema: {
        titre: z.string().min(1).max(200),
        categorie: z.string().min(1).describe('Nom de la catégorie (voir wiki_chercher)'),
        contenu: z
          .string()
          .max(100000)
          .describe('Contenu en Markdown ; diagrammes possibles dans des blocs ```mermaid, encadrés « > [!INFO] », « > [!ASTUCE] », « > [!ATTENTION] »…'),
      },
      annotations: RW,
    },
    handler(async ({ titre, categorie, contenu }) => {
      const { page } = await call('POST', '/wiki/pages', { title: titre, categoryId: await categoryId(categorie), content: contenu });
      return { creee: { ...pageView(page), lien: `${PUBLIC_URL}/wiki/p/${page.slug}` } };
    })
  );

  server.registerTool(
    'wiki_modifier_page',
    {
      title: 'Modifier une page du wiki',
      description:
        'Modifie une page : titre, catégorie, et contenu de trois façons au choix : « remplacements » ciblés (recommandé), ' +
        '« ajouter_a_la_fin », ou « contenu » complet. Chaque modification crée une version restaurable dans Périclès. ' +
        'Passe « version » (renvoyée par wiki_lire) pour ne pas écraser une modification faite entre-temps par quelqu’un d’autre. ' +
        'Les images de la page doivent rester dans le contenu : une modification qui en ferait disparaître est refusée, sauf avec retirer_images ' +
        '(seulement si le membre a demandé de les enlever).',
      inputSchema: {
        page: z.string().min(1).describe('Identifiant de la page ou son titre'),
        version: z.string().optional().describe('Valeur « version » lue avec wiki_lire'),
        titre: z.string().min(1).max(200).optional(),
        categorie: z.string().optional().describe('Nom de la nouvelle catégorie'),
        remplacements: z
          .array(z.object({ ancien: z.string().min(1), nouveau: z.string() }))
          .max(50)
          .optional()
          .describe('Passages à remplacer : chaque « ancien » doit apparaître exactement une fois dans la page'),
        ajouter_a_la_fin: z.string().max(100000).optional().describe('Markdown ajouté à la fin de la page'),
        contenu: z.string().max(100000).optional().describe('Nouveau contenu complet (remplace tout) : recopie les images ![…](/api/wiki/images/…) à garder'),
        retirer_images: z.boolean().optional().describe('true uniquement si le membre a demandé de retirer des images de la page'),
      },
      annotations: { ...RW, idempotentHint: false },
    },
    handler(async ({ page, version, titre, categorie, remplacements, ajouter_a_la_fin, contenu, retirer_images }) => {
      if (contenu !== undefined && (remplacements || ajouter_a_la_fin !== undefined)) {
        throw new ToolError('« contenu » remplace toute la page : ne le combine pas avec « remplacements » ou « ajouter_a_la_fin »');
      }
      const p = await resolvePage(page);
      let content = contenu !== undefined ? contenu : p.content;
      for (const { ancien, nouveau } of remplacements || []) {
        const count = content.split(ancien).length - 1;
        if (count !== 1) {
          throw new ToolError(
            count === 0
              ? `Passage introuvable dans la page : « ${ancien.slice(0, 80)} ». Relis la page avec wiki_lire.`
              : `Passage présent ${count} fois : « ${ancien.slice(0, 80)} ». Donne un extrait plus long pour qu’il soit unique.`
          );
        }
        content = content.replace(ancien, () => nouveau);
      }
      if (ajouter_a_la_fin !== undefined) content = `${content.replace(/\s+$/, '')}\n\n${ajouter_a_la_fin}`;
      // Images envoyées par les membres : impossibles à remettre depuis l'assistant, donc jamais retirées par mégarde
      const kept = new Set(wikiImages(content).map((i) => i.id));
      const lost = wikiImages(p.content).filter((i) => !kept.has(i.id));
      if (lost.length && !retirer_images) {
        throw new ToolError(
          `Rien n'a été modifié : ${lost.length} image(s) de la page disparaîtrai(en)t. Garde ces références telles quelles dans le contenu ` +
            `(tu peux changer la légende entre crochets ou les déplacer) : ${lost.map((i) => i.markdown).join(' ; ')}. ` +
            'Si le membre a demandé de les retirer, recommence avec retirer_images: true.'
        );
      }
      const body = {
        title: titre ?? p.title,
        categoryId: categorie ? await categoryId(categorie) : p.category.id,
        content,
        baseUpdatedAt: version || p.updatedAt,
      };
      const { page: updated, unchanged } = await call('PUT', `/wiki/pages/${encodeURIComponent(p.slug)}`, body);
      return {
        modifiee: { ...pageView(updated), version: updated.updatedAt, lien: `${PUBLIC_URL}/wiki/p/${updated.slug}` },
        ...(lost.length ? { images_retirees: lost.map((i) => i.markdown) } : {}),
        ...(unchanged ? { remarque: 'Aucun changement : la page était déjà identique' } : {}),
      };
    })
  );

  server.registerTool(
    'wiki_historique',
    {
      title: 'Historique d’une page du wiki',
      description: 'Versions d’une page (date, auteur, taille). Avec version_id : contenu de cette ancienne version.',
      inputSchema: {
        page: z.string().min(1).describe('Identifiant de la page ou son titre'),
        version_id: z.number().int().positive().optional().describe('Identifiant d’une version à lire'),
      },
      annotations: RO,
    },
    handler(async ({ page, version_id }) => {
      const p = await resolvePage(page);
      const base = `/wiki/pages/${encodeURIComponent(p.slug)}/revisions`;
      if (version_id) {
        const { revision: r } = await call('GET', `${base}/${version_id}`);
        return { page: p.slug, version_id: r.id, date: r.createdAt, auteur: r.editedBy?.fullName || null, titre: r.title, contenu: r.content };
      }
      const { revisions } = await call('GET', base);
      return {
        page: p.slug,
        titre: p.title,
        versions: revisions.map((r) => ({ version_id: r.id, date: r.createdAt, auteur: r.editedBy?.fullName || null, titre: r.title, caracteres: r.length })),
      };
    })
  );

  registerOrderTools(server, call, RO, RW);
  registerExpenseTools(server, call, RO, RW, me);
  if (me.canGallery) registerGalleryTools(server, call, RO);
  if (me.isBureau) registerTreasuryTools(server, call, RO, RW);
  if (!me.canSponsoring) return server;

  /* ---------- Sponsoring (bureau et tag « Sponsoring ») ---------- */

  const loadSponsors = () => call('GET', '/sponsoring/sponsors');
  async function getSponsor(id) {
    const { sponsors } = await loadSponsors();
    const s = sponsors.find((x) => x.id === id);
    if (!s) throw new ToolError(`Partenaire ${id} introuvable`);
    return s;
  }

  server.registerTool(
    'partenaires_lister',
    {
      title: 'Lister les partenaires',
      description: 'Liste les partenaires du sponsoring, avec filtres facultatifs.',
      inputSchema: {
        statut: z.enum(['to_contact', 'contacted', 'negotiation', 'signed', 'declined']).optional()
          .describe('to_contact = À contacter, contacted = Contacté, negotiation = En négociation, signed = Signé, declined = Refusé'),
        rang: z.string().optional().describe('Nom du rang (Bronze, Argent, Or, Platine…)'),
        recherche: z.string().optional().describe('Texte cherché dans le nom, les contacts, les notes et les contreparties'),
        relance_due: z.boolean().optional().describe('Seulement les partenaires dont la relance est passée ou aujourd’hui'),
      },
      annotations: RO,
    },
    handler(async ({ statut, rang, recherche, relance_due }) => {
      let { sponsors } = await loadSponsors();
      if (statut) sponsors = sponsors.filter((s) => s.status === statut);
      if (rang) sponsors = sponsors.filter((s) => s.tier && norm(s.tier.name) === norm(rang));
      if (relance_due) sponsors = sponsors.filter((s) => s.nextActionDate && s.nextActionDate <= today() && !['signed', 'declined'].includes(s.status));
      if (recherche) {
        const q = norm(recherche);
        sponsors = sponsors.filter((s) =>
          norm([s.name, s.notes, s.contributionDetails, ...s.contacts.flatMap((c) => [c.name, c.role, c.email]), ...s.counterparts.map((c) => c.label)].join(' ')).includes(q)
        );
      }
      return { total: sponsors.length, partenaires: sponsors.map(sponsorView) };
    })
  );

  server.registerTool(
    'partenaire_details',
    {
      title: 'Détails d’un partenaire',
      description: 'Fiche complète d’un partenaire : contacts, contreparties, notes.',
      inputSchema: { id: z.number().int().positive() },
      annotations: RO,
    },
    handler(async ({ id }) => sponsorDetails(await getSponsor(id)))
  );

  const sponsorFields = {
    statut: z.enum(['to_contact', 'contacted', 'negotiation', 'signed', 'declined']).optional()
      .describe('to_contact, contacted, negotiation, signed (rang obligatoire), declined'),
    rang: z.string().nullable().optional().describe('Nom du rang ; obligatoire une fois signé'),
    type_apport: z.enum(['money', 'material', 'service', 'mixed']).optional().describe('money = Argent, material = Matériel, service, mixed = Mixte'),
    montant: z.number().min(0).nullable().optional().describe('Montant ou valeur estimée en euros'),
    detail_apport: z.string().max(1000).optional(),
    site_web: z.string().max(500).optional().describe('URL commençant par https://'),
    relance: dateSchema.nullable().optional().describe('Prochaine relance AAAA-MM-JJ, ou null'),
    responsable: z.string().nullable().optional().describe('Membre de l’équipe Sponsoring (« moi » accepté) ou nom libre ; null pour aucun'),
    notes: z.string().max(5000).optional(),
  };

  async function sponsorBody(args) {
    const body = {};
    const notes = [];
    if (args.nom !== undefined) body.name = args.nom;
    if (args.statut !== undefined) body.status = args.statut;
    if (args.type_apport !== undefined) body.contributionType = args.type_apport;
    if (args.montant !== undefined) body.amount = args.montant;
    if (args.detail_apport !== undefined) body.contributionDetails = args.detail_apport;
    if (args.site_web !== undefined) body.website = args.site_web;
    if (args.relance !== undefined) body.nextActionDate = args.relance;
    if (args.notes !== undefined) body.notes = args.notes;
    if (args.rang !== undefined) {
      if (args.rang === null) body.tierId = null;
      else {
        const { tiers } = await call('GET', '/sponsoring/tiers');
        body.tierId = findByName(tiers, args.rang, 'Rang').id;
      }
    }
    if (args.responsable !== undefined) {
      if (args.responsable === null) Object.assign(body, { ownerId: null, ownerName: null });
      else {
        const { team } = await call('GET', '/sponsoring/team');
        const { people, notes: n } = resolvePeople([args.responsable], team, me);
        const p = people[0];
        Object.assign(body, p.userId ? { ownerId: p.userId, ownerName: null } : { ownerId: null, ownerName: p.name });
        notes.push(...n.map((x) => x.replace('responsable sans compte', 'responsable hors équipe')));
      }
    }
    return { body, notes };
  }

  server.registerTool(
    'partenaire_creer',
    {
      title: 'Créer un partenaire',
      description: 'Ajoute un partenaire au suivi du sponsoring.',
      inputSchema: {
        nom: z.string().min(1).max(200),
        ...sponsorFields,
        contacts: z
          .array(z.object({ nom: z.string().optional(), fonction: z.string().optional(), email: z.string().optional(), telephone: z.string().optional() }))
          .max(20)
          .optional()
          .describe('Le premier est le contact principal'),
      },
      annotations: RW,
    },
    handler(async ({ contacts, ...args }) => {
      const { body, notes } = await sponsorBody(args);
      if (contacts) body.contacts = contacts.map((c) => ({ name: c.nom, role: c.fonction, email: c.email, phone: c.telephone }));
      const { sponsor } = await call('POST', '/sponsoring/sponsors', body);
      return { cree: sponsorDetails(sponsor), remarques: notes };
    })
  );

  server.registerTool(
    'partenaire_modifier',
    {
      title: 'Modifier un partenaire',
      description: 'Modifie la fiche d’un partenaire : seuls les champs fournis changent (contacts et contreparties : outils dédiés).',
      inputSchema: { id: z.number().int().positive(), nom: z.string().min(1).max(200).optional(), ...sponsorFields },
      annotations: { ...RW, idempotentHint: true },
    },
    handler(async ({ id, ...args }) => {
      const { body, notes } = await sponsorBody(args);
      if (Object.keys(body).length === 0) throw new ToolError('Aucun champ à modifier');
      const { sponsor } = await call('PATCH', `/sponsoring/sponsors/${id}`, body);
      return { modifie: sponsorDetails(sponsor), remarques: notes };
    })
  );

  // Contacts et contreparties : l'API attend la liste complète, on repart donc de la fiche actuelle
  const currentContacts = (s) => s.contacts.map((c) => ({ id: c.id, name: c.name, role: c.role, email: c.email, phone: c.phone }));
  const currentCounterparts = (s) =>
    s.counterparts.map((c) => ({ id: c.id, label: c.label, details: c.details, dueDate: c.dueDate, done: c.done }));

  server.registerTool(
    'partenaire_ajouter_contact',
    {
      title: 'Ajouter un contact',
      description: 'Ajoute une personne de contact à un partenaire (à la fin de la liste, sauf si principal = true).',
      inputSchema: {
        id: z.number().int().positive().describe('Identifiant du partenaire'),
        nom: z.string().max(200).optional(),
        fonction: z.string().max(200).optional().describe('ex : Directrice marketing Europe'),
        email: z.string().max(255).optional(),
        telephone: z.string().max(50).optional(),
        principal: z.boolean().optional().describe('En faire le contact principal'),
      },
      annotations: RW,
    },
    handler(async ({ id, nom, fonction, email, telephone, principal }) => {
      const s = await getSponsor(id);
      const contact = { name: nom, role: fonction, email, phone: telephone };
      const contacts = principal ? [contact, ...currentContacts(s)] : [...currentContacts(s), contact];
      const { sponsor } = await call('PATCH', `/sponsoring/sponsors/${id}`, { contacts });
      return { contacts: sponsorDetails(sponsor).contacts };
    })
  );

  server.registerTool(
    'partenaire_ajouter_contrepartie',
    {
      title: 'Ajouter une contrepartie',
      description: 'Ajoute une contrepartie promise au partenaire (logo, post, invitation…), datée ou non.',
      inputSchema: {
        id: z.number().int().positive().describe('Identifiant du partenaire'),
        intitule: z.string().min(1).max(300),
        precisions: z.string().max(1000).optional().describe('Exigences de la marque, détails'),
        echeance: dateSchema.optional().describe('Date AAAA-MM-JJ'),
      },
      annotations: RW,
    },
    handler(async ({ id, intitule, precisions, echeance }) => {
      const s = await getSponsor(id);
      const counterparts = [...currentCounterparts(s), { label: intitule, details: precisions, dueDate: echeance || null, done: false }];
      const { sponsor } = await call('PATCH', `/sponsoring/sponsors/${id}`, { counterparts });
      return { contreparties: sponsorDetails(sponsor).contreparties };
    })
  );

  server.registerTool(
    'contrepartie_marquer',
    {
      title: 'Marquer une contrepartie',
      description: 'Coche (ou décoche) une contrepartie comme faite.',
      inputSchema: {
        partenaire_id: z.number().int().positive(),
        contrepartie_id: z.number().int().positive(),
        faite: z.boolean(),
      },
      annotations: { ...RW, idempotentHint: true },
    },
    handler(async ({ partenaire_id, contrepartie_id, faite }) => {
      const s = await getSponsor(partenaire_id);
      if (!s.counterparts.some((c) => c.id === contrepartie_id)) throw new ToolError(`Contrepartie ${contrepartie_id} introuvable chez ${s.name}`);
      const counterparts = currentCounterparts(s).map((c) => (c.id === contrepartie_id ? { ...c, done: faite } : c));
      const { sponsor } = await call('PATCH', `/sponsoring/sponsors/${partenaire_id}`, { counterparts });
      return { contreparties: sponsorDetails(sponsor).contreparties };
    })
  );

  return server;
}

/* ---------- Galerie photos (lecture seule, membres ayant accès à la galerie) ---------- */

const PREVIEW_MAX = 20;
const PHOTO_SIDE = 1200; // grande miniature réduite : assez pour décrire une photo, sans alourdir la conversation
const albumLink = (albumId, photoId) => `${PUBLIC_URL}/galerie/${albumId}${photoId ? `?photo=${photoId}` : ''}`;
const day = (value) => (value ? String(value).slice(0, 10) : null);

// Miniature (lien signé pour le membre, servi par l'API) → image MCP ; null si indisponible
async function fetchThumb(path, maxSide) {
  if (!path) return null;
  try {
    const res = await fetch(`${API}${path}`, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) return null;
    let data = Buffer.from(await res.arrayBuffer());
    if (maxSide) {
      data = await require('sharp')(data)
        .resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 80 })
        .toBuffer();
    }
    return { type: 'image', data: data.toString('base64'), mimeType: 'image/webp' };
  } catch {
    return null;
  }
}

// Chemin lisible d'un album (« 2025 › Silverstone › Jour 1 ») à partir de la liste à plat
function albumPaths(albums) {
  const byId = new Map(albums.map((a) => [a.id, a]));
  const paths = new Map();
  for (const a of albums) {
    const names = [];
    for (let cur = a, depth = 0; cur && depth < 30; cur = byId.get(cur.parentId), depth += 1) {
      if (!cur.isUnsorted || cur === a) names.unshift(cur.name);
    }
    paths.set(a.id, names.join(' › '));
  }
  return paths;
}

function registerGalleryTools(server, call, RO) {
  const albumView = (a, path, childCount) => ({
    id: a.id,
    nom: a.name,
    chemin: path,
    photos: a.totalPhotoCount,
    ...(a.photoCount !== a.totalPhotoCount ? { photos_directes: a.photoCount } : {}),
    ...(childCount ? { sous_albums: childCount } : {}),
    du: day(a.firstTakenAt),
    au: day(a.lastTakenAt),
    lien: albumLink(a.id),
  });
  const photoView = (p) => ({
    id: p.id,
    fichier: p.filename,
    prise_le: p.takenAt,
    ...(p.width && p.height ? { dimensions: `${p.width}x${p.height}` } : {}),
    ...(p.thumbStatus !== 'ok' ? { miniature: 'pas encore prête' } : {}),
    lien: albumLink(p.albumId, p.id),
  });

  async function loadAlbums() {
    const { albums } = await call('GET', '/gallery/albums');
    const children = new Map();
    for (const a of albums) children.set(a.parentId, (children.get(a.parentId) || 0) + 1);
    return { albums, paths: albumPaths(albums), children };
  }

  // Album désigné par son id, son nom ou son chemin (exact, sinon partiel s'il est unique)
  async function resolveAlbum(ref) {
    const raw = String(ref).trim();
    const { albums, paths } = await loadAlbums();
    if (/^\d+$/.test(raw)) {
      const found = albums.find((a) => a.id === Number(raw));
      if (found) return found.id;
    }
    const n = norm(raw);
    const exact = albums.filter((a) => norm(a.name) === n || norm(paths.get(a.id)) === n);
    const matches = exact.length ? exact : albums.filter((a) => norm(paths.get(a.id)).includes(n));
    if (matches.length === 1) return matches[0].id;
    throw new ToolError(
      matches.length > 1
        ? `Album « ${raw} » ambigu : ${matches.slice(0, 15).map((a) => `${paths.get(a.id)} (id ${a.id})`).join(', ')}`
        : `Album « ${raw} » introuvable : utilise galerie_chercher`
    );
  }

  server.registerTool(
    'galerie_chercher',
    {
      title: 'Chercher dans la galerie photos',
      description:
        'Albums de la galerie photos de l’asso (nom, chemin, nombre de photos, dates, lien). Recherche par mots du nom ou du chemin ' +
        '(ex : « silverstone 2025 ») et/ou par année. Sans critère : les albums principaux, les plus récents d’abord. ' +
        'Avec miniatures : la photo de couverture des premiers albums trouvés.',
      inputSchema: {
        recherche: z.string().optional().describe('Mots cherchés dans le nom ou le chemin des albums'),
        annee: z.number().int().min(1990).max(2100).optional().describe('Albums dont les photos datent de cette année'),
        miniatures: z.boolean().optional().describe('Voir la couverture des premiers albums (8 au plus)'),
        limite: z.number().int().min(1).max(100).optional().describe('Nombre maximum d’albums (30 par défaut)'),
      },
      annotations: RO,
    },
    handler(async ({ recherche, annee, miniatures = false, limite = 30 }) => {
      const { albums, paths, children } = await loadAlbums();
      if (albums.length === 0) return { total: 0, albums: [], remarque: 'La galerie ne contient encore aucune photo' };
      const ids = new Set(albums.map((a) => a.id));
      let found = albums;
      if (recherche) {
        const words = norm(recherche).split(' ').filter(Boolean);
        found = found.filter((a) => words.every((w) => norm(paths.get(a.id)).includes(w)));
      }
      if (annee) {
        found = found.filter((a) => {
          const from = Number(day(a.firstTakenAt)?.slice(0, 4));
          const to = Number(day(a.lastTakenAt)?.slice(0, 4));
          return from && to && from <= annee && annee <= to;
        });
      }
      if (!recherche && !annee) found = found.filter((a) => !a.parentId || !ids.has(a.parentId));
      const shown = found.slice(0, limite);
      const data = {
        total: found.length,
        albums: shown.map((a) => albumView(a, paths.get(a.id), children.get(a.id))),
        galerie: `${PUBLIC_URL}/galerie`,
      };
      if (!miniatures) return data;
      const covers = shown.slice(0, 8).filter((a) => a.cover);
      const images = await Promise.all(
        covers.map(async (a) => ({ label: `Couverture de l’album ${a.id} « ${paths.get(a.id)} »`, image: await fetchThumb(a.cover.thumbSm) }))
      );
      return withImages(data, images);
    })
  );

  server.registerTool(
    'galerie_album',
    {
      title: 'Ouvrir un album de la galerie',
      description:
        'Détail d’un album : chemin, sous-albums, photos (les plus récentes d’abord, avec lien direct vers chacune) et des miniatures à regarder ' +
        '(photos de l’album, ou couvertures des sous-albums s’il n’a pas de photo directe). « curseur » renvoyé = page suivante de photos.',
      inputSchema: {
        album: z.string().min(1).describe('Id, nom ou chemin de l’album (voir galerie_chercher)'),
        apercu: z.number().int().min(0).max(PREVIEW_MAX).optional().describe(`Nombre de miniatures à voir parmi les photos listées (8 par défaut, ${PREVIEW_MAX} au plus, 0 = aucune)`),
        limite: z.number().int().min(1).max(120).optional().describe('Nombre de photos listées (30 par défaut)'),
        curseur: z.string().optional().describe('Valeur « curseur » d’un appel précédent, pour la suite des photos'),
      },
      annotations: RO,
    },
    handler(async ({ album, apercu = 8, limite = 30, curseur }) => {
      const id = await resolveAlbum(album);
      const params = new URLSearchParams({ limit: String(limite) });
      if (curseur) params.set('cursor', curseur);
      const [detail, list] = await Promise.all([call('GET', `/gallery/albums/${id}`), call('GET', `/gallery/albums/${id}/photos?${params}`)]);
      const { album: a, breadcrumb, subAlbums } = detail;
      const path = [...breadcrumb.map((b) => b.name), a.name].join(' › ');
      const data = {
        album: albumView(a, path, subAlbums.length),
        sous_albums: subAlbums.map((s) => ({ id: s.id, nom: s.name, photos: s.totalPhotoCount, du: day(s.firstTakenAt), au: day(s.lastTakenAt), lien: albumLink(s.id) })),
        photos: list.photos.map(photoView),
        photos_directes: list.total,
        ...(list.nextCursor ? { curseur: list.nextCursor, suite: 'Rappelle galerie_album avec ce curseur pour les photos suivantes' } : {}),
      };
      if (apercu === 0) return data;
      const targets = list.photos.length
        ? list.photos.slice(0, apercu).map((p) => ({ label: `Photo ${p.id} (${p.filename}, ${day(p.takenAt) || 'date inconnue'})`, path: p.thumbSm }))
        : subAlbums.filter((s) => s.cover).slice(0, apercu).map((s) => ({ label: `Couverture du sous-album ${s.id} « ${s.name} »`, path: s.cover.thumbSm }));
      return withImages(data, await Promise.all(targets.map(async (t) => ({ label: t.label, image: await fetchThumb(t.path) }))));
    })
  );

  server.registerTool(
    'galerie_photo',
    {
      title: 'Voir une photo de la galerie',
      description: 'Une photo en grand (1200 px) pour la regarder en détail, avec son album, sa date, sa place dans l’album et son lien direct.',
      inputSchema: { photo_id: z.number().int().positive().describe('Id de la photo (voir galerie_album)') },
      annotations: RO,
    },
    handler(async ({ photo_id }) => {
      const { photo, position, total } = await call('GET', `/gallery/photos/${photo_id}`);
      const { album, breadcrumb } = await call('GET', `/gallery/albums/${photo.albumId}`);
      const data = {
        ...photoView(photo),
        album: { id: album.id, chemin: [...breadcrumb.map((b) => b.name), album.name].join(' › ') },
        position: `${position} / ${total}`,
      };
      if (photo.thumbStatus !== 'ok') return data;
      return withImages(data, [{ label: `Photo ${photo.id} (${photo.filename})`, image: await fetchThumb(photo.thumbLg, PHOTO_SIDE) }]);
    })
  );
}


/* ---------- Commandes (tous les membres validés) ---------- */

const ORDER_STATUS = { requested: 'Demandée', pending: 'En attente', ordered: 'Commandée', delivered: 'Livrée', cancelled: 'Annulée' };
const ORDER_OPEN = ['requested', 'pending', 'ordered'];

function orderView(o, carriers) {
  const view = {
    id: o.id,
    article: o.title,
    fournisseur: o.supplier || null,
    quantite: o.quantity,
    montant_estime: o.estimatedAmount,
    montant_paye: o.finalAmount,
    pole: o.pole?.name || null,
    pour_le: o.neededBy,
    statut: ORDER_STATUS[o.status],
    demandeur: o.requestedBy?.fullName || null,
    demandee_le: String(o.createdAt).slice(0, 10),
    peut_modifier: o.canEdit,
  };
  if (o.orderReference) view.numero_commande = o.orderReference;
  if (o.trackingNumber) {
    view.suivi = { transporteur: carriers.find((c) => c.key === o.carrier)?.label || null, numero: o.trackingNumber, lien: o.trackingUrl };
  }
  if (o.expectedDelivery) view.livraison_prevue = o.expectedDelivery;
  if (o.deliveredAt) view.livree_le = String(o.deliveredAt).slice(0, 10);
  return view;
}

function registerOrderTools(server, call, RO, RW) {
  const load = () => call('GET', '/commandes');
  const statusKey = z.enum(['requested', 'pending', 'ordered', 'delivered', 'cancelled']);
  const statusHelp = 'requested = Demandée, pending = En attente, ordered = Commandée, delivered = Livrée, cancelled = Annulée';
  const requestFields = {
    fournisseur: z.string().max(150).nullable().optional(),
    lien: z.string().max(2000).nullable().optional().describe('Page produit ou panier (https://…)'),
    quantite: z.number().int().min(1).max(100000).optional(),
    montant_estime: z.number().min(0).max(100000000).nullable().optional().describe('Montant TTC estimé en euros'),
    pole: z.string().nullable().optional().describe('Pôle concerné (voir pericles_reference)'),
    pour_le: dateSchema.nullable().optional().describe('Date à laquelle il faut l’avoir, AAAA-MM-JJ'),
    details: z.string().max(5000).nullable().optional().describe('Pourquoi, références exactes, alternatives'),
  };
  async function requestBody(args, poles) {
    const body = {};
    if (args.article !== undefined) body.title = args.article;
    if (args.fournisseur !== undefined) body.supplier = args.fournisseur;
    if (args.lien !== undefined) body.url = args.lien;
    if (args.quantite !== undefined) body.quantity = args.quantite;
    if (args.montant_estime !== undefined) body.estimatedAmount = args.montant_estime;
    if (args.pole !== undefined) body.poleId = args.pole === null ? null : findByName(poles, args.pole, 'Pôle').id;
    if (args.pour_le !== undefined) body.neededBy = args.pour_le;
    if (args.details !== undefined) body.details = args.details;
    return body;
  }

  server.registerTool(
    'commandes_lister',
    {
      title: 'Lister les commandes',
      description: 'Liste les demandes de commande (les plus récentes d’abord). Par défaut : celles en cours (demandées, en attente ou commandées).',
      inputSchema: {
        statut: z.enum(['en_cours', 'toutes', 'requested', 'pending', 'ordered', 'delivered', 'cancelled']).optional().describe(`en_cours (défaut), toutes, ou ${statusHelp}`),
        mes_demandes: z.boolean().optional().describe('Seulement les demandes du membre connecté'),
        pole: z.string().optional(),
        recherche: z.string().optional().describe('Texte cherché dans l’article, le fournisseur, les détails et le n° de commande'),
        limite: z.number().int().min(1).max(200).optional().describe('50 par défaut'),
      },
      annotations: RO,
    },
    handler(async ({ statut = 'en_cours', mes_demandes, pole, recherche, limite = 50 }) => {
      const [{ orders, poles, carriers }, me] = await Promise.all([load(), mes_demandes ? call('GET', '/auth/me') : null]);
      let list = orders;
      if (statut === 'en_cours') list = list.filter((o) => ORDER_OPEN.includes(o.status));
      else if (statut !== 'toutes') list = list.filter((o) => o.status === statut);
      if (mes_demandes) list = list.filter((o) => o.requestedBy?.id === me.user.id);
      if (pole) list = list.filter((o) => o.pole?.id === findByName(poles, pole, 'Pôle').id);
      if (recherche) {
        const q = norm(recherche);
        list = list.filter((o) => norm(`${o.title} ${o.supplier} ${o.details} ${o.orderReference}`).includes(q));
      }
      return { total: list.length, commandes: list.slice(0, limite).map((o) => orderView(o, carriers)) };
    })
  );

  server.registerTool(
    'commande_details',
    {
      title: 'Détails d’une commande',
      description: 'Détails, lien produit et historique (changements de statut, messages) d’une commande.',
      inputSchema: { id: z.number().int().positive() },
      annotations: RO,
    },
    handler(async ({ id }) => {
      const { orders, carriers } = await load();
      const o = orders.find((x) => x.id === id);
      if (!o) throw new ToolError(`Commande ${id} introuvable`);
      return {
        ...orderView(o, carriers),
        lien: o.url || null,
        details: o.details || null,
        historique: o.events.map((e) => ({
          date: e.date,
          auteur: e.author,
          evenement: { created: 'demande', status: `statut : ${ORDER_STATUS[e.status]}`, tracking: 'suivi du colis renseigné', expense: 'dépense enregistrée en trésorerie', edited: 'demande modifiée', comment: 'message' }[e.kind] || e.kind,
          ...(e.note ? { message: e.note } : {}),
        })),
      };
    })
  );

  server.registerTool(
    'commande_creer',
    {
      title: 'Demander une commande',
      description: 'Envoie une demande de commande au nom du membre connecté (statut « Demandée ») ; le bureau est prévenu par mail.',
      inputSchema: { article: z.string().min(1).max(200).describe('Ex : « 20 roulements 6205-2RS »'), ...requestFields },
      annotations: RW,
    },
    handler(async (args) => {
      const { poles, carriers } = await load();
      const { order } = await call('POST', '/commandes', await requestBody(args, poles));
      return { creee: orderView(order, carriers) };
    })
  );

  server.registerTool(
    'commande_modifier',
    {
      title: 'Mettre à jour une commande',
      description:
        'Change le statut d’une commande, son n° de commande, le transporteur et le n° de suivi du colis, la livraison prévue, le montant payé, ' +
        'ou corrige la demande. Réservé au demandeur et au bureau. « message » est joint au changement et envoyé au demandeur par mail.',
      inputSchema: {
        id: z.number().int().positive(),
        statut: statusKey.optional().describe(statusHelp),
        numero_commande: z.string().max(100).nullable().optional(),
        transporteur: z.enum(['laposte', 'chronopost', 'dhl', 'ups', 'fedex', 'dpd', 'gls', 'mondialrelay', 'other']).nullable().optional(),
        numero_suivi: z.string().max(300).nullable().optional().describe('Numéro (ou lien) de suivi du colis'),
        livraison_prevue: dateSchema.nullable().optional(),
        montant_paye: z.number().min(0).max(100000000).nullable().optional(),
        message: z.string().max(1000).optional(),
        article: z.string().min(1).max(200).optional(),
        ...requestFields,
      },
      annotations: { ...RW, idempotentHint: true },
    },
    handler(async ({ id, ...args }) => {
      const { orders, poles, carriers } = await load();
      const current = orders.find((o) => o.id === id);
      if (!current) throw new ToolError(`Commande ${id} introuvable`);
      if (!current.canEdit) throw new ToolError(`Seuls le demandeur (${current.requestedBy?.fullName || 'inconnu'}) et le bureau peuvent modifier cette commande`);
      const body = await requestBody(args, poles);
      if (args.statut !== undefined) body.status = args.statut;
      if (args.numero_commande !== undefined) body.orderReference = args.numero_commande;
      if (args.transporteur !== undefined) body.carrier = args.transporteur;
      if (args.numero_suivi !== undefined) body.trackingNumber = args.numero_suivi;
      if (args.livraison_prevue !== undefined) body.expectedDelivery = args.livraison_prevue;
      if (args.montant_paye !== undefined) body.finalAmount = args.montant_paye;
      if (args.message !== undefined) body.note = args.message;
      if (Object.keys(body).length === 0) throw new ToolError('Aucun champ à modifier');
      const { order } = await call('PATCH', `/commandes/${id}`, body);
      return { modifiee: orderView(order, carriers) };
    })
  );
}

/* ---------- Notes de frais (membres : les leurs ; bureau : toutes) ---------- */

const EXPENSE_STATUS = {
  submitted: 'Soumise',
  reviewing: 'En vérification',
  needs_info: 'À compléter',
  approved: 'Validée',
  paid: 'Remboursée',
  rejected: 'Refusée',
};
const EXPENSE_OPEN = ['submitted', 'reviewing', 'needs_info', 'approved'];

// Vue d'une note pour l'assistant : jamais l'IBAN complet (l'API ne le donne qu'au bureau, et jamais à un assistant)
function expenseView(r, { bureau = false } = {}) {
  const view = {
    id: r.id,
    reference: r.reference,
    objet: r.title,
    montant: r.amount,
    date_depense: r.expenseDate,
    statut: EXPENSE_STATUS[r.status],
    deposee_le: String(r.createdAt).slice(0, 10),
    pole: r.pole?.name || null,
    justificatifs: r.files.length,
  };
  if (r.statusMessage) view.dernier_message_du_bureau = r.statusMessage;
  if (bureau) {
    view.demandeur = r.submitter.name;
    view.mail = r.submitter.email;
    if (r.submitter.isExternal) view.externe = true;
    view.iban = r.iban ? `${r.iban} (masqué)` : null;
    view.rembourse_en_tresorerie = Boolean(r.treasuryOperationId);
  }
  return view;
}

function registerExpenseTools(server, call, RO, RW, me) {
  const loadMine = async () => (await call('GET', '/notes-de-frais/mes-notes')).reports;
  const loadAll = async () => (await call('GET', '/notes-de-frais')).reports;
  // Note désignée par son id ou sa référence (NDF-2026-0004), parmi celles que le membre peut voir
  async function findReport(ref) {
    const list = me.isBureau ? await loadAll() : await loadMine();
    const key = String(ref).trim().toUpperCase();
    const r = list.find((x) => x.id === Number(ref) || x.reference.toUpperCase() === key);
    if (!r) throw new ToolError(`Note de frais « ${ref} » introuvable${me.isBureau ? '' : ' parmi les tiennes'}`);
    return r;
  }
  const ref = z.union([z.number().int().positive(), z.string().min(1).max(30)]).describe('Id ou référence (ex : NDF-2026-0004)');

  server.registerTool(
    'notes_de_frais_lister',
    {
      title: me.isBureau ? 'Lister les notes de frais' : 'Lister mes notes de frais',
      description: me.isBureau
        ? 'Notes de frais de tous les demandeurs (membres et externes), les plus récentes d’abord. Par défaut : celles en cours.'
        : 'Notes de frais du membre connecté, les plus récentes d’abord. Par défaut : celles en cours.',
      inputSchema: {
        statut: z.enum(['en_cours', 'toutes', ...Object.keys(EXPENSE_STATUS)]).optional()
          .describe('en_cours (défaut), toutes, ou submitted, reviewing, needs_info, approved, paid, rejected'),
        ...(me.isBureau ? { mes_notes: z.boolean().optional().describe('Seulement les notes du membre connecté') } : {}),
        recherche: z.string().optional().describe('Texte cherché dans la référence, l’objet' + (me.isBureau ? ', le demandeur' : '')),
        limite: z.number().int().min(1).max(200).optional(),
      },
      annotations: RO,
    },
    handler(async ({ statut = 'en_cours', mes_notes, recherche, limite = 50 }) => {
      const bureauView = me.isBureau && !mes_notes;
      let list = bureauView ? await loadAll() : await loadMine();
      if (statut === 'en_cours') list = list.filter((r) => EXPENSE_OPEN.includes(r.status));
      else if (statut !== 'toutes') list = list.filter((r) => r.status === statut);
      if (recherche) {
        const q = norm(recherche);
        list = list.filter((r) => norm(`${r.reference} ${r.title} ${bureauView ? `${r.submitter.name} ${r.submitter.email}` : ''}`).includes(q));
      }
      const total = Math.round(list.reduce((s, r) => s + r.amount * 100, 0)) / 100;
      return { total: list.length, montant_total: total, notes: list.slice(0, limite).map((r) => expenseView(r, { bureau: bureauView })) };
    })
  );

  server.registerTool(
    'note_de_frais_details',
    {
      title: 'Détails d’une note de frais',
      description: 'Détails, justificatifs (noms) et historique d’une note de frais' + (me.isBureau ? ' (notes internes du bureau comprises).' : ' du membre connecté.'),
      inputSchema: { note: ref },
      annotations: RO,
    },
    handler(async ({ note }) => {
      const found = await findReport(note);
      const { report: r } = await call('GET', `/notes-de-frais/${found.id}`);
      return {
        ...expenseView(r, { bureau: me.isBureau }),
        details: r.description || null,
        titulaire_du_compte: r.ibanHolder || null,
        fichiers: r.files.map((f) => f.name + (f.archivedAt ? ' (archivé dans le Drive du bureau)' : '')),
        historique: r.events.map((e) => ({
          date: e.date,
          par: e.author,
          evenement: e.kind === 'status' ? `statut : ${EXPENSE_STATUS[e.status]}` : e.kind,
          ...(e.note ? { message: e.note } : {}),
          ...(e.internal ? { interne_au_bureau: true } : {}),
        })),
        lien: `${PUBLIC_URL}/notes-de-frais?note=${r.id}`,
      };
    })
  );

  server.registerTool(
    'note_de_frais_completer',
    {
      title: 'Répondre au bureau (note à compléter)',
      description:
        'Pour le demandeur d’une note « À compléter » : envoie sa réponse au bureau (message). La note repart en « Soumise ». ' +
        `Un justificatif manquant s’ajoute dans Périclès (${PUBLIC_URL}/notes-de-frais).`,
      inputSchema: { note: ref, message: z.string().min(1).max(1000) },
      annotations: RW,
    },
    handler(async ({ note, message }) => {
      const mine = await loadMine();
      const key = String(note).trim().toUpperCase();
      const r = mine.find((x) => x.id === Number(note) || x.reference.toUpperCase() === key);
      if (!r) throw new ToolError(`Note de frais « ${note} » introuvable parmi tes notes : seul le demandeur peut la compléter`);
      if (r.status !== 'needs_info') throw new ToolError(`La note ${r.reference} est « ${EXPENSE_STATUS[r.status]} » : elle n’attend pas de complément`);
      const { report } = await call('POST', `/notes-de-frais/${r.id}/completer`, { message });
      return { completee: expenseView(report) };
    })
  );

  if (!me.isBureau) return;

  server.registerTool(
    'note_de_frais_statut',
    {
      title: 'Traiter une note de frais (bureau)',
      description:
        'Change le statut d’une note de frais et/ou écrit au demandeur (mail envoyé), ou ajoute une note interne au bureau. ' +
        '« À compléter » et « Refusée » exigent un message. Le remboursement en trésorerie s’enregistre ensuite avec tresorerie_ajouter.',
      inputSchema: {
        note: ref,
        statut: z.enum(Object.keys(EXPENSE_STATUS)).optional().describe('submitted, reviewing, needs_info, approved, paid, rejected'),
        message: z.string().max(1000).optional().describe('Envoyé au demandeur par mail'),
        note_interne: z.string().max(1000).optional().describe('Visible par le bureau seulement'),
      },
      annotations: RW,
    },
    handler(async ({ note, statut, message, note_interne }) => {
      const r = await findReport(note);
      const body = {};
      if (statut !== undefined) body.status = statut;
      if (message) body.message = message;
      if (note_interne) body.internalNote = note_interne;
      if (Object.keys(body).length === 0) throw new ToolError('Rien à changer');
      const { report } = await call('PATCH', `/notes-de-frais/${r.id}`, body);
      return { modifiee: expenseView(report, { bureau: true }), mail_au_demandeur: Boolean(message || (statut && statut !== r.status)) };
    })
  );
}

/* ---------- Trésorerie (bureau seulement) ---------- */

const signedEuro = (n) => Math.round(n * 100) / 100;

// Vue d'une opération pour l'assistant ; ref : { accounts, categories, poles, sponsors } par id
function operationView(o, ref) {
  return {
    id: o.id,
    date: o.date,
    libelle: o.label,
    montant: o.amount,
    sens: o.amount > 0 ? 'entrée' : 'sortie',
    compte: ref.accounts.get(o.accountId)?.name || null,
    categorie: ref.categories.get(o.categoryId)?.name || null,
    pole: ref.poles.get(o.poleId)?.name || null,
    partenaire: ref.sponsors.get(o.sponsorId)?.name || null,
    pointee: o.reconciled,
    ...(o.transferGroup ? { virement_entre_comptes: true } : {}),
    ...(o.notes ? { notes: o.notes } : {}),
  };
}

const byIdMap = (list) => new Map(list.map((x) => [x.id, x]));
const refMaps = (data) => ({
  accounts: byIdMap(data.accounts),
  categories: byIdMap(data.categories),
  poles: byIdMap(data.poles),
  sponsors: byIdMap(data.sponsors),
});

// Compte désigné par id ou nom ; facultatif s'il n'y a qu'un compte actif
function findAccount(accounts, ref, { required = true } = {}) {
  const active = accounts.filter((a) => !a.archived);
  if (ref === undefined || ref === null || ref === '') {
    if (!required) return null;
    if (active.length === 1) return active[0];
    throw new ToolError(
      active.length ? `Précise le compte : ${active.map((a) => a.name).join(', ')}` : 'Aucun compte : le bureau doit d’abord créer un compte dans Périclès (Trésorerie › Comptes)'
    );
  }
  if (typeof ref === 'number' || /^\d+$/.test(String(ref).trim())) {
    const a = accounts.find((x) => x.id === Number(ref));
    if (a) return a;
  }
  return findByName(accounts, String(ref), 'Compte');
}

// Rattachements (catégorie, pôle, partenaire) par nom → ids ; null retire, undefined ne change rien
function linkIds(args, data) {
  const out = {};
  const link = (key, list, label, field) => {
    if (args[key] === undefined) return;
    out[field] = args[key] === null || args[key] === '' ? null : findByName(list, args[key], label).id;
  };
  link('categorie', data.categories, 'Catégorie', 'categoryId');
  link('pole', data.poles, 'Pôle', 'poleId');
  link('partenaire', data.sponsors, 'Partenaire', 'sponsorId');
  return out;
}

function registerTreasuryTools(server, call, RO, RW) {
  const load = () => call('GET', '/tresorerie');
  const linkFields = {
    categorie: z.string().nullable().optional().describe('Nom de la catégorie (voir tresorerie_etat), null pour la retirer'),
    pole: z.string().nullable().optional().describe('Pôle concerné, null pour le retirer'),
    partenaire: z.string().nullable().optional().describe('Partenaire du suivi sponsoring (ex : virement d’un sponsor), null pour le retirer'),
    pointee: z.boolean().optional().describe('true si l’opération apparaît déjà sur le relevé bancaire'),
    notes: z.string().max(2000).nullable().optional(),
  };

  server.registerTool(
    'tresorerie_etat',
    {
      title: 'État de la trésorerie',
      description:
        'Soldes des comptes bancaires de l’asso (solde selon Périclès et solde pointé, à comparer au relevé), total, ' +
        'entrées et sorties de la saison par catégorie, et listes des catégories, pôles et partenaires utilisables.',
      inputSchema: {},
      annotations: RO,
    },
    handler(async () => {
      const [data, backup] = await Promise.all([load(), call('GET', '/tresorerie/export').catch(() => null)]);
      const ref = refMaps(data);
      const active = data.accounts.filter((a) => !a.archived);
      const season = data.operations.filter((o) => o.date >= data.season.start && o.date <= data.season.end && !o.transferGroup);
      const byCategory = new Map();
      for (const o of season) {
        const name = ref.categories.get(o.categoryId)?.name || 'Sans catégorie';
        const row = byCategory.get(name) || { categorie: name, entrees: 0, sorties: 0 };
        if (o.amount > 0) row.entrees = signedEuro(row.entrees + o.amount);
        else row.sorties = signedEuro(row.sorties - o.amount);
        byCategory.set(name, row);
      }
      const sum = (list, f) => signedEuro(list.reduce((s, x) => s + f(x), 0));
      return {
        date_du_jour: new Date().toISOString().slice(0, 10),
        comptes: data.accounts.map((a) => ({
          id: a.id,
          nom: a.name,
          banque: a.bank || null,
          solde: a.balance,
          solde_pointe: a.reconciledBalance,
          operations_non_pointees: a.unreconciledCount,
          derniere_operation: a.lastOperationDate,
          solde_de_depart: { montant: a.openingBalance, au: a.openingDate },
          ...(a.archived ? { archive: true } : {}),
        })),
        total: { solde: sum(active, (a) => a.balance), solde_pointe: sum(active, (a) => a.reconciledBalance) },
        saison: {
          periode: `${data.season.start} → ${data.season.end}`,
          entrees: sum(season.filter((o) => o.amount > 0), (o) => o.amount),
          sorties: sum(season.filter((o) => o.amount < 0), (o) => -o.amount),
          par_categorie: [...byCategory.values()].sort((a, b) => b.entrees + b.sorties - (a.entrees + a.sorties)),
        },
        categories: data.categories.map((c) => ({ nom: c.name, type: { in: 'entrées', out: 'sorties', both: 'entrées et sorties' }[c.kind] })),
        poles: data.poles.map((p) => p.name),
        partenaires: data.sponsors.map((s) => s.name),
        sauvegarde_drive: backup?.enabled
          ? {
              derniere_reussie: backup.lastSuccessAt,
              fichier_tresorerie: backup.treasuryUrl,
              fichier_notes_de_frais: backup.expensesUrl,
              ...(backup.last?.status === 'error' ? { dernier_essai_en_echec: backup.last.error } : {}),
            }
          : 'non configurée',
      };
    })
  );

  server.registerTool(
    'tresorerie_sauvegarder',
    {
      title: 'Sauvegarder la trésorerie dans le Drive',
      description:
        'Lance tout de suite la sauvegarde quotidienne : Google Sheets de la trésorerie et des notes de frais (sans IBAN) et copie des nouveaux ' +
        'justificatifs dans le Drive du bureau (Bureau › Trésorerie › S27).',
      inputSchema: {},
      annotations: { ...RW, idempotentHint: true },
    },
    handler(async () => {
      const { export: e } = await call('POST', '/tresorerie/export');
      return {
        sauvegarde: 'faite',
        operations: e.last?.operationCount,
        notes_de_frais: e.last?.reportCount,
        justificatifs_copies: e.last?.receiptsUploaded,
        fichier_tresorerie: e.treasuryUrl,
        fichier_notes_de_frais: e.expensesUrl,
        ...(e.last?.warning ? { attention: e.last.warning } : {}),
      };
    })
  );

  server.registerTool(
    'tresorerie_operations',
    {
      title: 'Opérations de trésorerie',
      description: 'Liste les opérations (les plus récentes d’abord), avec filtres facultatifs. Montant positif = entrée, négatif = sortie.',
      inputSchema: {
        compte: z.union([z.number().int().positive(), z.string()]).optional().describe('Id ou nom du compte'),
        categorie: z.string().optional().describe('Nom de la catégorie, ou « aucune » pour les opérations sans catégorie'),
        pole: z.string().optional(),
        partenaire: z.string().optional(),
        sens: z.enum(['entree', 'sortie']).optional(),
        pointee: z.boolean().optional().describe('false : seulement les opérations pas encore vues sur le relevé'),
        du: dateSchema.optional().describe('Date de début AAAA-MM-JJ (incluse)'),
        au: dateSchema.optional().describe('Date de fin AAAA-MM-JJ (incluse)'),
        recherche: z.string().optional().describe('Texte cherché dans le libellé et les notes'),
        limite: z.number().int().min(1).max(300).optional().describe('Nombre maximum d’opérations (50 par défaut)'),
      },
      annotations: RO,
    },
    handler(async ({ compte, categorie, pole, partenaire, sens, pointee, du, au, recherche, limite = 50 }) => {
      const data = await load();
      const ref = refMaps(data);
      let list = data.operations;
      if (compte !== undefined) {
        const a = findAccount(data.accounts, compte);
        list = list.filter((o) => o.accountId === a.id);
      }
      if (categorie !== undefined) {
        const id = ['aucune', 'sans categorie', 'sans catégorie'].includes(norm(categorie)) ? null : findByName(data.categories, categorie, 'Catégorie').id;
        list = list.filter((o) => o.categoryId === id);
      }
      if (pole) list = list.filter((o) => o.poleId === findByName(data.poles, pole, 'Pôle').id);
      if (partenaire) list = list.filter((o) => o.sponsorId === findByName(data.sponsors, partenaire, 'Partenaire').id);
      if (sens) list = list.filter((o) => (sens === 'entree' ? o.amount > 0 : o.amount < 0));
      if (pointee !== undefined) list = list.filter((o) => o.reconciled === pointee);
      if (du) list = list.filter((o) => o.date >= du);
      if (au) list = list.filter((o) => o.date <= au);
      if (recherche) {
        const q = norm(recherche);
        list = list.filter((o) => norm(`${o.label} ${o.notes}`).includes(q));
      }
      return {
        total: list.length,
        somme: signedEuro(list.reduce((s, o) => s + o.amount, 0)),
        operations: list.slice(0, limite).map((o) => operationView(o, ref)),
      };
    })
  );

  const amountFields = {
    sens: z.enum(['entree', 'sortie']).describe('entree = argent reçu, sortie = dépense'),
    montant: z.number().positive().max(100000000).describe('Montant en euros, positif (le sens est donné par « sens »)'),
  };

  server.registerTool(
    'tresorerie_ajouter',
    {
      title: 'Ajouter une opération',
      description:
        'Enregistre une entrée ou une sortie d’argent sur un compte. Le compte peut être omis s’il n’y en a qu’un. ' +
        'Confirme d’abord le montant, le sens, la date et le compte avec le membre.',
      inputSchema: {
        compte: z.union([z.number().int().positive(), z.string()]).optional().describe('Id ou nom du compte'),
        date: dateSchema.optional().describe('Date de l’opération AAAA-MM-JJ (aujourd’hui par défaut)'),
        libelle: z.string().min(1).max(300).describe('Ex : « Virement Safran – sponsoring S27 », « Achat roulements SKF »'),
        ...amountFields,
        ...linkFields,
      },
      annotations: RW,
    },
    handler(async (args) => {
      const data = await load();
      const account = findAccount(data.accounts, args.compte);
      const body = {
        accountId: account.id,
        date: args.date || new Date().toISOString().slice(0, 10),
        label: args.libelle,
        amount: args.sens === 'sortie' ? -args.montant : args.montant,
        reconciled: Boolean(args.pointee),
        notes: args.notes ?? null,
        ...linkIds(args, data),
      };
      const { operation, account: after } = await call('POST', '/tresorerie/operations', body);
      return { ajoutee: operationView(operation, refMaps(data)), nouveau_solde: { compte: after.name, solde: after.balance } };
    })
  );

  server.registerTool(
    'tresorerie_modifier',
    {
      title: 'Modifier une opération',
      description:
        'Modifie une opération (seuls les champs fournis changent) : la pointer après l’avoir vue sur le relevé, corriger un montant, ' +
        'changer sa catégorie… Pour un virement entre comptes, date, libellé et montant sont appliqués aux deux côtés.',
      inputSchema: {
        id: z.number().int().positive(),
        compte: z.union([z.number().int().positive(), z.string()]).optional().describe('Id ou nom du compte'),
        date: dateSchema.optional(),
        libelle: z.string().min(1).max(300).optional(),
        sens: amountFields.sens.optional(),
        montant: amountFields.montant.optional(),
        ...linkFields,
      },
      annotations: { ...RW, idempotentHint: true },
    },
    handler(async ({ id, ...args }) => {
      const data = await load();
      const current = data.operations.find((o) => o.id === id);
      if (!current) throw new ToolError(`Opération ${id} introuvable`);
      const body = { ...linkIds(args, data) };
      if (args.compte !== undefined) body.accountId = findAccount(data.accounts, args.compte).id;
      if (args.date !== undefined) body.date = args.date;
      if (args.libelle !== undefined) body.label = args.libelle;
      if (args.montant !== undefined || args.sens !== undefined) {
        const montant = args.montant ?? Math.abs(current.amount);
        const sens = args.sens ?? (current.amount > 0 ? 'entree' : 'sortie');
        body.amount = sens === 'sortie' ? -montant : montant;
      }
      if (args.pointee !== undefined) body.reconciled = args.pointee;
      if (args.notes !== undefined) body.notes = args.notes;
      if (Object.keys(body).length === 0) throw new ToolError('Aucun champ à modifier');
      const { operation, accounts } = await call('PATCH', `/tresorerie/operations/${id}`, body);
      return {
        modifiee: operationView(operation, refMaps(data)),
        soldes: accounts.map((a) => ({ compte: a.name, solde: a.balance, solde_pointe: a.reconciledBalance })),
      };
    })
  );

  server.registerTool(
    'tresorerie_virement',
    {
      title: 'Virement entre comptes',
      description: 'Enregistre un virement d’un compte de l’asso vers un autre (ex : compte courant → livret) : une sortie et une entrée liées.',
      inputSchema: {
        de: z.union([z.number().int().positive(), z.string()]).describe('Compte débité (id ou nom)'),
        vers: z.union([z.number().int().positive(), z.string()]).describe('Compte crédité (id ou nom)'),
        montant: amountFields.montant,
        date: dateSchema.optional().describe('AAAA-MM-JJ (aujourd’hui par défaut)'),
        libelle: z.string().min(1).max(300).optional(),
        notes: z.string().max(2000).optional(),
      },
      annotations: RW,
    },
    handler(async ({ de, vers, montant, date, libelle, notes }) => {
      const data = await load();
      const from = findAccount(data.accounts, de);
      const to = findAccount(data.accounts, vers);
      const { accounts } = await call('POST', '/tresorerie/virements', {
        fromAccountId: from.id,
        toAccountId: to.id,
        amount: montant,
        date: date || new Date().toISOString().slice(0, 10),
        label: libelle,
        notes,
      });
      return { virement: `${montant} € : ${from.name} → ${to.name}`, soldes: accounts.map((a) => ({ compte: a.name, solde: a.balance })) };
    })
  );
}

module.exports = { buildServer, albumPaths, wikiImages, findTask, dependsOnList, taskView, findAccount, linkIds, operationView, orderView, expenseView };
