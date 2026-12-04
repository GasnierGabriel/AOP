#!/usr/bin/env bash
# Notes de frais, sur la PREVIEW : dépôt externe et membre, suivi par lien, droits, statuts, IBAN, justificatifs, purge
cd ~/arece-preview
C="docker compose -p arece-preview -f docker-compose.preview.yml"
sql() { $C exec -T postgres psql -U arece -d arece_db -tAc "$1" </dev/null; }
H=http://localhost:8081/api/notes-de-frais
IBAN='FR76 3000 6000 0112 3456 7890 189'

echo "--- tests automatiques"
$C exec -T backend npm test 2>&1 </dev/null | grep -E "^# (tests|pass|fail)|^not ok|ℹ (tests|pass|fail)"

B=$(sql "SELECT id FROM users WHERE is_bureau AND status <> 'prospect' ORDER BY id LIMIT 1")
M=$(sql "SELECT id FROM users WHERE status='active' AND NOT is_bureau ORDER BY id LIMIT 1")
M2=$(sql "SELECT id FROM users WHERE status='active' AND NOT is_bureau ORDER BY id OFFSET 1 LIMIT 1")
jwt() { $C exec -T backend node -e "require('./src/auth').issueToken($1).then(t=>{console.log(t);process.exit(0)})" </dev/null; }
JB=$(jwt $B); JM=$(jwt $M); JM2=$(jwt $M2)
j() { python3 -c "import sys,json;d=json.load(sys.stdin);print(json.dumps($1, ensure_ascii=False))"; }

