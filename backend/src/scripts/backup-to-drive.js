// Copie chiffrée de la sauvegarde de la base vers le Drive du bureau (appelé par deploy/backup.sh).
// Lit le fichier .sql.gz.gpg sur l'entrée standard, le dépose dans BACKUP_DRIVE_FOLDER_ID, puis met à la corbeille
// les copies hors rétention : 30 derniers jours, plus celles du 1er du mois gardées un an.
const { createGoogleClient, createExporter } = require('../sponsoringExport/exporter');
const { DRIVE_API_URL } = require('../sponsoringExport/config');

const FOLDER_ID = (process.env.BACKUP_DRIVE_FOLDER_ID || '').trim();
const NAME_RE = /^arece_db-(\d{4})(\d{2})(\d{2})-\d{6}\.sql\.gz\.gpg$/;

// Copie à garder ? (âge d'après la date du nom ; un nom inconnu n'est jamais touché)
function keep(name, now = new Date()) {
  const m = NAME_RE.exec(name);
  if (!m) return true;
  const ageDays = (now - Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) / 86400000;
  return ageDays < 31 || (m[3] === '01' && ageDays < 366);
}

async function main(name) {
  if (!FOLDER_ID) return console.log('Copie Drive : désactivée (BACKUP_DRIVE_FOLDER_ID vide)');
  if (!NAME_RE.test(name || '')) throw new Error(`nom de sauvegarde inattendu : ${name}`);
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const data = Buffer.concat(chunks);
  if (data.length < 1024) throw new Error(`fichier chiffré de ${data.length} octets : rien envoyé`);

  await createExporter().upload(FOLDER_ID, { name, mime: 'application/pgp-encrypted', data });

  const call = createGoogleClient();
  const inSharedDrive = { supportsAllDrives: 'true' };
  const { files } = await call('GET', `${DRIVE_API_URL}/files`, {
    params: { q: `'${FOLDER_ID}' in parents and trashed = false`, fields: 'files(id,name)', pageSize: 1000, corpora: 'allDrives', includeItemsFromAllDrives: 'true', ...inSharedDrive },
  });
  const old = files.filter((f) => !keep(f.name));
  for (const f of old) {
    await call('PATCH', `${DRIVE_API_URL}/files/${encodeURIComponent(f.id)}`, { params: { ...inSharedDrive, fields: 'id' }, body: { trashed: true } });
  }
  console.log(`Copie Drive OK : ${name} (${Math.round(data.length / 1024)} Ko) ; ${old.length} ancienne(s) mise(s) à la corbeille`);
}

if (require.main === module) {
  main(process.argv[2]).catch((err) => {
    console.error(`Copie Drive : ECHEC (${err.message})`);
    process.exit(1);
  });
}

module.exports = { keep };
