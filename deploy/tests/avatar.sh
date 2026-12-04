#!/usr/bin/env bash
# Photos de profil, sur la PREVIEW
cd ~/arece-preview
C="docker compose -p arece-preview -f docker-compose.preview.yml"
sql() { $C exec -T postgres psql -U arece -d arece_db -tAc "$1" </dev/null; }
H=http://127.0.0.1:8081/api
PW='MotDePasse-Test-123'

echo "--- tests automatiques"
$C exec -T backend npm test 2>&1 </dev/null | grep -E "^# (tests|pass|fail|skipped)|^not ok"

for who in bureau membre prospect; do
  curl -s -o /dev/null -X POST $H/auth/signup -H 'content-type: application/json' -d "{\"fullName\":\"Test $who\",\"email\":\"$who.photo@example.org\",\"password\":\"$PW\"}"
done
sql "UPDATE users SET status='active', is_bureau=true, level=2 WHERE email='bureau.photo@example.org'; UPDATE users SET status='active', level=2 WHERE email='membre.photo@example.org'" >/dev/null
tok() { curl -s -X POST $H/auth/login -H 'content-type: application/json' -d "{\"email\":\"$1.photo@example.org\",\"password\":\"$PW\"}" | python3 -c "import sys,json;print(json.load(sys.stdin)['token'])"; }
TB=$(tok bureau); TM=$(tok membre); TP=$(tok prospect)
MID=$(sql "SELECT id FROM users WHERE email='membre.photo@example.org'")

mkdir -p /tmp/photo && rm -f /tmp/photo/*
$C exec -T backend node -e "require('sharp')({create:{width:3000,height:4000,channels:3,background:'#002065'}}).jpeg().withExif({IFD0:{Make:'Apple',Model:'iPhone 15'}}).toBuffer().then(b=>process.stdout.write(b.toString('base64')))" </dev/null | base64 -d > /tmp/photo/portrait.jpg
echo "--- envoi (membre)"
R=$(curl -s -X POST $H/annuaire/profile/avatar -H "Authorization: Bearer $TM" -H 'Content-Type: image/jpeg' -H 'X-Filename: IMG_1234.JPG' --data-binary @/tmp/photo/portrait.jpg)
URL=$(echo "$R" | python3 -c "import sys,json;print(json.load(sys.stdin)['avatarUrl'])")
echo "   réponse : $R"
curl -s -D /tmp/photo/h -o /tmp/photo/back.webp "$H$URL"
echo "   lecture sans session : $(grep -iE '^HTTP|content-type|cache-control' /tmp/photo/h | tr -d '\r' | tr '\n' ' ')"
docker run --rm -v /tmp/photo:/w:z alpine:3.20 sh -c 'apk add --no-cache exiftool >/dev/null 2>&1; echo "   source : $(exiftool -s3 -ImageSize /w/portrait.jpg) appareil=[$(exiftool -s3 -Model /w/portrait.jpg)] ; stockée : $(exiftool -s3 -ImageSize /w/back.webp) appareil=[$(exiftool -s3 -Model /w/back.webp)] balises EXIF=$(exiftool -s -EXIF:all /w/back.webp | wc -l)"'
echo "   dans l'annuaire (vu par le bureau) : $(curl -s -H "Authorization: Bearer $TB" $H/annuaire/members | python3 -c "import sys,json;print([m['avatarUrl'] for m in json.load(sys.stdin)['members'] if m['id']==$MID])")"
echo "   /auth/me du membre : $(curl -s -H "Authorization: Bearer $TM" $H/auth/me | python3 -c "import sys,json;print(json.load(sys.stdin)['user']['avatarUrl'])")"

echo "--- remplacement : l'ancienne adresse ne marche plus"
R2=$(curl -s -X POST $H/annuaire/profile/avatar -H "Authorization: Bearer $TM" -H 'Content-Type: image/jpeg' --data-binary @/tmp/photo/portrait.jpg)
URL2=$(echo "$R2" | python3 -c "import sys,json;print(json.load(sys.stdin)['avatarUrl'])")
echo "   ancienne : HTTP $(curl -s -o /dev/null -w '%{http_code}' "$H$URL") ; nouvelle : HTTP $(curl -s -o /dev/null -w '%{http_code}' "$H$URL2") ; photos en base pour ce membre : $(sql "SELECT COUNT(*) FROM user_avatars WHERE user_id=$MID")"
echo "   fichier PDF : $(curl -s -X POST $H/annuaire/profile/avatar -H "Authorization: Bearer $TM" -H 'Content-Type: application/pdf' --data-binary '%PDF-1.4 x')"
echo "   sans session : HTTP $(curl -s -o /dev/null -w '%{http_code}' -X POST $H/annuaire/profile/avatar -H 'Content-Type: image/jpeg' --data-binary @/tmp/photo/portrait.jpg)"
echo "   prospect (peut mettre sa photo pour être reconnu) : HTTP $(curl -s -o /dev/null -w '%{http_code}' -X POST $H/annuaire/profile/avatar -H "Authorization: Bearer $TP" -H 'Content-Type: image/jpeg' --data-binary @/tmp/photo/portrait.jpg)"
echo "   identifiant inventé : HTTP $(curl -s -o /dev/null -w '%{http_code}' $H/avatars/0f8fad5b-d9cb-469f-a165-70867728950e) ; pas un UUID : HTTP $(curl -s -o /dev/null -w '%{http_code}' $H/avatars/../../etc)"

echo "--- retrait"
echo "   un membre ne peut pas retirer la photo d'un autre : HTTP $(curl -s -o /dev/null -w '%{http_code}' -X DELETE -H "Authorization: Bearer $TM" $H/annuaire/members/$MID/avatar)"
echo "   le bureau retire : HTTP $(curl -s -o /dev/null -w '%{http_code}' -X DELETE -H "Authorization: Bearer $TB" $H/annuaire/members/$MID/avatar) → adresse : HTTP $(curl -s -o /dev/null -w '%{http_code}' "$H$URL2") ; en base : $(sql "SELECT COUNT(*) FROM user_avatars WHERE user_id=$MID") photo(s), avatar_id=[$(sql "SELECT avatar_id FROM users WHERE id=$MID")]"
curl -s -o /dev/null -X POST $H/annuaire/profile/avatar -H "Authorization: Bearer $TM" -H 'Content-Type: image/jpeg' --data-binary @/tmp/photo/portrait.jpg
echo "   le membre retire la sienne : HTTP $(curl -s -o /dev/null -w '%{http_code}' -X DELETE -H "Authorization: Bearer $TM" $H/annuaire/profile/avatar) ; en base : $(sql "SELECT COUNT(*) FROM user_avatars WHERE user_id=$MID")"
curl -s -o /dev/null -X POST $H/annuaire/profile/avatar -H "Authorization: Bearer $TB" -H 'Content-Type: image/jpeg' --data-binary @/tmp/photo/portrait.jpg
echo "   tâches et wiki renvoient les photos : $(curl -s -H "Authorization: Bearer $TB" $H/tasks | python3 -c "import sys,json;d=json.load(sys.stdin);a=[x for t in d['tasks'] for x in t['assignees'] if x.get('userId')];print(len(a),'responsables, champ avatarUrl présent :', all('avatarUrl' in x for x in a))")"
docker run --rm -v /tmp:/t:z alpine:3.20 rm -rf /t/photo >/dev/null 2>&1
$C logs --tail 40 backend 2>&1 | grep -iE "error|erreur" | tail -3
echo "TEST TERMINE"