# Justificatifs de test : un PDF minimal et une photo JPEG avec des données EXIF/GPS
mkdir -p /tmp/ndf && rm -f /tmp/ndf/*
printf '%%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%%%EOF\n' > /tmp/ndf/ticket.pdf
$C exec -T backend node -e "require('sharp')({create:{width:3000,height:2000,channels:3,background:'#c00'}}).jpeg().withExif({IFD0:{Make:'Apple',Model:'iPhone 15'}}).toBuffer().then(b=>process.stdout.write(b.toString('base64')))" </dev/null > /tmp/ndf/photo.b64
PDF64=$(base64 -w0 /tmp/ndf/ticket.pdf); JPG64=$(cat /tmp/ndf/photo.b64)
body() { # $1 : champs supplémentaires JSON (sans accolades)
  python3 - "$1" <<PY
import json,sys
extra = json.loads('{' + sys.argv[1] + '}') if sys.argv[1] else {}
b = {"title":"ZZ Péage Silverstone","expenseDate":"2026-11-20","amount":"42,50","iban":"$IBAN","ibanHolder":"Jeanne Martin",
     "files":[{"name":"ticket.pdf","data":open('/tmp/ndf/ticket.pdf','rb').read().hex() and "$PDF64"},{"name":"IMG_0042.JPG","data":open('/tmp/ndf/photo.b64').read()}]}
b.update(extra)
print(json.dumps(b))
PY
}
post() { curl -s -o /tmp/ndf/body -w '%{http_code}' -X POST "$H$1" -H 'Content-Type: application/json' ${3:+-H "Authorization: Bearer $3"} --data-binary @"$2"; }

echo "--- dépôt externe (sans compte)"
body '"name":"ZZ Jeanne Martin","email":"Jeanne.ZZ@example.org","consent":true' > /tmp/ndf/ext.json
echo "   HTTP $(post /public /tmp/ndf/ext.json) $(cat /tmp/ndf/body)"
REF=$(python3 -c "import json;print(json.load(open('/tmp/ndf/body'))['reference'])")
TOK=$(sql "SELECT tracking_token FROM expense_reports WHERE reference='$REF'")
EXT=$(sql "SELECT id FROM expense_reports WHERE reference='$REF'")
echo "   en base : $(sql "SELECT submitter_name||' | '||submitter_email||' | externe='||is_external||' | iban='||iban||' | ip='||COALESCE(submitter_ip,'?') FROM expense_reports WHERE id=$EXT")"
echo "   justificatifs : $(sql "SELECT string_agg(filename||' '||mime||' '||size, ' ; ') FROM expense_report_files WHERE report_id=$EXT")"
FID=$(sql "SELECT id FROM expense_report_files WHERE report_id=$EXT AND mime='image/jpeg'")
curl -s -o /tmp/ndf/back.jpg "$H/suivi/$TOK/fichiers/$FID"
docker run --rm -v /tmp/ndf:/w:z alpine:3.20 sh -c 'apk add --no-cache exiftool >/dev/null 2>&1; echo "   photo stockée : $(exiftool -s3 -ImageSize /w/back.jpg) appareil=[$(exiftool -s3 -Model /w/back.jpg)]"'
echo "   sans accord : HTTP $(body '"name":"x","email":"x@example.org"' > /tmp/ndf/b.json; post /public /tmp/ndf/b.json) $(cat /tmp/ndf/body)"
echo "   champ piège rempli : HTTP $(body '"name":"x","email":"x@example.org","consent":true,"website":"http://spam"' > /tmp/ndf/b.json; post /public /tmp/ndf/b.json)"
echo "   IBAN faux : HTTP $(body '"name":"x","email":"x@example.org","consent":true,"iban":"FR76 3000 6000 0112 3456 7890 188"' > /tmp/ndf/b.json; post /public /tmp/ndf/b.json) $(cat /tmp/ndf/body | cut -c1-60)"
echo "   fichier HTML déguisé : HTTP $(body '"name":"x","email":"x@example.org","consent":true,"files":[{"name":"ticket.pdf","data":"PGh0bWw+PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0PjwvaHRtbD4="}]' > /tmp/ndf/b.json; post /public /tmp/ndf/b.json) $(cat /tmp/ndf/body)"
echo "   sans justificatif : HTTP $(body '"name":"x","email":"x@example.org","consent":true,"files":[]' > /tmp/ndf/b.json; post /public /tmp/ndf/b.json)"

echo "--- suivi par lien"
curl -s "$H/suivi/$TOK" | python3 -c "
import sys,json; r=json.load(sys.stdin)['report']
print('   ', r['reference'], r['status'], r['iban'], len(r['files']), 'fichiers', [e['kind'] for e in r['events']], 'treasury' in r)"
echo "   jeton inventé : HTTP $(curl -s -o /dev/null -w '%{http_code}' "$H/suivi/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")"
echo "   complément hors « À compléter » : HTTP $(echo '{"message":"x"}' > /tmp/ndf/c.json; post /suivi/$TOK/completer /tmp/ndf/c.json) $(cat /tmp/ndf/body)"

echo "--- membre"
body '"poleId":null' > /tmp/ndf/mem.json
echo "   dépôt : HTTP $(post "" /tmp/ndf/mem.json "$JM")"
MID=$(python3 -c "import json;print(json.load(open('/tmp/ndf/body'))['report']['id'])")
echo "   nom/mail du compte : $(sql "SELECT submitter_name||' | '||submitter_email FROM expense_reports WHERE id=$MID") = $(sql "SELECT full_name||' | '||email FROM users WHERE id=$M")"
echo "   mes notes : $(curl -s -H "Authorization: Bearer $JM" $H/mes-notes | j "[r['reference'] for r in d['reports'] if r['title'].startswith('ZZ')]")"
echo "   liste bureau par un membre : HTTP $(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $JM" $H)"
echo "   note d'un autre membre : HTTP $(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $JM2" $H/$MID)"
echo "   justificatif d'un autre membre : HTTP $(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $JM2" $H/$MID/fichiers/$(sql "SELECT id FROM expense_report_files WHERE report_id=$MID LIMIT 1"))"
echo "   membre change le statut : HTTP $(curl -s -o /dev/null -w '%{http_code}' -X PATCH -H "Authorization: Bearer $JM" -H 'Content-Type: application/json' -d '{"status":"paid"}' $H/$MID)"

echo "--- bureau"
P() { curl -s -o /tmp/ndf/body -w '%{http_code}' -X PATCH -H "Authorization: Bearer $JB" -H 'Content-Type: application/json' -d "$2" $H/$1; }
echo "   liste : $(curl -s -H "Authorization: Bearer $JB" $H | j "[(r['reference'], r['iban']) for r in d['reports'] if r['title'].startswith('ZZ')]")"
echo "   IBAN complet : $(curl -s -H "Authorization: Bearer $JB" "$H/$EXT?iban=complet" | j "d['report']['iban']")"
echo "   « À compléter » sans message : HTTP $(P $EXT '{"status":"needs_info"}') $(cat /tmp/ndf/body)"
echo "   « À compléter » : HTTP $(P $EXT '{"status":"needs_info","message":"Il manque le ticket retour","internalNote":"ZZ à vérifier avec le trésorier"}')"
curl -s "$H/suivi/$TOK" | python3 -c "
import sys,json; r=json.load(sys.stdin)['report']
print('   vu par l’externe :', r['status'], '|', r['statusMessage'], '| notes internes visibles :', any(e['internal'] for e in r['events']), '| auteurs :', sorted({e['author'] for e in r['events']}))"
python3 -c "import json;print(json.dumps({'message':'ZZ voici le ticket retour','files':[{'name':'retour.pdf','data':'$PDF64'}]}))" > /tmp/ndf/c.json
echo "   complément par l'externe : HTTP $(post /suivi/$TOK/completer /tmp/ndf/c.json) → statut $(sql "SELECT status FROM expense_reports WHERE id=$EXT"), $(sql "SELECT COUNT(*) FROM expense_report_files WHERE report_id=$EXT") fichiers"
echo "   refus sans motif : HTTP $(P $EXT '{"status":"rejected"}')"
echo "   validée puis remboursée : $(P $EXT '{"status":"approved"}') / $(P $EXT '{"status":"paid","message":"Virement fait"}') → decided_at $(sql "SELECT decided_at IS NOT NULL FROM expense_reports WHERE id=$EXT")"
echo "   badge du bureau : $(curl -s -H "Authorization: Bearer $JB" http://localhost:8081/api/auth/me | j "d['permissions'].get('newExpenses')")"

echo "--- purge des IBAN (clôture il y a 91 jours)"
sql "UPDATE expense_reports SET decided_at = NOW() - INTERVAL '91 days' WHERE id=$EXT" >/dev/null
curl -s -o /dev/null -H "Authorization: Bearer $JB" $H
echo "   iban=$(sql "SELECT COALESCE(iban,'(effacé)') FROM expense_reports WHERE id=$EXT") ; effacé le $(sql "SELECT iban_erased_at::date FROM expense_reports WHERE id=$EXT") ; événement : $(sql "SELECT kind FROM expense_report_events WHERE report_id=$EXT ORDER BY id DESC LIMIT 1")"
echo "   membre (non clôturé) garde son IBAN : $(sql "SELECT iban IS NOT NULL FROM expense_reports WHERE id=$MID")"

echo "--- suppression par le bureau"
echo "   membre : HTTP $(curl -s -o /dev/null -w '%{http_code}' -X DELETE -H "Authorization: Bearer $JM" $H/$MID) ; bureau : HTTP $(curl -s -o /dev/null -w '%{http_code}' -X DELETE -H "Authorization: Bearer $JB" $H/$MID) ; fichiers restants : $(sql "SELECT COUNT(*) FROM expense_report_files WHERE report_id=$MID")"
echo "   jeton d'assistant IA refusé : $(curl -s -o /dev/null -w '%{http_code}' -H 'Authorization: Bearer pcl_faux' $H)"
docker run --rm -v /tmp:/t:z alpine:3.20 rm -rf /t/ndf >/dev/null 2>&1
$C logs --tail 120 backend 2>&1 | grep -iE "error|erreur" | tail -3
echo "TEST TERMINE"
