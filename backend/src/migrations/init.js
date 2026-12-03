const { pool } = require('../db');

const SQL = `
DO $$ BEGIN
  CREATE TYPE user_status AS ENUM ('active', 'alumni', 'honorary', 'prospect');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  email         VARCHAR(255) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  full_name     VARCHAR(255) NOT NULL,
  linkedin_url  VARCHAR(500),
  status        user_status NOT NULL DEFAULT 'prospect',
  is_bureau     BOOLEAN NOT NULL DEFAULT FALSE,
  level         SMALLINT NOT NULL DEFAULT 1 CHECK (level IN (1, 2)),
  promo         INTEGER,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_idx ON users (LOWER(email));
-- Compte Google Workspace ARECE lié (SSO) : identifiant Google stable + adresse affichée
ALTER TABLE users ADD COLUMN IF NOT EXISTS google_sub VARCHAR(255);
ALTER TABLE users ADD COLUMN IF NOT EXISTS google_email VARCHAR(255);
ALTER TABLE users ADD COLUMN IF NOT EXISTS google_linked_at TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS users_google_sub_idx ON users (google_sub) WHERE google_sub IS NOT NULL;

CREATE TABLE IF NOT EXISTS roles (
  id          SERIAL PRIMARY KEY,
  name        VARCHAR(150) NOT NULL UNIQUE,
  description TEXT,
  pole        VARCHAR(100),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_roles (
  id         SERIAL PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id    INTEGER NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
  pole       VARCHAR(100),
  start_date DATE NOT NULL DEFAULT CURRENT_DATE,
  end_date   DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (end_date IS NULL OR end_date >= start_date)
);
CREATE INDEX IF NOT EXISTS user_roles_user_id_idx ON user_roles (user_id);
-- Noms de rôles uniques sans tenir compte de la casse ("Trésorier" = "trésorier")
CREATE UNIQUE INDEX IF NOT EXISTS roles_name_lower_idx ON roles (LOWER(name));

CREATE TABLE IF NOT EXISTS competitions (
  id         SERIAL PRIMARY KEY,
  name       VARCHAR(200) NOT NULL,
  year       INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (name, year)
);
CREATE UNIQUE INDEX IF NOT EXISTS competitions_name_lower_year_idx ON competitions (LOWER(name), year);

CREATE TABLE IF NOT EXISTS user_competitions (
  id             SERIAL PRIMARY KEY,
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  competition_id INTEGER NOT NULL REFERENCES competitions(id) ON DELETE CASCADE,
  events         JSONB NOT NULL DEFAULT '[]',  -- épreuves préparées : [{ "name": "...", "rank": 1 | null }]
  result         SMALLINT CHECK (result IS NULL OR result >= 1),  -- classement général (Challenge Awake)
  comment        TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, competition_id)
);
-- Bases existantes : anciennes colonnes "role" (texte) puis "roles" (liste) converties en "events"
ALTER TABLE user_competitions ADD COLUMN IF NOT EXISTS events JSONB NOT NULL DEFAULT '[]';
ALTER TABLE user_competitions ADD COLUMN IF NOT EXISTS result SMALLINT CHECK (result IS NULL OR result >= 1);
ALTER TABLE user_competitions ADD COLUMN IF NOT EXISTS comment TEXT;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_name = 'user_competitions' AND column_name = 'role') THEN
    UPDATE user_competitions SET events = jsonb_build_array(jsonb_build_object('name', role, 'rank', NULL))
     WHERE role IS NOT NULL AND events = '[]';
    ALTER TABLE user_competitions DROP COLUMN role;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_name = 'user_competitions' AND column_name = 'roles') THEN
    UPDATE user_competitions
       SET events = (SELECT COALESCE(jsonb_agg(jsonb_build_object('name', r, 'rank', NULL)), '[]')
                       FROM unnest(roles) AS r)
     WHERE events = '[]';
    ALTER TABLE user_competitions DROP COLUMN roles;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS user_competitions_user_id_idx ON user_competitions (user_id);

CREATE TABLE IF NOT EXISTS user_profile (
  id           SERIAL PRIMARY KEY,
  user_id      INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  bio          TEXT,
  achievements TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS auth_tokens (
  id         SERIAL PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token      VARCHAR(64) NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS auth_tokens_user_id_idx ON auth_tokens (user_id);

-- Mot de passe oublié : liens de réinitialisation à usage unique (jeton haché, valable 1 h)
CREATE TABLE IF NOT EXISTS password_resets (
  id         SERIAL PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash VARCHAR(64) NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS password_resets_user_idx ON password_resets (user_id, created_at DESC);

-- Serveur MCP (assistants IA : Claude, ChatGPT, Gemini…) : OAuth 2.1 avec enregistrement dynamique des clients
CREATE TABLE IF NOT EXISTS oauth_clients (
  client_id  VARCHAR(100) PRIMARY KEY,
  metadata   JSONB NOT NULL,          -- informations du client telles qu'enregistrées (nom, redirect_uris…)
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Demandes d'autorisation en attente de l'accord du membre (page « Autoriser » de Périclès)
CREATE TABLE IF NOT EXISTS oauth_requests (
  id         VARCHAR(64) PRIMARY KEY,
  client_id  VARCHAR(100) NOT NULL REFERENCES oauth_clients(client_id) ON DELETE CASCADE,
  params     JSONB NOT NULL,          -- redirect_uri, state, code_challenge, scopes, resource
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Codes d'autorisation (usage unique, 5 min) et jetons (accès 1 h, renouvellement 30 j, personnels 1 an), hachés
CREATE TABLE IF NOT EXISTS oauth_codes (
  code_hash      VARCHAR(64) PRIMARY KEY,
  client_id      VARCHAR(100) NOT NULL REFERENCES oauth_clients(client_id) ON DELETE CASCADE,
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_challenge VARCHAR(200) NOT NULL,
  redirect_uri   TEXT NOT NULL,
  scopes         TEXT[] NOT NULL DEFAULT '{}',
  resource       TEXT,
  expires_at     TIMESTAMPTZ NOT NULL,
  used_at        TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS oauth_tokens (
  id           SERIAL PRIMARY KEY,
  token_hash   VARCHAR(64) NOT NULL UNIQUE,
  kind         VARCHAR(10) NOT NULL CHECK (kind IN ('access', 'refresh', 'personal')),
  client_id    VARCHAR(100) REFERENCES oauth_clients(client_id) ON DELETE CASCADE,  -- NULL : jeton personnel
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label        VARCHAR(100),          -- nom donné à un jeton personnel
  scopes       TEXT[] NOT NULL DEFAULT '{}',
  resource     TEXT,
  expires_at   TIMESTAMPTZ NOT NULL,
  revoked_at   TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS oauth_tokens_user_idx ON oauth_tokens (user_id, kind);

CREATE TABLE IF NOT EXISTS tags (
  id         SERIAL PRIMARY KEY,
  name       VARCHAR(40) NOT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS tags_name_lower_idx ON tags (LOWER(name));
-- Couleur (#rrggbb) et puce emoji façon rôles Discord
ALTER TABLE tags ADD COLUMN IF NOT EXISTS color VARCHAR(7) NOT NULL DEFAULT '#99aab5';
ALTER TABLE tags ADD COLUMN IF NOT EXISTS emoji VARCHAR(16);

CREATE TABLE IF NOT EXISTS user_tags (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tag_id     INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  added_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, tag_id)
);
CREATE INDEX IF NOT EXISTS user_tags_tag_id_idx ON user_tags (tag_id);

-- Sponsoring : suivi des partenaires (accès : bureau ou tag « Sponsoring »)
DO $$ BEGIN
  CREATE TYPE sponsor_status AS ENUM ('to_contact', 'contacted', 'negotiation', 'signed', 'declined');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS sponsors (
  id                   SERIAL PRIMARY KEY,
  name                 VARCHAR(200) NOT NULL,
  status               sponsor_status NOT NULL DEFAULT 'to_contact',
  contribution_type    VARCHAR(20) NOT NULL DEFAULT 'money'
                       CHECK (contribution_type IN ('money', 'material', 'service', 'mixed')),
  amount               NUMERIC(10, 2) CHECK (amount IS NULL OR amount >= 0),  -- montant ou valeur estimée (€)
  contribution_details TEXT,
  contact_name         VARCHAR(200),
  contact_email        VARCHAR(255),
  contact_phone        VARCHAR(50),
  website              VARCHAR(500),
  owner_id             INTEGER REFERENCES users(id) ON DELETE SET NULL,  -- membre en charge
  next_action_date     DATE,                                             -- prochaine relance
  notes                TEXT,
  created_by           INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS sponsors_name_lower_idx ON sponsors (LOWER(name));

-- Rangs de sponsoring (obligatoire une fois signé) : Bronze, Argent, Or, Platine + rangs créés par l'équipe
CREATE TABLE IF NOT EXISTS sponsor_tiers (
  id         SERIAL PRIMARY KEY,
  name       VARCHAR(40) NOT NULL,
  color      VARCHAR(7) NOT NULL DEFAULT '#99aab5',
  position   INTEGER NOT NULL DEFAULT 0,  -- ordre d'importance croissant
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS sponsor_tiers_name_lower_idx ON sponsor_tiers (LOWER(name));
-- Rangs de départ, créés une seule fois (l'équipe peut ensuite les modifier ou les supprimer)
INSERT INTO sponsor_tiers (name, color, position)
SELECT * FROM (VALUES ('Bronze', '#cd7f32', 1), ('Argent', '#9ea3a8', 2), ('Or', '#d4a017', 3), ('Platine', '#6f8fa3', 4))
  AS v(name, color, position)
WHERE NOT EXISTS (SELECT 1 FROM sponsor_tiers);
ALTER TABLE sponsors ADD COLUMN IF NOT EXISTS tier_id INTEGER REFERENCES sponsor_tiers(id) ON DELETE RESTRICT;
-- Fonction de la personne contactée (ex : directeur marketing Europe, assistante qui fait suivre…)
ALTER TABLE sponsors ADD COLUMN IF NOT EXISTS contact_role VARCHAR(200);
-- Responsable hors équipe Sponsoring, saisi à la main (exclusif avec owner_id)
ALTER TABLE sponsors ADD COLUMN IF NOT EXISTS owner_external VARCHAR(200);

-- Contreparties promises au partenaire (logo, posts, invitations…), datées ou non, cochées une fois faites
CREATE TABLE IF NOT EXISTS sponsor_counterparts (
  id         SERIAL PRIMARY KEY,
  sponsor_id INTEGER NOT NULL REFERENCES sponsors(id) ON DELETE CASCADE,
  label      VARCHAR(300) NOT NULL,
  details    TEXT,
  due_date   DATE,
  done_at    TIMESTAMPTZ,
  position   INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS sponsor_counterparts_sponsor_idx ON sponsor_counterparts (sponsor_id);

-- Plusieurs contacts par partenaire. Les colonnes contact_* de sponsors restent le miroir du premier contact
-- (tenu à jour par l'API) : la reprise ci-dessous ne peut donc jamais recréer un contact supprimé.
CREATE TABLE IF NOT EXISTS sponsor_contacts (
  id         SERIAL PRIMARY KEY,
  sponsor_id INTEGER NOT NULL REFERENCES sponsors(id) ON DELETE CASCADE,
  name       VARCHAR(200),
  role       VARCHAR(200),
  email      VARCHAR(255),
  phone      VARCHAR(50),
  position   INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS sponsor_contacts_sponsor_idx ON sponsor_contacts (sponsor_id);
-- Reprise du contact unique d'avant (partenaires qui n'ont encore aucun contact enregistré)
INSERT INTO sponsor_contacts (sponsor_id, name, role, email, phone, position)
SELECT s.id, s.contact_name, s.contact_role, s.contact_email, s.contact_phone, 0
  FROM sponsors s
 WHERE COALESCE(s.contact_name, s.contact_role, s.contact_email, s.contact_phone) IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sponsor_contacts c WHERE c.sponsor_id = s.id);

-- Wiki de l'asso : catégories, pages (Markdown) et historique des versions
CREATE TABLE IF NOT EXISTS wiki_categories (
  id          SERIAL PRIMARY KEY,
  name        VARCHAR(80) NOT NULL,
  slug        VARCHAR(80) NOT NULL UNIQUE,
  emoji       VARCHAR(16),
  description VARCHAR(300),
  position    INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS wiki_categories_name_lower_idx ON wiki_categories (LOWER(name));
-- Catégories de départ, créées une seule fois (le bureau peut ensuite les modifier ou les supprimer)
INSERT INTO wiki_categories (name, slug, emoji, description, position)
SELECT * FROM (VALUES
  ('Administratif', 'administratif', '📋', 'Statuts, assurances, démarches école et préfecture…', 1),
  ('Compétition', 'competition', '🏁', 'Inscriptions, règlements, logistique et retours d''expérience', 2),
  ('Communication', 'communication', '📣', 'Réseaux sociaux, charte graphique, plaquette sponsors…', 3),
  ('Technique', 'technique', '🔧', 'Process de conception, fabrication, logiciel et tests', 4),
  ('Trésorerie', 'tresorerie', '💰', 'Budget, notes de frais, factures et subventions', 5)
) AS v(name, slug, emoji, description, position)
WHERE NOT EXISTS (SELECT 1 FROM wiki_categories);

CREATE TABLE IF NOT EXISTS wiki_pages (
  id          SERIAL PRIMARY KEY,
  category_id INTEGER NOT NULL REFERENCES wiki_categories(id) ON DELETE RESTRICT,
  title       VARCHAR(200) NOT NULL,
  slug        VARCHAR(100) NOT NULL UNIQUE,
  content     TEXT NOT NULL DEFAULT '',
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS wiki_pages_category_idx ON wiki_pages (category_id);

-- Images du wiki (WebP, sans métadonnées), citées dans les pages par /api/wiki/images/<id>
CREATE TABLE IF NOT EXISTS wiki_images (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  data          BYTEA NOT NULL,
  mime_type     VARCHAR(40) NOT NULL DEFAULT 'image/webp',
  width         INTEGER,
  height        INTEGER,
  size_bytes    INTEGER NOT NULL,
  original_name VARCHAR(255),
  uploaded_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS wiki_revisions (
  id          SERIAL PRIMARY KEY,
  page_id     INTEGER NOT NULL REFERENCES wiki_pages(id) ON DELETE CASCADE,
  category_id INTEGER,
  title       VARCHAR(200) NOT NULL,
  content     TEXT NOT NULL,
  edited_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS wiki_revisions_page_idx ON wiki_revisions (page_id, created_at DESC);

-- Kanban des tâches de l'asso (remplace le Kanban Notion) : tous les membres validés
CREATE TABLE IF NOT EXISTS task_poles (
  id         SERIAL PRIMARY KEY,
  name       VARCHAR(40) NOT NULL,
  color      VARCHAR(7) NOT NULL DEFAULT '#99aab5',
  position   INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS task_poles_name_lower_idx ON task_poles (LOWER(name));
-- Pôles de départ, créés une seule fois (le bureau peut ensuite les modifier)
INSERT INTO task_poles (name, color, position)
SELECT * FROM (VALUES
  ('Bureau', '#ad1457', 1), ('Technique', '#1f8b4c', 2), ('Partenariats', '#c27c0e', 3),
  ('Communication', '#206694', 4), ('Événementiel', '#71368a', 5), ('Compétition', '#992d22', 6),
  ('Trésorerie', '#11806a', 7), ('RSI', '#546e7a', 8), ('Lyon', '#a84300', 9)
) AS v(name, color, position)
WHERE NOT EXISTS (SELECT 1 FROM task_poles);

CREATE TABLE IF NOT EXISTS tasks (
  id           SERIAL PRIMARY KEY,
  title        VARCHAR(300) NOT NULL,
  context      TEXT,
  status       VARCHAR(10) NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'doing', 'done')),
  priority     VARCHAR(10) NOT NULL DEFAULT 'medium' CHECK (priority IN ('high', 'medium', 'low')),
  pole_id      INTEGER REFERENCES task_poles(id) ON DELETE SET NULL,
  due_date     DATE,
  position     DOUBLE PRECISION NOT NULL DEFAULT 0,  -- ordre dans la colonne (glisser-déposer)
  completed_at TIMESTAMPTZ,
  notion_id    VARCHAR(64) UNIQUE,                   -- carte d'origine, pour un import sans doublon
  created_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS tasks_status_idx ON tasks (status, position);

-- Responsables : un membre de Périclès, ou un nom saisi à la main (personne sans compte)
CREATE TABLE IF NOT EXISTS task_assignees (
  id       SERIAL PRIMARY KEY,
  task_id  INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id  INTEGER REFERENCES users(id) ON DELETE CASCADE,
  name     VARCHAR(200),
  position INTEGER NOT NULL DEFAULT 0,
  CHECK ((user_id IS NULL) <> (name IS NULL))
);
CREATE INDEX IF NOT EXISTS task_assignees_task_idx ON task_assignees (task_id);
CREATE INDEX IF NOT EXISTS task_assignees_user_idx ON task_assignees (user_id);
CREATE UNIQUE INDEX IF NOT EXISTS task_assignees_user_unique ON task_assignees (task_id, user_id) WHERE user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS task_comments (
  id          SERIAL PRIMARY KEY,
  task_id     INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  author_name VARCHAR(200),  -- auteur d'origine quand il n'a pas de compte (import Notion)
  body        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS task_comments_task_idx ON task_comments (task_id, created_at);

-- Notifications par mail : préférence de chaque membre, et journal des envois (un par personne, type et jour)
ALTER TABLE users ADD COLUMN IF NOT EXISTS notify_task_reminders BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS notify_weekly_digest BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS notify_task_assigned BOOLEAN NOT NULL DEFAULT TRUE;
CREATE TABLE IF NOT EXISTS notification_log (
  id       SERIAL PRIMARY KEY,
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind     VARCHAR(40) NOT NULL,
  sent_on  DATE NOT NULL,
  sent_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, kind, sent_on)
);

-- Galerie photos : index du Drive partagé « ARECE – Photos » (synchronisé par le service gallery-worker).
-- Rien n'est jamais effacé quand un fichier disparaît du Drive : is_deleted passe à TRUE (les futurs tags restent).
CREATE TABLE IF NOT EXISTS gallery_albums (
  id                  SERIAL PRIMARY KEY,
  drive_folder_id     VARCHAR(128) NOT NULL UNIQUE,        -- dossier du Drive (ou le Drive lui-même : album « Non classé »)
  drive_parent_id     VARCHAR(128),                        -- dossier parent côté Drive, pour retrouver parent_id
  name                VARCHAR(500) NOT NULL,
  parent_id           INTEGER REFERENCES gallery_albums(id) ON DELETE SET NULL,
  cover_photo_id      INTEGER,                             -- couverture choisie à la main (plus tard)
  auto_cover_photo_id INTEGER,                             -- sinon : première photo par date
  photo_count         INTEGER NOT NULL DEFAULT 0,          -- photos de l'album lui-même
  total_photo_count   INTEGER NOT NULL DEFAULT 0,          -- photos de l'album et de ses sous-albums
  first_taken_at      TIMESTAMPTZ,                         -- période couverte (sous-albums compris)
  last_taken_at       TIMESTAMPTZ,
  is_deleted          BOOLEAN NOT NULL DEFAULT FALSE,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS gallery_albums_parent_idx ON gallery_albums (parent_id);

CREATE TABLE IF NOT EXISTS gallery_photos (
  id                       SERIAL PRIMARY KEY,
  drive_file_id            VARCHAR(128) NOT NULL UNIQUE,
  drive_parent_id          VARCHAR(128),
  album_id                 INTEGER REFERENCES gallery_albums(id) ON DELETE SET NULL,
  filename                 VARCHAR(500) NOT NULL,
  mime_type                VARCHAR(100) NOT NULL,
  size_bytes               BIGINT,
  md5_checksum             VARCHAR(64),
  width                    INTEGER,
  height                   INTEGER,
  taken_at                 TIMESTAMPTZ NOT NULL,           -- date EXIF, sinon date d'ajout au Drive
  drive_created_at         TIMESTAMPTZ,
  drive_modified_at        TIMESTAMPTZ,
  thumb_status             VARCHAR(10) NOT NULL DEFAULT 'pending' CHECK (thumb_status IN ('pending', 'ok', 'error')),
  thumb_error              TEXT,
  thumb_attempts           SMALLINT NOT NULL DEFAULT 0,
  thumbs_generated_for_md5 VARCHAR(64),
  is_deleted               BOOLEAN NOT NULL DEFAULT FALSE,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS gallery_photos_album_taken_idx ON gallery_photos (album_id, taken_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS gallery_photos_thumb_todo_idx ON gallery_photos (id) WHERE thumb_status <> 'ok' AND NOT is_deleted;

DO $$ BEGIN
  ALTER TABLE gallery_albums ADD CONSTRAINT gallery_albums_cover_fk
    FOREIGN KEY (cover_photo_id) REFERENCES gallery_photos(id) ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE gallery_albums ADD CONSTRAINT gallery_albums_auto_cover_fk
    FOREIGN KEY (auto_cover_photo_id) REFERENCES gallery_photos(id) ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Une seule ligne : où en est la synchronisation avec le Drive
CREATE TABLE IF NOT EXISTS gallery_sync_state (
  id                       SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  start_page_token         VARCHAR(255),
  last_full_sync_at        TIMESTAMPTZ,
  last_incremental_sync_at TIMESTAMPTZ,
  last_error               TEXT,
  last_error_at            TIMESTAMPTZ,
  stats                    JSONB NOT NULL DEFAULT '{}'::jsonb,
  running_since            TIMESTAMPTZ,
  sync_requested_at        TIMESTAMPTZ,
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO gallery_sync_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- Export quotidien du sponsoring vers Google Sheets : un enregistrement par export (automatique ou demandé)
CREATE TABLE IF NOT EXISTS sponsoring_exports (
  id            SERIAL PRIMARY KEY,
  trigger       VARCHAR(10) NOT NULL DEFAULT 'auto' CHECK (trigger IN ('auto', 'manual')),
  requested_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  export_date   DATE NOT NULL,                       -- jour de l'export (heure de Paris)
  started_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at   TIMESTAMPTZ,
  status        VARCHAR(10) NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'ok', 'error')),
  sponsor_count INTEGER,
  file_id       VARCHAR(200),
  archive_name  VARCHAR(200),
  error         TEXT
);
CREATE INDEX IF NOT EXISTS sponsoring_exports_recent_idx ON sponsoring_exports (started_at DESC);

-- Historique du sponsoring des saisons passées (S23…), reconstitué depuis le Drive, séparé du suivi en cours
CREATE TABLE IF NOT EXISTS sponsor_history_seasons (
  code       VARCHAR(10) PRIMARY KEY,            -- « S24 »
  label      VARCHAR(80) NOT NULL,               -- « Saison 24 »
  period     VARCHAR(20) NOT NULL,               -- « 2023-2024 »
  sources    JSONB NOT NULL DEFAULT '[]'::jsonb, -- [{ title, url }] fichiers du Drive
  notes      TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS sponsor_history (
  id                SERIAL PRIMARY KEY,
  season            VARCHAR(10) NOT NULL REFERENCES sponsor_history_seasons(code) ON DELETE CASCADE,
  name              VARCHAR(200) NOT NULL,
  status            VARCHAR(20) NOT NULL CHECK (status IN ('to_contact', 'contacted', 'negotiation', 'signed', 'declined')),
  tier              VARCHAR(40),
  contribution_type VARCHAR(20) CHECK (contribution_type IS NULL OR contribution_type IN ('money', 'material', 'service', 'mixed')),
  amount            NUMERIC(10, 2) CHECK (amount IS NULL OR amount >= 0),
  amount_details    TEXT,
  contacts          JSONB NOT NULL DEFAULT '[]'::jsonb, -- [{ name, role, email, phone }]
  counterparts      JSONB NOT NULL DEFAULT '[]'::jsonb, -- [« Logo sur la voiture », …]
  owner             VARCHAR(200),                        -- membre qui suivait le partenaire
  origin            VARCHAR(200),                        -- comment le contact a été trouvé
  first_contact     DATE,
  notes             TEXT,
  confidence        VARCHAR(10) NOT NULL DEFAULT 'suivi' CHECK (confidence IN ('document', 'suivi', 'deduit')),
  sources           JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS sponsor_history_season_name_idx ON sponsor_history (season, LOWER(name));

-- Accueil personnalisable : ordre et blocs masqués du tableau de bord ({ order: [...], hidden: [...] }, NULL = par défaut)
ALTER TABLE users ADD COLUMN IF NOT EXISTS dashboard_prefs JSONB;

-- Photos de profil (WebP carré 512 px, sans métadonnées) ; users.avatar_id = photo actuelle
CREATE TABLE IF NOT EXISTS user_avatars (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  data       BYTEA NOT NULL,
  size_bytes INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS user_avatars_user_idx ON user_avatars (user_id);
ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_id UUID REFERENCES user_avatars(id) ON DELETE SET NULL;

-- Dépendances entre tâches : task_id dépend de depends_on_id (à faire avant) ; boucles refusées par l'API
CREATE TABLE IF NOT EXISTS task_dependencies (
  task_id       INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  depends_on_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  created_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (task_id, depends_on_id),
  CHECK (task_id <> depends_on_id)
);
CREATE INDEX IF NOT EXISTS task_dependencies_depends_on_idx ON task_dependencies (depends_on_id);

-- Trésorerie (bureau seulement) : comptes bancaires, catégories, opérations saisies à la main ou par l'assistant IA
CREATE TABLE IF NOT EXISTS treasury_accounts (
  id               SERIAL PRIMARY KEY,
  name             VARCHAR(100) NOT NULL,
  bank             VARCHAR(100),
  opening_balance  NUMERIC(12,2) NOT NULL DEFAULT 0,   -- solde au début de la date de départ
  opening_date     DATE NOT NULL DEFAULT CURRENT_DATE,
  archived         BOOLEAN NOT NULL DEFAULT FALSE,
  position         INTEGER NOT NULL DEFAULT 0,
  created_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS treasury_categories (
  id         SERIAL PRIMARY KEY,
  name       VARCHAR(80) NOT NULL,
  kind       VARCHAR(4) NOT NULL DEFAULT 'both' CHECK (kind IN ('in', 'out', 'both')),  -- entrées, sorties ou les deux
  color      VARCHAR(7),
  position   INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS treasury_categories_name_idx ON treasury_categories (LOWER(name));
-- Catégories de départ, seulement la toute première fois (une catégorie supprimée ne revient pas)
INSERT INTO treasury_categories (name, kind, color, position)
SELECT v.name, v.kind, v.color, v.position
  FROM (VALUES
    ('Sponsoring', 'in', '#2fa35a', 1),
    ('Cotisations', 'in', '#4f8cff', 2),
    ('Subventions', 'in', '#7a5cff', 3),
    ('Dons', 'in', '#19a7a0', 4),
    ('Événements', 'both', '#d4a017', 5),
    ('Pièces et matériel', 'out', '#e8590c', 6),
    ('Outillage', 'out', '#b54708', 7),
    ('Compétitions', 'out', '#e03131', 8),
    ('Déplacements', 'out', '#c2255c', 9),
    ('Communication', 'out', '#9c36b5', 10),
    ('Logiciels et abonnements', 'out', '#5f3dc4', 11),
    ('Frais bancaires', 'out', '#868e96', 12),
    ('Divers', 'both', '#99aab5', 13)
  ) AS v(name, kind, color, position)
 WHERE NOT EXISTS (SELECT 1 FROM treasury_categories);

CREATE TABLE IF NOT EXISTS treasury_operations (
  id             SERIAL PRIMARY KEY,
  account_id     INTEGER NOT NULL REFERENCES treasury_accounts(id) ON DELETE RESTRICT,
  op_date        DATE NOT NULL,
  label          VARCHAR(300) NOT NULL,
  amount         NUMERIC(12,2) NOT NULL CHECK (amount <> 0),   -- positif = entrée, négatif = sortie
  category_id    INTEGER REFERENCES treasury_categories(id) ON DELETE SET NULL,
  pole_id        INTEGER REFERENCES task_poles(id) ON DELETE SET NULL,
  sponsor_id     INTEGER REFERENCES sponsors(id) ON DELETE SET NULL,
  transfer_group UUID,                  -- virement entre deux comptes : les deux opérations partagent ce code
  reconciled     BOOLEAN NOT NULL DEFAULT FALSE,               -- pointée : vue sur le relevé bancaire
  reconciled_at  TIMESTAMPTZ,
  reconciled_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  notes          TEXT,
  created_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS treasury_operations_account_idx ON treasury_operations (account_id, op_date);
CREATE INDEX IF NOT EXISTS treasury_operations_transfer_idx ON treasury_operations (transfer_group) WHERE transfer_group IS NOT NULL;

-- Journal des modifications de la trésorerie (qui a fait quoi, avant / après), jamais modifié
CREATE TABLE IF NOT EXISTS treasury_log (
  id          SERIAL PRIMARY KEY,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  via_mcp     BOOLEAN NOT NULL DEFAULT FALSE,
  action      VARCHAR(40) NOT NULL,      -- operation.create, operation.update, account.create…
  entity_id   INTEGER,
  summary     VARCHAR(400) NOT NULL,
  before      JSONB,
  after       JSONB,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS treasury_log_created_idx ON treasury_log (created_at DESC);

-- Commandes : demandes d'achat des membres, suivies jusqu'à la livraison (visibles par tous les membres)
CREATE TABLE IF NOT EXISTS purchase_orders (
  id                    SERIAL PRIMARY KEY,
  title                 VARCHAR(200) NOT NULL,          -- article ou objet de la commande
  supplier              VARCHAR(150),
  url                   TEXT,                           -- page produit ou panier
  quantity              INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  estimated_amount      NUMERIC(12,2) CHECK (estimated_amount >= 0),
  final_amount          NUMERIC(12,2) CHECK (final_amount >= 0),   -- montant réellement payé
  pole_id               INTEGER REFERENCES task_poles(id) ON DELETE SET NULL,
  needed_by             DATE,
  details               TEXT,
  status                VARCHAR(12) NOT NULL DEFAULT 'requested'
                          CHECK (status IN ('requested', 'pending', 'ordered', 'delivered', 'cancelled')),
  order_reference       VARCHAR(100),
  carrier               VARCHAR(20),
  tracking_number       VARCHAR(300),
  expected_delivery     DATE,
  ordered_at            TIMESTAMPTZ,
  delivered_at          TIMESTAMPTZ,
  requested_by          INTEGER REFERENCES users(id) ON DELETE SET NULL,
  treasury_operation_id INTEGER REFERENCES treasury_operations(id) ON DELETE SET NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS purchase_orders_status_idx ON purchase_orders (status, created_at DESC);

-- Fil de chaque commande : création, changements de statut (avec un mot facultatif), suivi du colis, modifications
CREATE TABLE IF NOT EXISTS purchase_order_events (
  id         SERIAL PRIMARY KEY,
  order_id   INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  via_mcp    BOOLEAN NOT NULL DEFAULT FALSE,
  kind       VARCHAR(20) NOT NULL,     -- created, status, tracking, edited, expense
  status     VARCHAR(12),
  note       VARCHAR(1000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS purchase_order_events_order_idx ON purchase_order_events (order_id, created_at);
ALTER TABLE users ADD COLUMN IF NOT EXISTS notify_orders BOOLEAN NOT NULL DEFAULT TRUE;

-- Notes de frais : déposées par les membres (connectés) ou par des personnes extérieures (formulaire public, avec
-- nom et mail) ; suivies par le bureau. L'IBAN n'est montré qu'au bureau et effacé 90 jours après remboursement ou refus.
CREATE SEQUENCE IF NOT EXISTS expense_report_number_seq;
CREATE TABLE IF NOT EXISTS expense_reports (
  id                    SERIAL PRIMARY KEY,
  reference             VARCHAR(20) NOT NULL UNIQUE,      -- NDF-2026-0042
  tracking_token        VARCHAR(64) NOT NULL UNIQUE,      -- lien de suivi envoyé par mail
  submitter_user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  submitter_name        VARCHAR(150) NOT NULL,
  submitter_email       VARCHAR(254) NOT NULL,
  is_external           BOOLEAN NOT NULL DEFAULT FALSE,
  title                 VARCHAR(200) NOT NULL,
  description           TEXT,
  expense_date          DATE NOT NULL,
  amount                NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  pole_id               INTEGER REFERENCES task_poles(id) ON DELETE SET NULL,
  iban                  VARCHAR(34),
  iban_holder           VARCHAR(150),
  iban_erased_at        TIMESTAMPTZ,
  status                VARCHAR(12) NOT NULL DEFAULT 'submitted'
                          CHECK (status IN ('submitted', 'reviewing', 'needs_info', 'approved', 'paid', 'rejected')),
  status_message        VARCHAR(1000),                    -- dernier message du bureau (motif de refus, pièce manquante…)
  decided_at            TIMESTAMPTZ,                      -- remboursée ou refusée
  submitter_ip          VARCHAR(64),
  treasury_operation_id INTEGER REFERENCES treasury_operations(id) ON DELETE SET NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS expense_reports_status_idx ON expense_reports (status, created_at DESC);
CREATE INDEX IF NOT EXISTS expense_reports_submitter_idx ON expense_reports (submitter_user_id);

CREATE TABLE IF NOT EXISTS expense_report_files (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id   INTEGER NOT NULL REFERENCES expense_reports(id) ON DELETE CASCADE,
  filename    VARCHAR(200) NOT NULL,
  mime        VARCHAR(40) NOT NULL,
  size        INTEGER NOT NULL,
  data        BYTEA NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS expense_report_files_report_idx ON expense_report_files (report_id);

CREATE TABLE IF NOT EXISTS expense_report_events (
  id          SERIAL PRIMARY KEY,
  report_id   INTEGER NOT NULL REFERENCES expense_reports(id) ON DELETE CASCADE,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  actor_name  VARCHAR(150),             -- demandeur externe (sans compte)
  kind        VARCHAR(20) NOT NULL,     -- submitted, status, completed, edited, expense, iban_erased
  status      VARCHAR(12),
  note        VARCHAR(1000),
  internal    BOOLEAN NOT NULL DEFAULT FALSE,   -- note interne au bureau (jamais montrée au demandeur)
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS expense_report_events_report_idx ON expense_report_events (report_id, created_at);
ALTER TABLE users ADD COLUMN IF NOT EXISTS notify_expenses BOOLEAN NOT NULL DEFAULT TRUE;

-- Export quotidien de la trésorerie et des notes de frais vers le Drive du bureau (journal des exports)
CREATE TABLE IF NOT EXISTS treasury_exports (
  id                SERIAL PRIMARY KEY,
  trigger           VARCHAR(10) NOT NULL DEFAULT 'auto' CHECK (trigger IN ('auto', 'manual')),
  requested_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  export_date       DATE NOT NULL,
  started_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at       TIMESTAMPTZ,
  status            VARCHAR(10) NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'ok', 'error')),
  treasury_file_id  VARCHAR(200),
  expenses_file_id  VARCHAR(200),
  operation_count   INTEGER,
  report_count      INTEGER,
  receipts_uploaded INTEGER,
  warning           TEXT,
  error             TEXT
);
CREATE INDEX IF NOT EXISTS treasury_exports_recent_idx ON treasury_exports (started_at DESC);
-- Justificatifs déjà copiés dans le Drive (une seule fois chacun), dossier Drive de chaque note
ALTER TABLE expense_report_files ADD COLUMN IF NOT EXISTS drive_file_id VARCHAR(200);
ALTER TABLE expense_reports ADD COLUMN IF NOT EXISTS drive_folder_id VARCHAR(200);
-- Justificatifs retirés du serveur 90 jours après la clôture de la note, une fois leur copie vérifiée dans le Drive
ALTER TABLE expense_report_files ALTER COLUMN data DROP NOT NULL;
ALTER TABLE expense_report_files ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;

-- Destinataires des mails « nouvelle commande » / « nouvelle note de frais » choisis par le bureau (vide = tout le bureau)
CREATE TABLE IF NOT EXISTS notification_recipients (
  topic      VARCHAR(20) NOT NULL CHECK (topic IN ('orders', 'expenses')),
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  added_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (topic, user_id)
);
`;

// Idempotente : exécutée au démarrage de l'API, et via `npm run migrate`
async function runMigrations() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // L'API et le service gallery-worker démarrent ensemble : une seule migration à la fois
    await client.query("SELECT pg_advisory_xact_lock(hashtext('arece_migrations'))");
    await client.query(SQL);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { runMigrations };

if (require.main === module) {
  runMigrations()
    .then(() => console.log('✅ Migration terminée'))
    .catch((err) => {
      console.error('❌ Échec de la migration', err);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
