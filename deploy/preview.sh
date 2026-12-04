#!/usr/bin/env bash
# Préproduction sur le serveur : copier ce script et une archive du code (git archive -o preview.tgz HEAD) dans /tmp,
#   puis bash /tmp/preview.sh → site sur 127.0.0.1:8081 (tunnel SSH) ; tests HTTP : bash ~/arece-preview/deploy/tests/<module>.sh
# Suppression : docker compose -p arece-preview -f ~/arece-preview/docker-compose.preview.yml down -v
# Preview sur une COPIE de la base de prod (aucun mail réel : SMTP désactivé dans la preview).
set -e
echo "--- sauvegarde fraîche de la prod (lecture seule)"
cd ~/arece && ./deploy/backup.sh
DUMP=$(ls -t ~/backups/arece_db-*.sql.gz | head -1)

docker compose -p arece-preview down -v >/dev/null 2>&1 || true
rm -rf ~/arece-preview && mkdir ~/arece-preview && tar -xzf /tmp/preview.tgz -C ~/arece-preview && rm /tmp/preview.tgz
cd ~/arece-preview
# Compose de prod sans le réseau de l'edge (sinon la vitrine enverrait une partie du trafic de prod vers la preview),
# avec le site sur 127.0.0.1:8081 seulement
python3 - <<'PYC'
NL = chr(10)
s = NL.join(l for l in open('docker-compose.prod.yml', encoding='utf8').read().split(NL) if l.strip() != '- arece_public')
i = s.find(NL + 'networks:' + NL)
if i >= 0:
    s = s[: i + 1]
caddy = '    volumes:' + NL + '      - caddy_data:/data'
s = s.replace(caddy, '    ports:' + NL + '      - "127.0.0.1:8081:80"' + NL + caddy, 1)
open('docker-compose.preview.yml', 'w', encoding='utf8').write(s)
PYC
grep -qE '^ *(- arece_public|name: arece_public|arece_public:)' docker-compose.preview.yml && { echo "ECHEC : arece_public dans la preview"; exit 1; }
grep -q '127.0.0.1:8081:80' docker-compose.preview.yml || { echo "ECHEC : port de preview absent"; exit 1; }
# Miniatures de la galerie : celles de la prod, en lecture seule (fichier à part, jamais passé à « down -v »)
cat > docker-compose.thumbs.yml <<'YML'
services:
  backend:
    volumes:
      - prod_thumbs:/data/gallery/thumbs:ro
volumes:
  prod_thumbs:
    external: true
    name: arece_gallery_thumbs
YML
mkdir -p secrets && chmod 700 secrets
printf "SITE_ADDRESS=:80\nPUBLIC_URL=http://localhost:8081\nPOSTGRES_PASSWORD=%s\nJWT_SECRET=%s\n" $(openssl rand -hex 16) $(openssl rand -hex 32) > .env
C="docker compose -p arece-preview -f docker-compose.preview.yml"
CT="$C -f docker-compose.thumbs.yml"
P="$C exec -T postgres psql -v ON_ERROR_STOP=1 -q -U arece -d arece_db"
Q="$C exec -T postgres psql -U arece -d arece_db -tAc"

echo "--- base de preview restaurée depuis $DUMP"
$C down -v >/dev/null 2>&1 || true
$C up -d postgres >/dev/null 2>&1
until $C exec -T postgres pg_isready -U arece -d arece_db >/dev/null 2>&1 </dev/null; do sleep 1; done
sleep 2
gunzip -c "$DUMP" | $P >/dev/null
# Empreinte des données existantes, limitée aux colonnes présentes AVANT la migration (une nouvelle colonne avec
# valeur par défaut ne fausse pas la comparaison) : la requête est générée maintenant puis réutilisée après
FP=$($Q 'SELECT '"'"'SELECT string_agg(t || '"'"''"'"'='"'"''"'"' || n, '"'"''"'"' '"'"''"'"' ORDER BY t) FROM ('"'"' || string_agg(format(   '"'"'SELECT %L t, md5(string_agg(COALESCE((SELECT jsonb_object_agg(e.k, e.v) FROM jsonb_each(jsonb_strip_nulls(to_jsonb(x))) AS e(k, v) WHERE e.k = ANY(%L::text[])), '"'"''"'"'{}'"'"''"'"'::jsonb)::text, '"'"''"'"'|'"'"''"'"' ORDER BY id)) n FROM %I x'"'"',   tname, cols, tname), '"'"' UNION ALL '"'"') || '"'"') s'"'"' FROM (SELECT table_name::text AS tname, array_agg(column_name::text ORDER BY column_name) AS cols         FROM information_schema.columns        WHERE table_schema = '"'"'public'"'"' AND table_name IN ('"'"'users'"'"', '"'"'sponsors'"'"', '"'"'tasks'"'"', '"'"'wiki_pages'"'"')        GROUP BY table_name) c;' </dev/null)
BEFORE=$($Q "$FP" </dev/null)

echo "--- build (Node 22) + migration"
if ! $CT up -d --build > /tmp/preview-build.log 2>&1; then echo "ECHEC DU BUILD"; tail -40 /tmp/preview-build.log; exit 1; fi
grep -E "web  Built|backend  Built" /tmp/preview-build.log || true
sleep 8
$C logs --tail 4 backend
[ "$BEFORE" = "$($Q "$FP" </dev/null)" ] && echo "donnees existantes : IDENTIQUES" || echo "donnees existantes : DIFFERENTES !"
echo "node : $($C exec -T backend node -v </dev/null) ; SDK MCP : $($C exec -T backend node -e "console.log(require('@modelcontextprotocol/sdk/package.json').version)" </dev/null)"
echo "PREVIEW PRETE"
