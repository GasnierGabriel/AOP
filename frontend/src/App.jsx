import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { BrowserRouter, Routes, Route, Navigate, Link, useLocation } from 'react-router-dom';
import api, { TOKEN_KEY } from './api';
import ErrorBoundary from './components/ErrorBoundary';
import { ConfirmProvider } from './components/ConfirmProvider';
import Sidebar, { Icon, navRights } from './components/Sidebar';
import Login from './pages/Login';

// Pages chargées à la demande : la première visite ne télécharge que ce qui est affiché
const MotDePasseOublie = lazy(() => import('./pages/MotDePasseOublie'));
const ReinitialiserMotDePasse = lazy(() => import('./pages/ReinitialiserMotDePasse'));
const Signup = lazy(() => import('./pages/Signup'));
const Accueil = lazy(() => import('./pages/Accueil'));
const Annuaire = lazy(() => import('./pages/Annuaire'));
const MemberDetail = lazy(() => import('./pages/MemberDetail'));
const Profile = lazy(() => import('./pages/Profile'));
const Gestion = lazy(() => import('./pages/Gestion'));
const Tresorerie = lazy(() => import('./pages/Tresorerie'));
const Commandes = lazy(() => import('./pages/Commandes'));
const NotesDeFrais = lazy(() => import('./pages/NotesDeFrais'));
const NoteDeFraisPublique = lazy(() => import('./pages/NoteDeFraisPublique'));
const NoteDeFraisSuivi = lazy(() => import('./pages/NoteDeFraisSuivi'));
const Connexion = lazy(() => import('./pages/Connexion'));
const GoogleCallback = lazy(() => import('./pages/GoogleCallback'));
const Sponsoring = lazy(() => import('./pages/Sponsoring'));
const SponsoringHistorique = lazy(() => import('./pages/SponsoringHistorique'));
const Taches = lazy(() => import('./pages/Taches'));
const AutoriserAssistant = lazy(() => import('./pages/AutoriserAssistant'));
const Wiki = lazy(() => import('./pages/Wiki'));
const WikiPage = lazy(() => import('./pages/WikiPage'));
const WikiEditor = lazy(() => import('./pages/WikiEditor'));
const Galerie = lazy(() => import('./pages/Galerie'));
const GalerieAlbum = lazy(() => import('./pages/GalerieAlbum'));

