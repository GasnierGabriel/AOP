#!/usr/bin/env bash
# Sauvegarde quotidienne de la base (cron), conservation 14 jours
set -euo pipefail

cd "$(dirname "$0")/.."
BACKUP_DIR="${BACKUP_DIR:-$HOME/backups}"
mkdir -p "$BACKUP_DIR"

FILE="$BACKUP_DIR/arece_db-$(date +%Y%m%d-%H%M%S).sql.gz"
docker compose -f docker-compose.prod.yml exec -T postgres pg_dump -U arece -d arece_db | gzip > "$FILE"
find "$BACKUP_DIR" -name 'arece_db-*.sql.gz' -mtime +14 -delete

echo "Sauvegarde OK : $FILE"

# Copie chiffrée (AES-256, phrase secrète gardée hors du dépôt) dans le Drive du bureau : BACKUP_DRIVE_FOLDER_ID dans .env.
# Sans phrase secrète : rien. Un échec n'interrompt ni la sauvegarde locale ni un déploiement.
PASS="${BACKUP_PASSPHRASE_FILE:-$HOME/.pericles-backup-passphrase}"
if [ -f "$PASS" ]; then
  gpg --batch --yes --quiet --pinentry-mode loopback --symmetric --cipher-algo AES256 --passphrase-file "$PASS" -o - "$FILE" |
    docker compose -f docker-compose.prod.yml exec -T backend node src/scripts/backup-to-drive.js "$(basename "$FILE").gpg" ||
    echo "Copie Drive : ECHEC (sauvegarde locale OK)"
fi
