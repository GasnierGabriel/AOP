try { process.loadEnvFile(); } catch {} // .env facultatif
const { Pool, types } = require('pg');

// Les colonnes DATE (OID 1082) sont renvoyées telles quelles ('2024-09-01')
// au lieu d'un objet Date, pour éviter les décalages de fuseau horaire.
types.setTypeParser(1082, (value) => value);

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 20,
});

pool.on('error', (err) => {
  console.error('Erreur inattendue du pool PostgreSQL', err);
});

const query = (text, params) => pool.query(text, params);

// Exécute fn(client) dans une transaction : COMMIT si tout passe, ROLLBACK sinon (l'erreur d'origine est relancée)
async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { query, pool, withTransaction };
