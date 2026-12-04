#!/usr/bin/env bash
# Wiki : images et mise en page, sur la PREVIEW
cd ~/arece-preview
C="docker compose -p arece-preview -f docker-compose.preview.yml"
sql() { $C exec -T postgres psql -U arece -d arece_db -tAc "$1" </dev/null; }
H=http://127.0.0.1:8081/api
PW='MotDePasse-Test-123'
for who in bureau prospect; do
  curl -s -o /dev/null -X POST $H/auth/signup -H 'content-type: application/json' -d "{\"fullName\":\"Test $who\",\"email\":\"$who.wiki@example.org\",\"password\":\"$PW\"}"
done
sql "UPDATE users SET status='active', is_bureau=true, level=2 WHERE email='bureau.wiki@example.org'" >/dev/null
tok() { curl -s -X POST $H/auth/login -H 'content-type: application/json' -d "{\"email\":\"$1.wiki@example.org\",\"password\":\"$PW\"}" | python3 -c "import sys,json;print(json.load(sys.stdin)['token'])"; }
TB=$(tok bureau); TP=$(tok prospect)

echo "--- tests automatiques"
$C exec -T backend npm test 2>&1 </dev/null | grep -E "^# (tests|pass|fail)|^not ok"

echo "--- images de test (photo couchée avec GPS, PNG)"
mkdir -p /tmp/wiki && rm -f /tmp/wiki/*
$C exec -T backend node -e "
const sharp = require('sharp');
(async () => {
  const svg = (w, h, c) => Buffer.from('<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"'+w+'\" height=\"'+h+'\"><rect width=\"100%\" height=\"100%\" fill=\"'+c+'\"/><polygon points=\"'+(w*0.2)+','+(h/2)+' '+(w*0.6)+','+(h*0.15)+' '+(w*0.6)+','+(h*0.85)+'\" fill=\"white\"/></svg>');
  process.stdout.write((await sharp(svg(4000, 3000, '#002065')).jpeg().withExif({ IFD0: { Make: 'Apple', Model: 'iPhone 15' } }).withMetadata({ orientation: 6 }).toBuffer()).toString('base64'));
})();" </dev/null | base64 -d > /tmp/wiki/photo.jpg
$C exec -T backend node -e "require('sharp')({create:{width:900,height:500,channels:3,background:'#e6172f'}}).png().toBuffer().then(b=>process.stdout.write(b.toString('base64')))" </dev/null | base64 -d > /tmp/wiki/schema.png
ls -l /tmp/wiki | tail -2 | awk '{print "   "$5" "$9}'

up() { curl -s -X POST $H/wiki/images -H "Authorization: Bearer $1" -H "Content-Type: $2" -H "X-Filename: $3" --data-binary @$4; }
R1=$(up "$TB" image/jpeg "Ch%C3%A2ssis%202026.jpg" /tmp/wiki/photo.jpg); echo "   envoi photo : $(echo "$R1" | python3 -c "import sys,json;d=json.load(sys.stdin)['image'];print(d['width'],'x',d['height'],d['sizeBytes'],'octets |',d['markdown'])")"
R2=$(up "$TB" image/png "schema.png" /tmp/wiki/schema.png); echo "   envoi PNG : $(echo "$R2" | python3 -c "import sys,json;d=json.load(sys.stdin)['image'];print(d['width'],'x',d['height'])")"
echo "   fichier non image : $(curl -s -X POST $H/wiki/images -H "Authorization: Bearer $TB" -H 'Content-Type: application/pdf' --data-binary '%PDF-1.4 x')"
echo "   prospect : HTTP $(curl -s -o /dev/null -w '%{http_code}' -X POST $H/wiki/images -H "Authorization: Bearer $TP" -H 'Content-Type: image/png' --data-binary @/tmp/wiki/schema.png)"
echo "   sans session : HTTP $(curl -s -o /dev/null -w '%{http_code}' -X POST $H/wiki/images -H 'Content-Type: image/png' --data-binary @/tmp/wiki/schema.png)"
M1=$(echo "$R1" | python3 -c "import sys,json;print(json.load(sys.stdin)['image']['markdown'])")
M2=$(echo "$R2" | python3 -c "import sys,json;print(json.load(sys.stdin)['image']['markdown'])")
ID1=$(echo "$R1" | python3 -c "import sys,json;print(json.load(sys.stdin)['image']['id'])")
curl -s -D /tmp/wiki/h -o /tmp/wiki/back.webp -H "Authorization: Bearer $TB" $H/wiki/images/$ID1
echo "   lecture : $(grep -iE '^HTTP|content-type|cache-control' /tmp/wiki/h | tr -d '\r' | tr '\n' ' ')"
echo "   lecture sans session : HTTP $(curl -s -o /dev/null -w '%{http_code}' $H/wiki/images/$ID1) ; prospect : HTTP $(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $TP" $H/wiki/images/$ID1) ; identifiant inventé : HTTP $(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $TB" $H/wiki/images/0f8fad5b-d9cb-469f-a165-70867728950e)"
docker run --rm -v /tmp/wiki:/w:z alpine:3.20 sh -c 'apk add --no-cache exiftool >/dev/null 2>&1; echo "   source : $(exiftool -s3 -ImageSize /w/photo.jpg) orientation=$(exiftool -s3 -n -Orientation /w/photo.jpg) appareil=[$(exiftool -s3 -Model /w/photo.jpg)]"; echo "   stockée : $(exiftool -s3 -ImageSize /w/back.webp) orientation=[$(exiftool -s3 -n -Orientation /w/back.webp)] appareil=[$(exiftool -s3 -Model /w/back.webp)] balises EXIF=$(exiftool -s -EXIF:all /w/back.webp | wc -l)"'

echo "--- page de démonstration"
CAT=$(sql "SELECT id FROM wiki_categories ORDER BY position, id LIMIT 1")
python3 - "$M1" "$M2" > /tmp/wiki/page.json <<'PY'
import json, sys
m1, m2 = sys.argv[1], sys.argv[2]
content = f"""Bienvenue sur cette page de démonstration du **nouveau wiki** : images, encadrés, tableaux.

{m1}

## Pourquoi ce process

Le châssis est contrôlé avant chaque compétition. Voir aussi [la galerie](/galerie).

> [!INFO]
> Les contrôles se font au local, le mardi soir.

> [!ASTUCE] Gagner du temps
> Prépare la check-list la veille.

> [!ATTENTION]
> Ne jamais lever la voiture sans les chandelles.

## Étapes

1. Ouvrir le capot
2. Vérifier les fixations
3. Remplir le tableau

| Élément | Couple de serrage | Vérifié |
|---|---|---|
| Triangles | 25 N·m | ✅ |
| Roues | 80 N·m | ⬜ |

### Schéma

{m2}

> Une citation classique reste en italique.

## Contacts

- Pôle technique : `#technique`
- [ ] Mettre à jour cette page
"""
print(json.dumps({"title": "ZZ Démo wiki illustré", "categoryId": None, "content": content}))
PY
sed -i "s/\"categoryId\": null/\"categoryId\": $CAT/" /tmp/wiki/page.json
SLUG=$(curl -s -X POST $H/wiki/pages -H "Authorization: Bearer $TB" -H 'Content-Type: application/json' --data-binary @/tmp/wiki/page.json | python3 -c "import sys,json;print(json.load(sys.stdin)['page']['slug'])")
echo "   page créée : /wiki/p/$SLUG"
echo "   vignette dans la liste : $(curl -s -H "Authorization: Bearer $TB" "$H/wiki/pages?tri=recent" | python3 -c "import sys,json;p=json.load(sys.stdin)['pages'][0];print(p['title'],'->',p['cover'])")"
echo "   images en base : $(sql "SELECT COUNT(*) || ' image(s), ' || pg_size_pretty(SUM(size_bytes)::bigint) FROM wiki_images")"
echo "$SLUG" > /tmp/wiki/slug
$C logs --tail 30 backend 2>&1 | grep -iE "error|erreur|refus" | tail -3
echo "TEST TERMINE"
