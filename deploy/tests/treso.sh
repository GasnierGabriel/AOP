#!/usr/bin/env bash
# Trésorerie, sur la PREVIEW : API (bureau / non-bureau), virements, pointage, journal, assistant IA
cd ~/arece-preview
C="docker compose -p arece-preview -f docker-compose.preview.yml"
sql() { $C exec -T postgres psql -U arece -d arece_db -tAc "$1" </dev/null; }
H=http://localhost:8081
A=$H/api/tresorerie

echo "--- tests automatiques"
$C exec -T backend npm test 2>&1 </dev/null | grep -E "^# (tests|pass|fail)|^not ok|ℹ (tests|pass|fail)"
echo "--- tables et catégories de départ : $(sql "SELECT COUNT(*) FROM treasury_categories") catégories, $(sql "SELECT COUNT(*) FROM treasury_accounts") compte(s)"

B=$(sql "SELECT id FROM users WHERE is_bureau AND status <> 'prospect' ORDER BY id LIMIT 1")
M=$(sql "SELECT id FROM users WHERE status='active' AND NOT is_bureau ORDER BY id LIMIT 1")
jwt() { $C exec -T backend node -e "require('./src/auth').issueToken($1).then(t=>{console.log(t);process.exit(0)})" </dev/null; }
JB=$(jwt $B); JM=$(jwt $M)
j() { python3 -c "import sys,json;d=json.load(sys.stdin);print(json.dumps($1, ensure_ascii=False))"; }
req() { curl -s -X "$1" "$A$2" -H "Authorization: Bearer $3" -H 'Content-Type: application/json' ${4:+-d "$4"}; }
code() { curl -s -o /tmp/treso-body -w '%{http_code}' -X "$1" "$A$2" -H "Authorization: Bearer $3" -H 'Content-Type: application/json' ${4:+-d "$4"}; }

echo "--- droits"
echo "   membre non-bureau : GET $(code GET "" "$JM") ; POST opération $(code POST /operations "$JM" '{"accountId":1,"date":"2026-12-01","label":"x","amount":5}')"
echo "   sans session : $(code GET "" "")"

echo "--- comptes"
C1=$(req POST /comptes "$JB" '{"name":"ZZ Compte courant","bank":"Banque test","openingBalance":"8 250,40","openingDate":"2026-09-01"}' | j "d['account']['id']")
C2=$(req POST /comptes "$JB" '{"name":"ZZ Livret","openingBalance":0,"openingDate":"2026-10-01"}' | j "d['account']['id']")
echo "   créés : $C1 et $C2 ; solde de départ invalide : HTTP $(code POST /comptes "$JB" '{"name":"x","openingBalance":"abc","openingDate":"2026-09-01"}') $(cat /tmp/treso-body)"
CAT=$(sql "SELECT id FROM treasury_categories WHERE name='Sponsoring'")
CATP=$(sql "SELECT id FROM treasury_categories WHERE name='Pièces et matériel'")
SP=$(sql "SELECT id FROM sponsors ORDER BY id LIMIT 1")
PO=$(sql "SELECT id FROM task_poles ORDER BY id LIMIT 1")

echo "--- opérations"
O1=$(req POST /operations "$JB" "{\"accountId\":$C1,\"date\":\"2026-10-03\",\"label\":\"ZZ Virement sponsor\",\"amount\":\"2500\",\"categoryId\":$CAT,\"sponsorId\":$SP}" | j "d['operation']['id']")
R=$(req POST /operations "$JB" "{\"accountId\":$C1,\"date\":\"2026-11-12\",\"label\":\"ZZ Roulements\",\"amount\":\"-120,35\",\"categoryId\":$CATP,\"poleId\":$PO,\"reconciled\":true}")
O2=$(echo "$R" | j "d['operation']['id']")
echo "   solde après 2 opérations : $(echo "$R" | j "[d['account']['balance'], d['account']['reconciledBalance'], d['account']['unreconciledCount']]")  (attendu 10630.05 / 8130.05 / 1)"
echo "   montant nul : HTTP $(code POST /operations "$JB" "{\"accountId\":$C1,\"date\":\"2026-11-12\",\"label\":\"x\",\"amount\":0}") $(cat /tmp/treso-body)"
echo "   fraction de centime : HTTP $(code POST /operations "$JB" "{\"accountId\":$C1,\"date\":\"2026-11-12\",\"label\":\"x\",\"amount\":1.005}")"
echo "   avant le solde de départ : HTTP $(code POST /operations "$JB" "{\"accountId\":$C1,\"date\":\"2026-08-31\",\"label\":\"x\",\"amount\":5}") $(cat /tmp/treso-body | cut -c1-120)"
echo "   catégorie inexistante : HTTP $(code POST /operations "$JB" "{\"accountId\":$C1,\"date\":\"2026-11-12\",\"label\":\"x\",\"amount\":5,\"categoryId\":999999}") $(cat /tmp/treso-body)"
echo "   pointage O1 : $(req PATCH /operations/$O1 "$JB" '{"reconciled":true}' | j "[d['operation']['reconciled'], d['operation']['reconciledAt'] is not None, d['accounts'][0]['reconciledBalance']]")"
echo "   correction montant O2 : $(req PATCH /operations/$O2 "$JB" '{"amount":-130}' | j "[d['operation']['amount'], d['accounts'][0]['balance']]")"

