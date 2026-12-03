// Export du sponsoring vers Google Sheets : un fichier « à jour » (même lien chaque jour) réécrit par l'API Sheets,
// puis une copie datée dans un sous-dossier d'archives (les plus anciennes mises à la corbeille, donc récupérables).
const config = require('./config');
const { buildTabs } = require('./sheet');

const SCOPES = ['https://www.googleapis.com/auth/drive', 'https://www.googleapis.com/auth/spreadsheets'];
const SHEET_MIME = 'application/vnd.google-apps.spreadsheet';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const DEFAULT_TABS = new Set(['Sheet1', 'Feuille 1', 'Feuille1']); // onglet vide créé avec le fichier
const RETRY_STATUSES = new Set([429, 500, 502, 503, 504]);
const RATE_LIMIT_REASONS = new Set(['rateLimitExceeded', 'userRateLimitExceeded', 'backendError']);
const NAVY = { red: 0, green: 0.125, blue: 0.396 };

class ExportError extends Error {}

let googleAuth = null;
async function serviceAccountToken() {
  if (!googleAuth) {
    const { GoogleAuth } = require('google-auth-library');
    googleAuth = new GoogleAuth({ scopes: SCOPES });
  }
  const client = await googleAuth.getClient();
  const { token } = await client.getAccessToken();
  if (!token) throw new ExportError('Aucun jeton Google obtenu (clé du compte de service ?)');
  return token;
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const quote = (value) => `'${String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const sheetRange = (title) => `'${title.replace(/'/g, "''")}'`;

// Client des API Google (Drive v3, Sheets v4) avec reprise sur limite de débit et erreurs serveur
function createGoogleClient({ fetchImpl = (...args) => fetch(...args), getToken = serviceAccountToken, sleep = defaultSleep, maxAttempts = 5 } = {}) {
  // raw : { data: Buffer, contentType } pour envoyer un fichier (téléversement) au lieu de JSON
  return async function call(method, url, { params = {}, body, raw } = {}) {
    const target = new URL(url);
    for (const [key, value] of Object.entries(params)) if (value !== undefined) target.searchParams.set(key, String(value));
    for (let attempt = 1; ; attempt += 1) {
      let res;
      try {
        res = await fetchImpl(target, {
          method,
          headers: {
            Authorization: `Bearer ${await getToken()}`,
            ...(raw ? { 'Content-Type': raw.contentType } : body !== undefined && { 'Content-Type': 'application/json' }),
          },
          body: raw ? raw.data : body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(60000),
        });
      } catch (err) {
        if (err instanceof ExportError || attempt >= maxAttempts) throw new ExportError(`Google injoignable : ${err.message}`);
        await sleep(1000 * 2 ** attempt);
        continue;
      }
      if (res.ok) return res.status === 204 ? null : res.json();
      const data = await res.json().catch(() => ({}));
      const reason = data?.error?.errors?.[0]?.reason || data?.error?.status;
      if ((RETRY_STATUSES.has(res.status) || (res.status === 403 && RATE_LIMIT_REASONS.has(reason))) && attempt < maxAttempts) {
        await sleep(1000 * 2 ** attempt);
        continue;
      }
      throw new ExportError(`Google ${res.status} : ${data?.error?.message || res.statusText}`);
    }
  };
}

// Fichier exporté : nom du Google Sheets « à jour », dossier et préfixe des copies datées, durée de conservation
const SPONSORING_TARGET = {
  fileName: config.FILE_NAME,
  archiveFolderName: config.ARCHIVE_FOLDER_NAME,
  archivePrefix: config.ARCHIVE_PREFIX,
  archiveDays: config.ARCHIVE_DAYS,
  folderSetting: 'SPONSORING_EXPORT_FOLDER_ID',
};

