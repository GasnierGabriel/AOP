// Export quotidien du sponsoring vers un Google Sheets du Drive partagé (variables d'environnement).
// Désactivé tant que SPONSORING_EXPORT_FOLDER_ID est vide. Identifiants : le compte de service de Périclès
// (GOOGLE_APPLICATION_CREDENTIALS, le même que la galerie), membre « Gestionnaire de contenu » du dossier.
const FOLDER_ID = (process.env.SPONSORING_EXPORT_FOLDER_ID || '').trim();
const HOUR = Number(process.env.SPONSORING_EXPORT_HOUR ?? 6); // heure de Paris
const ARCHIVE_DAYS = Math.max(1, Number(process.env.SPONSORING_EXPORT_ARCHIVE_DAYS) || 90);
const MAX_AUTO_ATTEMPTS = 3; // essais automatiques par jour en cas d'erreur (Google indisponible…)

const FILE_NAME = 'Sponsoring – export Périclès (à jour)';
const ARCHIVE_FOLDER_NAME = 'Archives export Périclès';
const ARCHIVE_PREFIX = 'Sponsoring – export '; // + date du jour : « Sponsoring – export 2026-12-01 »

// Adresses des API Google : changées uniquement par les tests
const DRIVE_API_URL = (process.env.SPONSORING_EXPORT_DRIVE_URL || 'https://www.googleapis.com/drive/v3').replace(/\/+$/, '');
const SHEETS_API_URL = (process.env.SPONSORING_EXPORT_SHEETS_URL || 'https://sheets.googleapis.com/v4/spreadsheets').replace(/\/+$/, '');

const isEnabled = () => Boolean(FOLDER_ID) && process.env.SPONSORING_EXPORT !== 'off';
const folderUrl = (id) => `https://drive.google.com/drive/folders/${encodeURIComponent(id)}`;
const sheetUrl = (id) => `https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}/edit`;

module.exports = {
  FOLDER_ID,
  HOUR,
  ARCHIVE_DAYS,
  MAX_AUTO_ATTEMPTS,
  FILE_NAME,
  ARCHIVE_FOLDER_NAME,
  ARCHIVE_PREFIX,
  DRIVE_API_URL,
  SHEETS_API_URL,
  isEnabled,
  folderUrl,
  sheetUrl,
};