echo "--- virement C1 → C2"
R=$(req POST /virements "$JB" "{\"fromAccountId\":$C1,\"toAccountId\":$C2,\"amount\":\"1000\",\"date\":\"2026-11-20\"}")
echo "   $(echo "$R" | j "[(a['name'], a['balance']) for a in d['accounts']]")"
T1=$(echo "$R" | j "[o['id'] for o in d['operations'] if o['amount'] < 0][0]")
echo "   même compte : HTTP $(code POST /virements "$JB" "{\"fromAccountId\":$C1,\"toAccountId\":$C1,\"amount\":5,\"date\":\"2026-11-20\"}")"
echo "   modifier le montant d'un côté : $(req PATCH /operations/$T1 "$JB" '{"amount":-800}' | j "[(o['accountId'], o['amount']) for o in d['operations']]")"
echo "   changer la catégorie d'un virement : HTTP $(code PATCH /operations/$T1 "$JB" "{\"categoryId\":$CAT}") $(cat /tmp/treso-body | cut -c1-90)"
echo "   date du virement avant le départ du livret : HTTP $(code PATCH /operations/$T1 "$JB" '{"date":"2026-09-15"}') ; date inchangée : $(sql "SELECT string_agg(DISTINCT op_date::text, ',') FROM treasury_operations WHERE id=$T1 OR transfer_group=(SELECT transfer_group FROM treasury_operations WHERE id=$T1)")"

echo "--- vue d'ensemble"
req GET "" "$JB" | python3 -c "
import sys,json
d=json.load(sys.stdin)
print('   comptes :', [(a['name'], a['balance'], a['reconciledBalance'], a['operationCount']) for a in d['accounts'] if a['name'].startswith('ZZ')])
print('   opérations ZZ :', len([o for o in d['operations'] if o['label'].startswith('ZZ') or o['transferGroup']]), '; saison :', d['season']['label'])"
echo "   archiver C2 puis y ajouter : $(code PATCH /comptes/$C2 "$JB" '{"archived":true}') / $(code POST /operations "$JB" "{\"accountId\":$C2,\"date\":\"2026-11-25\",\"label\":\"x\",\"amount\":5}") $(cat /tmp/treso-body)"
code PATCH /comptes/$C2 "$JB" '{"archived":false}' >/dev/null
echo "   supprimer un compte avec opérations : HTTP $(code DELETE /comptes/$C1 "$JB") $(cat /tmp/treso-body)"
echo "   avancer le départ après une opération : HTTP $(code PATCH /comptes/$C1 "$JB" '{"openingDate":"2026-11-01"}') $(cat /tmp/treso-body | cut -c1-100)"
echo "   catégorie en double : HTTP $(code POST /categories "$JB" '{"name":"sponsoring","kind":"in"}') $(cat /tmp/treso-body)"

