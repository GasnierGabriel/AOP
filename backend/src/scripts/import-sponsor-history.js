// Importe l'historique du sponsoring (saisons passées) depuis un fichier JSON. Idempotent : relancer met à jour les fiches.
// Usage dans le conteneur : node src/scripts/import-sponsor-history.js /chemin/sponsor_history.json
try { process.loadEnvFile(); } catch {} // .env facultatif
const fs = require('fs');
const { pool } = require('../db');
const { importHistory } = require('../sponsorHistory');

const file = process.argv[2];
if (!file) {
  console.error('Usage : node src/scripts/import-sponsor-history.js <fichier.json>');
  process.exit(1);
}

importHistory(JSON.parse(fs.readFileSync(file, 'utf8')))
  .then((r) => console.log(`✅ Historique importé : ${r.seasons} saison(s), ${r.inserted} fiche(s) ajoutée(s), ${r.updated} mise(s) à jour`))
  .catch((err) => {
    console.error(`❌ Import impossible : ${err.message}`);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
