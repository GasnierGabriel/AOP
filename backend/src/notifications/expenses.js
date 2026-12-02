// Mails des notes de frais : accusé de réception au demandeur (membre ou externe), nouvelle note ou note complétée →
// bureau, changement de statut → demandeur (avec le message du bureau). Les externes reçoivent toujours leurs mails ;
// les membres peuvent couper ceux qui les concernent (Informations de connexion → Notifications).
const { query } = require('../db');
const mailer = require('../mailer');
const { STATUS_LABEL, maskIban } = require('../expenses');
const { frDate } = require('./time');

const euro = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const trackingLink = (token) => `${mailer.PUBLIC_URL}/note-de-frais/suivi/${token}`;
const bureauLink = (id) => `${mailer.PUBLIC_URL}/notes-de-frais?note=${id}`;

const NEXT_STEP = {
  submitted: 'Le bureau va la vérifier ; tu recevras un mail à chaque étape.',
  reviewing: 'Le bureau vérifie ta note de frais.',
  needs_info: 'Il manque une information ou un justificatif : complète ta note depuis le lien ci-dessous.',
  approved: 'Elle est validée : le remboursement va être fait par virement.',
  paid: 'Le virement a été fait sur ton compte. Il peut mettre un ou deux jours à apparaître.',
  rejected: 'Elle n’a pas été acceptée.',
};

const summary = (r) => ({ item: `${r.reference} · ${r.title}`, note: `${euro.format(Number(r.amount))} · dépense du ${frDate(r.expense_date)}` });

function buildReceiptMail({ report, token }) {
  const firstName = String(report.submitter_name || '').split(' ')[0] || '';
  const { text, html } = mailer.layout({
    title: 'Note de frais bien reçue',
    paragraphs: [
      `Bonjour ${firstName},`,
      'L’ARECE a bien reçu ta note de frais :',
      summary(report),
      `Remboursement prévu sur le compte ${maskIban(report.iban)} (${report.iban_holder}).`,
      NEXT_STEP.submitted,
      'Garde ce mail : le lien ci-dessous te permet de suivre ta note de frais et de la compléter si besoin.',
    ],
    button: { label: 'Suivre ma note de frais', url: trackingLink(token) },
    footer: 'Mail envoyé par Périclès, l’outil de l’ARECE (Autonomous Racing ECE). Si tu n’es pas à l’origine de cette note de frais, réponds à ce mail.',
  });
  return { subject: `ARECE · Note de frais ${report.reference} reçue`, text, html };
}

function buildStatusMail({ report, token, note }) {
  const firstName = String(report.submitter_name || '').split(' ')[0] || '';
  const paragraphs = [`Bonjour ${firstName},`, `Ta note de frais est maintenant « ${STATUS_LABEL[report.status]} » :`, summary(report), NEXT_STEP[report.status]];
  if (note) paragraphs.push(`Message du bureau : ${note}`);
  const { text, html } = mailer.layout({
    title: `Note de frais ${STATUS_LABEL[report.status].toLowerCase()}`,
    paragraphs,
    button: token ? { label: report.status === 'needs_info' ? 'Compléter ma note de frais' : 'Voir ma note de frais', url: trackingLink(token) } : undefined,
    footer: 'Mail envoyé par Périclès, l’outil de l’ARECE, à chaque étape du traitement de ta note de frais.',
  });
  return { subject: `ARECE · Note de frais ${report.reference} : ${STATUS_LABEL[report.status].toLowerCase()}`, text, html };
}

function buildBureauMail({ recipient, report, completed, note }) {
  const firstName = String(recipient.full_name || '').split(' ')[0] || '';
  const who = `${report.submitter_name}${report.is_external ? ' (externe)' : ''}`;
  const paragraphs = [
    `Bonjour ${firstName},`,
    completed ? `${who} a complété sa note de frais :` : `${who} a déposé une note de frais :`,
    summary(report),
  ];
  if (note) paragraphs.push(`Message : ${note}`);
  const { text, html } = mailer.layout({
    title: completed ? 'Note de frais complétée' : 'Nouvelle note de frais',
    paragraphs,
    button: { label: 'Traiter la note de frais', url: bureauLink(report.id) },
    footer: 'Mail envoyé au bureau par Périclès. Pour ne plus le recevoir : Informations de connexion → Notifications par mail.',
  });
  return { subject: `Périclès · Note de frais ${report.reference} ${completed ? 'complétée' : 'à traiter'}`, text, html };
}

async function loadReport(id) {
  const { rows } = await query(
    `SELECT r.*, to_char(r.expense_date, 'YYYY-MM-DD') AS expense_date, u.notify_expenses AS submitter_notify, u.status AS submitter_status
       FROM expense_reports r LEFT JOIN users u ON u.id = r.submitter_user_id WHERE r.id = $1`,
    [id]
  );
  return rows[0] || null;
}

const enabled = () => mailer.isEnabled() && process.env.EXPENSE_NOTIFICATIONS !== 'off';

async function notifyBureau(report, { completed = false, note = null, exceptUserId = null } = {}) {
  const { rows } = await query(
    `SELECT id, email, full_name FROM users WHERE is_bureau AND status <> 'prospect' AND notify_expenses AND id <> $1`,
    [exceptUserId || 0]
  );
  for (const recipient of rows) {
    try {
      await mailer.sendMail({ to: recipient.email, ...buildBureauMail({ recipient, report, completed, note }) });
    } catch (err) {
      console.error(`📧 Note de frais ${report.reference} : échec de l'envoi au bureau (${recipient.email}) : ${err.message}`);
    }
  }
}

/** Nouvelle note : accusé de réception au demandeur (toujours) puis mail au bureau. */
async function notifySubmitted(id, token, exceptUserId) {
  if (!enabled()) return;
  const report = await loadReport(id);
  if (!report) return;
  await mailer.sendMail({ to: report.submitter_email, ...buildReceiptMail({ report, token }) });
  await notifyBureau(report, { exceptUserId });
}

/** Changement de statut par le bureau → demandeur (les membres peuvent couper ce mail, pas les externes). */
async function notifyStatus(id, token, note) {
  if (!enabled()) return;
  const report = await loadReport(id);
  if (!report) return;
  if (report.submitter_user_id && report.submitter_notify === false) return;
  await mailer.sendMail({ to: report.submitter_email, ...buildStatusMail({ report, token, note }) });
}

/** Note complétée par le demandeur → bureau. */
async function notifyCompleted(id, note, exceptUserId) {
  if (!enabled()) return;
  const report = await loadReport(id);
  if (report) await notifyBureau(report, { completed: true, note, exceptUserId });
}

const later = (promise, label) => promise.catch((err) => console.error(`📧 ${label} : échec`, err));

module.exports = {
  buildReceiptMail,
  buildStatusMail,
  buildBureauMail,
  notifySubmittedLater: (id, token, exceptUserId) => later(notifySubmitted(id, token, exceptUserId), 'Note de frais reçue'),
  notifyStatusLater: (id, token, note) => later(notifyStatus(id, token, note), 'Statut de note de frais'),
  notifyCompletedLater: (id, note, exceptUserId) => later(notifyCompleted(id, note, exceptUserId), 'Note de frais complétée'),
};
