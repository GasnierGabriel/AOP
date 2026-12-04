try { process.loadEnvFile(); } catch {} // .env facultatif (dev hors Docker) : les variables déjà définies priment
require('express-async-errors');

const express = require('express');
const cors = require('cors');
const { pool } = require('./db');
const { runMigrations } = require('./migrations/init');
const authRoutes = require('./routes/auth');
const googleRoutes = require('./routes/google');
const annuaireRoutes = require('./routes/annuaire');
const avatarRoutes = require('./routes/avatars');
const sponsoringRoutes = require('./routes/sponsoring');
const wikiRoutes = require('./routes/wiki');
const taskRoutes = require('./routes/tasks');
const galleryRoutes = require('./routes/gallery');
const accueilRoutes = require('./routes/accueil');
const tresorerieRoutes = require('./routes/tresorerie');
const commandesRoutes = require('./routes/commandes');
const notesDeFraisRoutes = require('./routes/notesDeFrais');
const { startTreasuryExportScheduler } = require('./treasuryExport');
const { mountMcp, mcpApiRouter } = require('./mcp');
const { startNotificationScheduler } = require('./notifications/scheduler');
const { startSponsoringExportScheduler } = require('./sponsoringExport');

const PORT = Number(process.env.PORT) || 3000;
const app = express();
app.disable('x-powered-by'); // ne pas annoncer la technologie du serveur
// Derrière Caddy (et l'edge de la vitrine), sur réseau privé : on remonte X-Forwarded-For en ignorant les proxys aux
// adresses privées, pour obtenir l'IP réelle du visiteur (limites de débit). Un client ne peut pas l'usurper : le premier
// Caddy exposé à Internet remplace l'en-tête qu'il reçoit.
app.set('trust proxy', 'loopback, linklocal, uniquelocal');

// Serveur MCP et routes OAuth standard, avec leurs propres règles CORS et de lecture du corps
mountMcp(app);

app.use(cors({
  origin: (process.env.CORS_ORIGIN || 'http://localhost:3001').split(',').map((o) => o.trim()),
}));
// Notes de frais : justificatifs envoyés en base64 dans le corps (25 Mo au plus, soit ~34 Mo encodés)
app.use('/api/notes-de-frais', express.json({ limit: '36mb' }));
app.use(express.json({ limit: '512kb' })); // pages du wiki : jusqu'à 100 000 caractères

app.get('/api/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', db: 'ok' });
  } catch {
    res.status(503).json({ status: 'error', db: 'unreachable' });
  }
});

app.use('/api/auth/google', googleRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/annuaire', annuaireRoutes);
app.use('/api/avatars', avatarRoutes);
app.use('/api/sponsoring', sponsoringRoutes);
app.use('/api/wiki', wikiRoutes);
app.use('/api/tasks', taskRoutes);
app.use('/api/gallery', galleryRoutes);
app.use('/api/accueil', accueilRoutes);
app.use('/api/tresorerie', tresorerieRoutes);
app.use('/api/commandes', commandesRoutes);
app.use('/api/notes-de-frais', notesDeFraisRoutes);
app.use('/api/mcp', mcpApiRouter);

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Route introuvable' });
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'JSON invalide' });
  }
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Contenu trop volumineux' });
  }
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error(err); // une erreur de saisie (400) n'est pas une panne
  res.status(status).json({ error: status >= 500 ? 'Erreur interne du serveur' : err.message });
});

async function waitForDatabase(retries = 10, delayMs = 2000) {
  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      await pool.query('SELECT 1');
      console.log('✅ Connexion PostgreSQL OK');
      return;
    } catch (err) {
      console.warn(`⏳ PostgreSQL indisponible (tentative ${attempt}/${retries}) : ${err.message}`);
      if (attempt === retries) throw err;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

// Base prête et schéma à jour avant d'accepter des requêtes
waitForDatabase()
  .then(runMigrations)
  .then(() => {
    console.log('✅ Schéma de base à jour');
    app.listen(PORT, () => console.log(`🚀 API Périclès sur le port ${PORT}`));
    startNotificationScheduler();
    startSponsoringExportScheduler({ loadSponsors: sponsoringRoutes.loadAllSponsors });
    startTreasuryExportScheduler();
    // Notes de frais : IBAN effacés 90 jours après la clôture (vérifié toutes les 6 heures)
    setInterval(() => notesDeFraisRoutes.purgeExpiredIbans().catch((err) => console.error('Notes de frais : purge des IBAN', err)), 6 * 3600 * 1000).unref();
  })
  .catch((err) => {
    console.error('❌ Démarrage impossible (PostgreSQL ou migration)', err);
    process.exit(1);
  });
