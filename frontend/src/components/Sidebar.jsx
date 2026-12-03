import { NavLink, useLocation } from 'react-router-dom';

// Navigation principale : rubriques et pages. Ajouter une page = une ligne ici (et sa route dans App.jsx).
// show : droit nécessaire (calculé par l'API, voir navRights) ; badge : alerte à afficher à côté du lien.
export const NAV_SECTIONS = [
  {
    title: 'Vie de l’asso',
    items: [
      { to: '/accueil', label: 'Accueil', icon: 'home' }, // tableau de bord : page d'arrivée après connexion
      { to: '/annuaire', label: 'Annuaire', icon: 'users', alsoActive: (path) => path.startsWith('/member/') },
      { to: '/wiki', label: 'Wiki', icon: 'book', show: (r) => r.isMember },
      { to: '/galerie', label: 'Galerie', icon: 'camera', show: (r) => r.canGallery },
    ],
  },
  {
    title: 'Pilotage',
    items: [
      {
        to: '/taches',
        label: 'Tâches',
        icon: 'tasks',
        show: (r) => r.isMember,
        badge: (r) => r.myUrgentTasks && { count: r.myUrgentTasks, text: `${r.myUrgentTasks} de tes tâches en retard ou à échéance sous 3 jours` },
      },
      {
        to: '/commandes',
        label: 'Commandes',
        icon: 'package',
        show: (r) => r.isMember,
        badge: (r) => r.newOrders && { count: r.newOrders, text: `${r.newOrders} demande(s) de commande à traiter` },
      },
      {
        to: '/notes-de-frais',
        label: 'Notes de frais',
        icon: 'receipt',
        show: (r) => r.isMember,
        badge: (r) => r.newExpenses && { count: r.newExpenses, text: `${r.newExpenses} note(s) de frais à traiter` },
      },
      {
        to: '/sponsoring',
        label: 'Sponsoring',
        icon: 'briefcase',
        show: (r) => r.canSponsoring,
        badge: (r) =>
          r.urgentCounterparts && { count: r.urgentCounterparts, text: `${r.urgentCounterparts} contrepartie(s) en retard ou à échéance sous 7 jours` },
      },
    ],
  },
  {
    title: 'Bureau',
    items: [
      {
        to: '/gestion',
        label: 'Gestion',
        icon: 'shield',
        show: (r) => r.isBureau,
        badge: (r) => r.pending && { count: r.pending, text: `${r.pending} inscription(s) en attente` },
      },
      { to: '/tresorerie', label: 'Trésorerie', icon: 'wallet', show: (r) => r.isBureau },
    ],
  },
  {
    title: 'Mon compte',
    items: [
      { to: '/profile', label: 'Mon profil', icon: 'user' },
      { to: '/connexion', label: 'Connexion', icon: 'key' }, // page « Informations de connexion » (mot de passe, assistants IA)
    ],
  },
];

// Droits et compteurs utiles à la navigation, tirés de la session (GET /auth/me)
export function navRights(session) {
  const p = session?.permissions || {};
  const canSponsoring = Boolean(p.canAccessSponsoring);
  return {
    isBureau: Boolean(session?.user.isBureau),
    isMember: Boolean(p.canViewDirectory),
    canGallery: Boolean(p.canViewGallery),
    canSponsoring,
    pending: p.pendingProspects || 0,
    urgentCounterparts: (canSponsoring && p.urgentCounterparts) || 0,
    myUrgentTasks: p.myUrgentTasks || 0,
    newOrders: p.newOrders || 0,
    newExpenses: p.newExpenses || 0,
  };
}