// Titre de l'onglet selon la page (les pages du wiki le précisent ensuite avec leur propre titre)
const PAGE_TITLES = [
  [/^\/login/, 'Connexion'],
  [/^\/signup/, 'Inscription'],
  [/^\/mot-de-passe-oublie/, 'Mot de passe oublié'],
  [/^\/reinitialiser-mot-de-passe/, 'Nouveau mot de passe'],
  [/^\/accueil/, 'Accueil'],
  [/^\/annuaire/, 'Annuaire'],
  [/^\/member\//, 'Fiche membre'],
  [/^\/profile/, 'Mon profil'],
  [/^\/connexion/, 'Informations de connexion'],
  [/^\/taches/, 'Tâches'],
  [/^\/sponsoring\/historique/, 'Historique du sponsoring'],
  [/^\/sponsoring/, 'Sponsoring'],
  [/^\/tresorerie/, 'Trésorerie'],
  [/^\/commandes/, 'Commandes'],
  [/^\/notes-de-frais/, 'Notes de frais'],
  [/^\/note-de-frais\/suivi/, 'Suivi de note de frais'],
  [/^\/note-de-frais/, 'Note de frais'],
  [/^\/gestion/, 'Gestion'],
  [/^\/wiki/, 'Wiki'],
  [/^\/galerie/, 'Galerie'],
  [/^\/autoriser-assistant/, 'Autoriser un assistant'],
];
function PageTitle() {
  const { pathname } = useLocation();
  useEffect(() => {
    const match = PAGE_TITLES.find(([re]) => re.test(pathname));
    document.title = match ? `${match[1]} · Périclès` : 'Périclès';
  }, [pathname]);
  return null;
}

// Les erreurs d'affichage d'une page ne font pas tomber tout le site ; elles s'effacent en changeant de page
function PageBoundary({ children }) {
  const { pathname } = useLocation();
  return <ErrorBoundary resetKey={pathname}>{children}</ErrorBoundary>;
}

// Logo officiel (blanc sur fond transparent), servi par Périclès lui-même (dimensions connues : pas de saut de mise en page)
const LOGO_URL = '/logo-arece.png';
const LOGO_SIZE = { width: 441, height: 268 };

// Filet blanc + rouge, repris du site arece.eu
function Divider() {
  return (
    <div className="divider" aria-hidden="true">
      <span className="divider-white" />
      <span className="divider-red" />
    </div>
  );
}

const NAV_COLLAPSED_KEY = 'pericles_menu_reduit';

// Préférence « menu réduit » propre à ce navigateur (sans stockage disponible : menu déplié)
function readCollapsed() {
  try {
    return localStorage.getItem(NAV_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Cadre des pages connectées : barre du haut (logo, compte), barre latérale de navigation, contenu et pied de page.
 * Sur mobile et tablette, la barre latérale devient un tiroir ouvert par le bouton ☰.
 */
function AppShell({ session, onLogout, children }) {
  const { pathname } = useLocation();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const toggleRef = useRef(null);
  const rights = navRights(session);
  const alerts = rights.pending + rights.urgentCounterparts + rights.myUrgentTasks;

  useEffect(() => setDrawerOpen(false), [pathname]);

  useEffect(() => {
    try {
      localStorage.setItem(NAV_COLLAPSED_KEY, collapsed ? '1' : '0');
    } catch {
      // stockage indisponible : la préférence vaut pour cette visite
    }
  }, [collapsed]);

  // Tiroir ouvert : Échap le ferme et rend le focus au bouton ☰ ; le focus va au premier lien
  useEffect(() => {
    if (!drawerOpen) return undefined;
    document.querySelector('#main-nav a')?.focus();
    const onKeyDown = (e) => {
      if (e.key !== 'Escape') return;
      setDrawerOpen(false);
      toggleRef.current?.focus();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen]);

  return (
    <>
      <header className="navbar">
        <div className="navbar-inner">
          <button
            ref={toggleRef}
            type="button"
            className="menu-toggle"
            onClick={() => setDrawerOpen((open) => !open)}
            aria-expanded={drawerOpen}
            aria-controls="main-nav"
            aria-label={drawerOpen ? 'Fermer le menu' : 'Ouvrir le menu'}
          >
            <span aria-hidden="true">{drawerOpen ? '✕' : '☰'}</span>
            {alerts > 0 && !drawerOpen && <span className="menu-toggle-dot" aria-hidden="true" />}
          </button>
          <Link to="/accueil" className="navbar-brand" aria-label="Périclès · ARECE, retour à l’accueil">
            <img src={LOGO_URL} {...LOGO_SIZE} alt="" className="navbar-logo" />
            <span className="navbar-product" aria-hidden="true">
              Périclès
            </span>
          </Link>
          <div className="navbar-user">
            {session && (
              <Link to="/connexion" className="navbar-name" title={`${session.user.fullName} · Informations de connexion`}>
                {session.user.fullName}
              </Link>
            )}
            <button type="button" className="btn btn-outline btn-sm" onClick={onLogout} aria-label="Déconnexion">
              <span className="label-long">Déconnexion</span>
              {/* Icône dessinée : le caractère ⏻ n'existe pas dans toutes les polices des téléphones */}
              <span className="label-short">
                <Icon name="logout" className="btn-icon" />
              </span>
            </button>
          </div>
        </div>
        <Divider />
      </header>
      <div className={`app-shell${collapsed ? ' nav-collapsed' : ''}${drawerOpen ? ' nav-open' : ''}`}>
        <Sidebar session={session} collapsed={collapsed} onToggleCollapsed={() => setCollapsed((c) => !c)} open={drawerOpen} />
        {drawerOpen && <div className="nav-backdrop" aria-hidden="true" onClick={() => setDrawerOpen(false)} />}
        <div className="app-main">
          {children}
          <footer className="footer">
            <Divider />
            <p>ARECE · Autonomous Racing ECE · © {new Date().getFullYear()}</p>
          </footer>
        </div>
      </div>
    </>
  );
}

function PrivateRoute({ token, loading, children }) {
  const location = useLocation();
  // Après connexion, retour à la page demandée (ex : autorisation d'un assistant IA)
  if (!token) return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />;
  if (loading) return <div className="loading" role="status">Chargement…</div>;
  return children;
}

function PublicOnlyRoute({ token, children }) {
  return token ? <Navigate to="/accueil" replace /> : children;
}

// Pages réservées au bureau (l'API vérifie aussi les droits)
function BureauRoute({ session, children }) {
  return session?.user.isBureau ? children : <Navigate to="/accueil" replace />;
}

// Wiki : tous les membres validés (pas les prospects)
function MemberRoute({ session, children }) {
  return session?.permissions.canViewDirectory ? children : <Navigate to="/accueil" replace />;
}

// Galerie : bureau, actifs, alumni, honoraires L2 (droit calculé par l'API)
function GalleryRoute({ session, children }) {
  return session?.permissions.canViewGallery ? children : <Navigate to="/accueil" replace />;
}

// Sponsoring : bureau ou membres tagués « Sponsoring » (droit calculé par l'API)
function SponsoringRoute({ session, children }) {
  return session?.permissions.canAccessSponsoring ? children : <Navigate to="/accueil" replace />;
}

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY));
  const [session, setSession] = useState(null); // réponse de GET /auth/me
  const [loading, setLoading] = useState(Boolean(token));

  useEffect(() => {
    if (!token) {
      setSession(null);
      setLoading(false);
      return undefined;
    }
    let cancelled = false;
    api
      .get('/auth/me')
      .then((res) => !cancelled && setSession(res.data))
      .catch(() => !cancelled && setSession(null)) // 401 géré par l'intercepteur
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [token]);

  // Recharge la session (droits, compteur d'inscriptions en attente) après une modification d'accès
  const refreshSession = () =>
    api
      .get('/auth/me')
      .then((res) => setSession(res.data))
      .catch(() => {});

  const handleAuth = (newToken) => {
    localStorage.setItem(TOKEN_KEY, newToken);
    setLoading(true);
    setToken(newToken);
  };

  const handleLogout = async () => {
    try {
      await api.post('/auth/logout');
    } catch {
      // le token est supprimé localement dans tous les cas
    }
    localStorage.removeItem(TOKEN_KEY);
    setSession(null);
    setToken(null);
  };

  const privateEl = (element) => (
    <PrivateRoute token={token} loading={loading}>
      {element}
    </PrivateRoute>
  );

  const main = (
    <main id="contenu" tabIndex={-1} className={token ? 'container' : 'auth-container'}>
      {!token && <img src={LOGO_URL} {...LOGO_SIZE} alt="ARECE" className="auth-logo" />}
      <PageBoundary>
        <Suspense fallback={<div className="loading" role="status">Chargement…</div>}>
          <Routes>
            <Route
              path="/login"
              element={<PublicOnlyRoute token={token}><Login onAuth={handleAuth} /></PublicOnlyRoute>}
            />
            {/* Retour de la connexion Google (jeton dans le fragment de l'URL) */}
            <Route path="/login/google" element={<GoogleCallback onAuth={handleAuth} />} />
            <Route path="/mot-de-passe-oublie" element={<PublicOnlyRoute token={token}><MotDePasseOublie /></PublicOnlyRoute>} />
            {/* Lien reçu par mail : accessible même connecté (le nouveau mot de passe ouvre une nouvelle session) */}
            <Route path="/reinitialiser-mot-de-passe" element={<ReinitialiserMotDePasse onAuth={handleAuth} />} />
            <Route
              path="/signup"
              element={<PublicOnlyRoute token={token}><Signup onAuth={handleAuth} /></PublicOnlyRoute>}
            />
            <Route path="/accueil" element={privateEl(<Accueil />)} />
            <Route path="/annuaire" element={privateEl(<Annuaire />)} />
            <Route path="/member/:id" element={privateEl(<MemberDetail />)} />
            <Route path="/profile" element={privateEl(<Profile />)} />
            <Route path="/connexion" element={privateEl(<Connexion onSessionChange={refreshSession} />)} />
            <Route
              path="/taches"
              element={privateEl(
                <MemberRoute session={session}>
                  <Taches session={session} onSessionChange={refreshSession} />
                </MemberRoute>
              )}
            />
            <Route
              path="/autoriser-assistant"
              element={privateEl(
                <MemberRoute session={session}>
                  <AutoriserAssistant session={session} />
                </MemberRoute>
              )}
            />
            <Route path="/wiki" element={privateEl(<MemberRoute session={session}><Wiki /></MemberRoute>)} />
            <Route path="/wiki/c/:slug" element={privateEl(<MemberRoute session={session}><Wiki /></MemberRoute>)} />
            <Route path="/wiki/nouveau" element={privateEl(<MemberRoute session={session}><WikiEditor /></MemberRoute>)} />
            <Route path="/wiki/p/:slug" element={privateEl(<MemberRoute session={session}><WikiPage /></MemberRoute>)} />
            <Route
              path="/wiki/p/:slug/modifier"
              element={privateEl(<MemberRoute session={session}><WikiEditor /></MemberRoute>)}
            />
            <Route path="/galerie" element={privateEl(<GalleryRoute session={session}><Galerie /></GalleryRoute>)} />
            <Route path="/galerie/:albumId" element={privateEl(<GalleryRoute session={session}><GalerieAlbum /></GalleryRoute>)} />
            <Route
              path="/sponsoring"
              element={privateEl(
                <SponsoringRoute session={session}>
                  <Sponsoring session={session} onSessionChange={refreshSession} />
                </SponsoringRoute>
              )}
            />
            <Route
              path="/sponsoring/historique"
              element={privateEl(
                <SponsoringRoute session={session}>
                  <SponsoringHistorique />
                </SponsoringRoute>
              )}
            />
            <Route
              path="/gestion"
              element={privateEl(
                <BureauRoute session={session}>
                  <Gestion session={session} onSessionChange={refreshSession} />
                </BureauRoute>
              )}
            />
            {/* Notes de frais : formulaire public (personnes extérieures) et suivi par lien secret, avec ou sans session */}
            <Route path="/note-de-frais" element={token ? <Navigate to="/notes-de-frais?nouvelle=1" replace /> : <NoteDeFraisPublique />} />
            <Route path="/note-de-frais/suivi/:token" element={<NoteDeFraisSuivi />} />
            <Route
              path="/notes-de-frais"
              element={privateEl(
                <MemberRoute session={session}>
                  <NotesDeFrais session={session} onSessionChange={refreshSession} />
                </MemberRoute>
              )}
            />
            <Route path="/commandes" element={privateEl(<MemberRoute session={session}><Commandes session={session} onSessionChange={refreshSession} /></MemberRoute>)} />
            <Route
              path="/tresorerie"
              element={privateEl(
                <BureauRoute session={session}>
                  <Tresorerie />
                </BureauRoute>
              )}
            />
            <Route path="*" element={<Navigate to={token ? '/accueil' : '/login'} replace />} />
          </Routes>
        </Suspense>
      </PageBoundary>
    </main>
  );

  return (
    <BrowserRouter>
      <ConfirmProvider>
        <PageTitle />
        <a href="#contenu" className="skip-link">
          Aller au contenu
        </a>
        {token ? <AppShell session={session} onLogout={handleLogout}>{main}</AppShell> : main}
      </ConfirmProvider>
    </BrowserRouter>
  );
}