function createExporter({
  call = createGoogleClient(),
  driveUrl = config.DRIVE_API_URL,
  sheetsUrl = config.SHEETS_API_URL,
  uploadUrl = config.DRIVE_API_URL.replace('/drive/v3', '/upload/drive/v3'),
  target = SPONSORING_TARGET,
} = {}) {
  const inSharedDrive = { supportsAllDrives: 'true' };

  async function findChild(folderId, name, mimeType) {
    const { files } = await call('GET', `${driveUrl}/files`, {
      params: {
        q: `${quote(folderId)} in parents and name = ${quote(name)} and mimeType = ${quote(mimeType)} and trashed = false`,
        fields: 'files(id,name,createdTime)',
        corpora: 'allDrives',
        includeItemsFromAllDrives: 'true',
        ...inSharedDrive,
      },
    });
    return files[0] || null;
  }

  async function findOrCreate(folderId, name, mimeType) {
    const found = await findChild(folderId, name, mimeType);
    if (found) return { id: found.id, created: false };
    const file = await call('POST', `${driveUrl}/files`, { params: { ...inSharedDrive, fields: 'id' }, body: { name, mimeType, parents: [folderId] } });
    return { id: file.id, created: true };
  }

  const trash = (id) => call('PATCH', `${driveUrl}/files/${encodeURIComponent(id)}`, { params: { ...inSharedDrive, fields: 'id' }, body: { trashed: true } });
  // Mise à la corbeille sans bloquer l'export : un « Contributeur » du Drive partagé n'en a pas le droit
  // (il faut « Gestionnaire de contenu ») ; les anciennes copies restent alors en place
  const tryTrash = async (id) => {
    try {
      await trash(id);
      return true;
    } catch (err) {
      if (!(err instanceof ExportError)) throw err;
      return false;
    }
  };

  /** Fichier (Buffer) envoyé dans un dossier du Drive ; renvoie son id. */
  async function upload(folderId, { name, mime, data }) {
    const boundary = `pericles-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    const meta = JSON.stringify({ name, parents: [folderId] });
    const multipart = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`),
      data,
      Buffer.from(`\r\n--${boundary}--`),
    ]);
    const file = await call('POST', `${uploadUrl}/files`, {
      params: { uploadType: 'multipart', ...inSharedDrive, fields: 'id' },
      raw: { data: multipart, contentType: `multipart/related; boundary=${boundary}` },
    });
    return file.id;
  }

  // Onglets attendus présents (créés au besoin), onglet vide d'origine retiré ; renvoie { titre: sheetId }
  async function ensureTabs(spreadsheetId, titles) {
    const base = `${sheetsUrl}/${encodeURIComponent(spreadsheetId)}`;
    const read = async () => (await call('GET', base, { params: { fields: 'sheets.properties(sheetId,title)' } })).sheets.map((s) => s.properties);
    let sheets = await read();
    const missing = titles.filter((t) => !sheets.some((s) => s.title === t));
    const requests = [
      { updateSpreadsheetProperties: { properties: { locale: 'fr_FR', timeZone: 'Europe/Paris' }, fields: 'locale,timeZone' } },
      ...missing.map((title) => ({ addSheet: { properties: { title, index: titles.indexOf(title) } } })),
    ];
    await call('POST', `${base}:batchUpdate`, { body: { requests } });
    sheets = await read();
    const leftovers = sheets.filter((s) => DEFAULT_TABS.has(s.title) && !titles.includes(s.title));
    if (leftovers.length) {
      await call('POST', `${base}:batchUpdate`, { body: { requests: leftovers.map((s) => ({ deleteSheet: { sheetId: s.sheetId } })) } });
    }
    return Object.fromEntries(sheets.filter((s) => titles.includes(s.title)).map((s) => [s.title, s.sheetId]));
  }

  function formatRequests(tab, sheetId) {
    const cols = tab.headers.length;
    const rows = tab.rows.length + 1;
    const requests = [
      { updateSheetProperties: { properties: { sheetId, gridProperties: { frozenRowCount: 1 } }, fields: 'gridProperties.frozenRowCount' } },
      {
        repeatCell: {
          range: { sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: cols },
          cell: { userEnteredFormat: { backgroundColor: NAVY, textFormat: { bold: true, foregroundColor: { red: 1, green: 1, blue: 1 } } } },
          fields: 'userEnteredFormat(backgroundColor,textFormat)',
        },
      },
      ...tab.money.map((col) => ({
        repeatCell: {
          range: { sheetId, startRowIndex: 1, startColumnIndex: col, endColumnIndex: col + 1 },
          cell: { userEnteredFormat: { numberFormat: { type: 'CURRENCY', pattern: tab.cents ? '#,##0.00 "€"' : '#,##0 "€"' } } },
          fields: 'userEnteredFormat.numberFormat',
        },
      })),
      { autoResizeDimensions: { dimensions: { sheetId, dimension: 'COLUMNS', startIndex: 0, endIndex: cols } } },
      // Textes longs (notes, détails) : colonne de largeur fixe, retour à la ligne
      ...tab.wide.flatMap((col) => [
        { updateDimensionProperties: { range: { sheetId, dimension: 'COLUMNS', startIndex: col, endIndex: col + 1 }, properties: { pixelSize: 320 }, fields: 'pixelSize' } },
        {
          repeatCell: {
            range: { sheetId, startRowIndex: 1, startColumnIndex: col, endColumnIndex: col + 1 },
            cell: { userEnteredFormat: { wrapStrategy: 'WRAP', verticalAlignment: 'TOP' } },
            fields: 'userEnteredFormat(wrapStrategy,verticalAlignment)',
          },
        },
      ]),
    ];
    if (tab.filter) {
      requests.push({ setBasicFilter: { filter: { range: { sheetId, startRowIndex: 0, endRowIndex: Math.max(rows, 2), startColumnIndex: 0, endColumnIndex: cols } } } });
    }
    return requests;
  }

  // Réécrit le contenu du fichier « à jour »
  async function writeSpreadsheet(spreadsheetId, tabs) {
    const base = `${sheetsUrl}/${encodeURIComponent(spreadsheetId)}`;
    const ids = await ensureTabs(spreadsheetId, tabs.map((t) => t.title));
    await call('POST', `${base}/values:batchClear`, { body: { ranges: tabs.map((t) => sheetRange(t.title)) } });
    await call('POST', `${base}/values:batchUpdate`, {
      // RAW : un texte commençant par « = » reste un texte (jamais une formule)
      body: { valueInputOption: 'RAW', data: tabs.map((t) => ({ range: `${sheetRange(t.title)}!A1`, values: [t.headers, ...t.rows] })) },
    });
    await call('POST', `${base}:batchUpdate`, { body: { requests: tabs.flatMap((t) => formatRequests(t, ids[t.title])) } });
  }

  // Copie datée du jour (remplace celle d'un export précédent du même jour), archives trop anciennes à la corbeille
  async function archive(spreadsheetId, { folderId, today, cutoffIso }) {
    const archives = await findOrCreate(folderId, target.archiveFolderName, FOLDER_MIME);
    const name = `${target.archivePrefix}${today}`;
    const sameDay = await findChild(archives.id, name, SHEET_MIME);
    if (sameDay) await tryTrash(sameDay.id);
    await call('POST', `${driveUrl}/files/${encodeURIComponent(spreadsheetId)}/copy`, { params: { ...inSharedDrive, fields: 'id' }, body: { name, parents: [archives.id] } });

    const { files } = await call('GET', `${driveUrl}/files`, {
      params: {
        q: `${quote(archives.id)} in parents and mimeType = ${quote(SHEET_MIME)} and trashed = false and createdTime < ${quote(cutoffIso)}`,
        fields: 'files(id,name)',
        corpora: 'allDrives',
        includeItemsFromAllDrives: 'true',
        ...inSharedDrive,
      },
    });
    const old = files.filter((f) => f.name.startsWith(target.archivePrefix));
    let trashed = 0;
    for (const f of old) if (await tryTrash(f.id)) trashed += 1;
    return { archiveName: name, archivesFolderId: archives.id, trashed, notTrashed: old.length - trashed };
  }

  /**
   * Export complet. sponsors : liste au format de l'API. now : date de l'export.
   * Renvoie { fileId, created, archiveName, trashed }.
   */
  const parisDay = (now) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(now);
  const label = (now) => now.toLocaleString('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'long', timeStyle: 'short' });

  /** Écrit des onglets déjà construits dans le fichier « à jour » de target, puis en garde une copie datée. */
  async function runTabs(tabs, { folderId, now = new Date() } = {}) {
    if (!folderId) throw new ExportError(`Dossier du Drive non configuré (${target.folderSetting})`);
    const file = await findOrCreate(folderId, target.fileName, SHEET_MIME);
    await writeSpreadsheet(file.id, tabs);
    const cutoffIso = new Date(now.getTime() - target.archiveDays * 86400000).toISOString();
    const archived = await archive(file.id, { folderId, today: parisDay(now), cutoffIso });
    return { fileId: file.id, created: file.created, ...archived };
  }

  /** Export du sponsoring. sponsors : liste au format de l'API. */
  async function run(sponsors, { folderId = config.FOLDER_ID, now = new Date(), sourceUrl } = {}) {
    if (!folderId) throw new ExportError('Dossier du Drive non configuré (SPONSORING_EXPORT_FOLDER_ID)');
    const tabs = buildTabs(sponsors, { today: parisDay(now), updatedLabel: label(now), sourceUrl });
    return runTabs(tabs, { folderId, now });
  }

  const ensureFolder = async (parentId, name) => (await findOrCreate(parentId, name, FOLDER_MIME)).id;

  /** Fichier du Drive : { exists, size } (exists = false s'il est introuvable ou à la corbeille). */
  async function fileInfo(fileId) {
    try {
      const f = await call('GET', `${driveUrl}/files/${encodeURIComponent(fileId)}`, { params: { ...inSharedDrive, fields: 'id,trashed,size' } });
      return { exists: !f.trashed, size: f.size === undefined ? null : Number(f.size) };
    } catch (err) {
      if (err instanceof ExportError && /Google 404/.test(err.message)) return { exists: false, size: null };
      throw err;
    }
  }

  return { run, runTabs, upload, ensureFolder, fileInfo, parisDay, label };
}

module.exports = { ExportError, createGoogleClient, createExporter, SPONSORING_TARGET };