// Icônes au trait (24 × 24, couleur du texte), dessinées dans l'esprit de Lucide (licence ISC)
const ICONS = {
  home: (
    <>
      <path d="M3 10.5 12 3l9 7.5" />
      <path d="M5 9v10a2 2 0 0 0 2 2h3v-6h4v6h3a2 2 0 0 0 2-2V9" />
    </>
  ),
  users: (
    <>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </>
  ),
  book: (
    <>
      <path d="M2 4h6a4 4 0 0 1 4 4v13a3 3 0 0 0-3-3H2z" />
      <path d="M22 4h-6a4 4 0 0 0-4 4v13a3 3 0 0 1 3-3h7z" />
    </>
  ),
  camera: (
    <>
      <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z" />
      <circle cx="12" cy="13" r="3" />
    </>
  ),
  tasks: (
    <>
      <path d="m9 11 3 3L22 4" />
      <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
    </>
  ),
  briefcase: (
    <>
      <rect x="2" y="7" width="20" height="14" rx="2" />
      <path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16" />
    </>
  ),
  receipt: (
    <>
      <path d="M5 3v18l2.5-1.5L10 21l2-1.5 2 1.5 2.5-1.5L19 21V3l-2.5 1.5L14 3l-2 1.5L10 3 7.5 4.5z" />
      <path d="M9 9h6M9 13h6" />
    </>
  ),
  package: (
    <>
      <path d="M21 8 12 3 3 8v8l9 5 9-5z" />
      <path d="m3 8 9 5 9-5" />
      <path d="M12 13v8" />
      <path d="m7.5 5.5 9 5" />
    </>
  ),
  wallet: (
    <>
      <path d="M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-4a2 2 0 0 0 0 4h4v3a1 1 0 0 1-1 1H5a2 2 0 0 1-2-2V5" />
      <path d="M21 12v4" />
    </>
  ),
  shield: (
    <>
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      <path d="m9 12 2 2 4-4" />
    </>
  ),
  user: (
    <>
      <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </>
  ),
  key: (
    <>
      <circle cx="7.5" cy="15.5" r="5.5" />
      <path d="m21 2-9.6 9.6" />
      <path d="m15.5 7.5 3 3L22 7l-3-3" />
    </>
  ),
  collapse: (
    <>
      <path d="m11 17-5-5 5-5" />
      <path d="m18 17-5-5 5-5" />
    </>
  ),
  logout: (
    <>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <path d="m16 17 5-5-5-5" />
      <path d="M21 12H9" />
    </>
  ),
};

export function Icon({ name, className = 'nav-icon' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {ICONS[name]}
    </svg>
  );
}

/**
 * Barre latérale : fixe à gauche sur ordinateur (réductible en colonne d'icônes), tiroir sur mobile.
 * collapsed / onToggleCollapsed : mode réduit (ordinateur) ; open : tiroir ouvert (mobile).
 */
export default function Sidebar({ session, collapsed, onToggleCollapsed, open }) {
  const { pathname } = useLocation();
  const rights = navRights(session);
  const sections = NAV_SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter((item) => !item.show || item.show(rights)),
  })).filter((section) => section.items.length > 0);

  return (
    <aside className="sidebar" data-open={open ? 'true' : undefined}>
      <nav id="main-nav" className="sidebar-nav" aria-label="Navigation principale">
        {sections.map((section, i) => {
          const titleId = `nav-section-${i}`;
          return (
            <div key={section.title} className="sidebar-section">
              <p id={titleId} className="sidebar-title">
                {section.title}
              </p>
              <ul aria-labelledby={titleId}>
                {section.items.map((item) => {
                  const badge = item.badge?.(rights) || null; // compteur à 0 : pas de badge (et pas de « 0 » affiché)
                  return (
                    <li key={item.to}>
                      <NavLink
                        to={item.to}
                        className={({ isActive }) => (isActive || item.alsoActive?.(pathname) ? 'active' : undefined)}
                        title={collapsed ? (badge ? `${item.label} · ${badge.text}` : item.label) : undefined}
                      >
                        <Icon name={item.icon} />
                        <span className="sidebar-label">{item.label}</span>
                        {badge && (
                          <>
                            <span className="nav-badge" title={badge.text} aria-hidden="true">
                              {badge.count}
                            </span>
                            <span className="sr-only"> ({badge.text})</span>
                          </>
                        )}
                      </NavLink>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>
      <button
        type="button"
        className="sidebar-collapse"
        onClick={onToggleCollapsed}
        aria-expanded={!collapsed}
        aria-controls="main-nav"
        title={collapsed ? 'Afficher les libellés du menu' : 'Réduire le menu'}
      >
        <Icon name="collapse" />
        <span className="sidebar-label">{collapsed ? 'Afficher le menu' : 'Réduire le menu'}</span>
      </button>
    </aside>
  );
}