echo "--- assistant IA (MCP)"
pat() { curl -s -X POST $H/api/mcp/jetons -H "Authorization: Bearer $1" -H 'Content-Type: application/json' -d '{"label":"ZZ test tresorerie"}' | python3 -c "import sys,json;print(json.load(sys.stdin)['token'])"; }
TB=$(pat "$JB"); TM=$(pat "$JM")
mcp() { curl -s -X POST $H/mcp -H "Authorization: Bearer $1" -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' -d "$2"; }
call() { mcp "$1" "{\"jsonrpc\":\"2.0\",\"id\":9,\"method\":\"tools/call\",\"params\":{\"name\":\"$2\",\"arguments\":$3}}"; }
text() { python3 -c "import sys,json; d=json.load(sys.stdin); r=d.get('result') or {}; print(('ERREUR : ' if r.get('isError') else '') + (r.get('content') or [{'text': json.dumps(d.get('error'))}])[0]['text'])"; }
tools() { mcp "$1" '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' | python3 -c "import sys,json;print(sorted(t['name'] for t in json.load(sys.stdin)['result']['tools'] if t['name'].startswith(('tresorerie','galerie'))))"; }
echo "   outils bureau : $(tools "$TB")"
echo "   outils membre : $(tools "$TM")"
echo "   membre en direct sur l'API avec son jeton : HTTP $(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $TM" $A)"
echo "   état : $(call "$TB" tresorerie_etat '{}' | text | python3 -c "import sys,json;d=json.load(sys.stdin);print([(c['nom'], c['solde']) for c in d['comptes'] if c['nom'].startswith('ZZ')], d['saison']['entrees'] >= 2500)")"
echo "   ajout sans préciser le compte (2 comptes) : $(call "$TB" tresorerie_ajouter '{"libelle":"ZZ MCP essence","sens":"sortie","montant":45.5}' | text | cut -c1-110)"
R=$(call "$TB" tresorerie_ajouter "{\"compte\":\"zz compte\",\"libelle\":\"ZZ MCP essence\",\"sens\":\"sortie\",\"montant\":45.5,\"categorie\":\"deplacements\",\"date\":\"2026-11-28\"}" | text)
echo "   ajout : $(echo "$R" | j "[d['ajoutee']['montant'], d['ajoutee']['categorie'], d['ajoutee']['compte'], d['nouveau_solde']]")"
MID=$(echo "$R" | j "d['ajoutee']['id']")
echo "   pointer : $(call "$TB" tresorerie_modifier "{\"id\":$MID,\"pointee\":true}" | text | j "[d['modifiee']['pointee'], d['soldes']]")"
echo "   à pointer (ZZ) : $(call "$TB" tresorerie_operations '{"pointee":false,"recherche":"ZZ"}' | text | j "[o['libelle'] for o in d['operations']]")"
echo "   virement : $(call "$TB" tresorerie_virement '{"de":"livret","vers":"courant","montant":100,"date":"2026-11-29"}' | text)"
echo "   suppression via le jeton : HTTP $(curl -s -o /dev/null -w '%{http_code}' -X DELETE -H "Authorization: Bearer $TB" $A/operations/$MID)"
echo "   création de compte via le jeton : HTTP $(curl -s -o /dev/null -w '%{http_code}' -X POST -H "Authorization: Bearer $TB" -H 'Content-Type: application/json' -d '{"name":"x","openingDate":"2026-09-01"}' $A/comptes)"
echo "   consignes : $(mcp "$TB" '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}' | python3 -c "import sys,json;i=json.load(sys.stdin)['result']['instructions'];print('trésorerie expliquée' if 'Trésorerie (bureau' in i else 'ABSENT')") / membre : $(mcp "$TM" '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}' | python3 -c "import sys,json;i=json.load(sys.stdin)['result']['instructions'];print('ABSENT (ok)' if 'Trésorerie' not in i else 'PRÉSENT !')")"

echo "--- journal"
req GET /historique?limite=20 "$JB" | python3 -c "
import sys,json
for l in json.load(sys.stdin)['log'][:6]: print('  ', l['action'], '|', l['summary'][:90], '|', l['author'], '| assistant' if l['viaAssistant'] else '')"

echo "--- suppression (interface) d'un côté du virement → les deux"
echo "   $(req DELETE /operations/$T1 "$JB" | j "len(d['removedIds'])") opérations supprimées"
sql "DELETE FROM oauth_tokens WHERE label='ZZ test tresorerie'" >/dev/null 2>&1
$C logs --tail 120 backend 2>&1 | grep -iE "error|erreur" | tail -3
echo "TEST TERMINE"
