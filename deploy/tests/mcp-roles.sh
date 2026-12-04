#!/usr/bin/env bash
# Assistant IA (MCP) sur la PREVIEW : outils et droits d'un membre et du bureau (commandes, notes de frais, trésorerie)
cd ~/arece-preview
C="docker compose -p arece-preview -f docker-compose.preview.yml"
sql() { $C exec -T postgres psql -U arece -d arece_db -tAc "$1" </dev/null; }
H=http://localhost:8081
IBAN='FR76 3000 6000 0112 3456 7890 189'

echo "--- tests automatiques"
$C exec -T backend npm test 2>&1 </dev/null | grep -E "^# (tests|pass|fail)|^not ok"

B=$(sql "SELECT id FROM users WHERE is_bureau AND status <> 'prospect' ORDER BY id LIMIT 1")
M=$(sql "SELECT id FROM users WHERE status='active' AND NOT is_bureau ORDER BY id LIMIT 1")
M2=$(sql "SELECT id FROM users WHERE status='active' AND NOT is_bureau ORDER BY id OFFSET 1 LIMIT 1")
jwt() { $C exec -T backend node -e "require('./src/auth').issueToken($1).then(t=>{console.log(t);process.exit(0)})" </dev/null; }
JB=$(jwt $B); JM=$(jwt $M); JM2=$(jwt $M2)
pat() { curl -s -X POST $H/api/mcp/jetons -H "Authorization: Bearer $1" -H 'Content-Type: application/json' -d '{"label":"ZZ test roles"}' | python3 -c "import sys,json;print(json.load(sys.stdin)['token'])"; }
TB=$(pat "$JB"); TM=$(pat "$JM"); TM2=$(pat "$JM2")
mcp() { curl -s -X POST $H/mcp -H "Authorization: Bearer $1" -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' -d "$2"; }
call() { mcp "$1" "{\"jsonrpc\":\"2.0\",\"id\":9,\"method\":\"tools/call\",\"params\":{\"name\":\"$2\",\"arguments\":$3}}"; }
text() { python3 -c "import sys,json; d=json.load(sys.stdin); r=d.get('result') or {}; print(('ERREUR : ' if r.get('isError') else '') + (r.get('content') or [{'text': json.dumps(d.get('error'))}])[0]['text'])"; }
j() { python3 -c "import sys,json;d=json.load(sys.stdin);print(json.dumps($1, ensure_ascii=False))"; }
tools() { mcp "$1" '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' | python3 -c "import sys,json;print(sorted(t['name'] for t in json.load(sys.stdin)['result']['tools'] if t['name'].startswith(('note','tresorerie','commande'))))"; }
instr() { mcp "$1" '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}' | python3 -c "import sys,json;i=json.load(sys.stdin)['result']['instructions'];print(i.split('. ')[1][:110])"; }

echo "--- outils par rôle"
echo "   bureau : $(tools "$TB")"
echo "   membre : $(tools "$TM")"
echo "   consignes bureau : $(instr "$TB")"
echo "   consignes membre : $(instr "$TM")"
echo "   droits (membre) : $(call "$TM" pericles_reference '{}' | text | j "d['moi']['peut']")"

echo "--- notes de frais déposées dans Périclès (membre M et un externe)"
mk() { python3 -c "import json,base64;print(json.dumps({'title':'$2','expenseDate':'2026-11-20','amount':'$3','iban':'$IBAN','ibanHolder':'Titulaire','files':[{'name':'t.pdf','data':base64.b64encode(b'%PDF-1.4 test zz').decode()}], **($4)}))" > /tmp/zz-ndf.json; curl -s -X POST "$H/api/notes-de-frais$1" -H 'Content-Type: application/json' ${5:+-H "Authorization: Bearer $5"} --data-binary @/tmp/zz-ndf.json; }
RM=$(mk "" "ZZ Essence Silverstone" "64,20" "{}" "$JM" | j "d['report']['id']")
REXT=$(mk "/public" "ZZ Péage externe" "12,50" "{'name':'ZZ Externe','email':'zz.ext@example.org','consent':True}" | j "d['reference']")
echo "   note du membre #$RM, note externe $REXT"

echo "--- membre"
echo "   ses notes : $(call "$TM" notes_de_frais_lister '{}' | text | j "[(n['reference'], n['statut'], 'demandeur' in n, 'iban' in n) for n in d['notes']]")"
echo "   note d'un autre (externe) : $(call "$TM" note_de_frais_details "{\"note\":\"$REXT\"}" | text)"
echo "   autre membre voit la note de M : $(call "$TM2" note_de_frais_details "{\"note\":$RM}" | text)"
echo "   compléter hors « À compléter » : $(call "$TM" note_de_frais_completer "{\"note\":$RM,\"message\":\"x\"}" | text)"
echo "   statut par un membre (outil absent) : $(call "$TM" note_de_frais_statut "{\"note\":$RM,\"statut\":\"paid\"}" | text | cut -c1-90)"
echo "   PATCH direct avec son jeton : HTTP $(curl -s -o /dev/null -w '%{http_code}' -X PATCH -H "Authorization: Bearer $TM" -H 'Content-Type: application/json' -d '{"status":"paid"}' $H/api/notes-de-frais/$RM)"
echo "   tresorerie_etat (membre) : $(call "$TM" tresorerie_etat '{}' | text | cut -c1-80)"

echo "--- bureau"
echo "   toutes les notes : $(call "$TB" notes_de_frais_lister '{"recherche":"ZZ"}' | text | j "[(n['reference'], n['demandeur'], n.get('externe', False), n['iban']) for n in d['notes']]")"
echo "   « À compléter » sans message : $(call "$TB" note_de_frais_statut "{\"note\":$RM,\"statut\":\"needs_info\"}" | text)"
echo "   « À compléter » : $(call "$TB" note_de_frais_statut "{\"note\":$RM,\"statut\":\"needs_info\",\"message\":\"ZZ ticket retour ?\",\"note_interne\":\"ZZ vérifier\"}" | text | j "[d['modifiee']['statut'], d['mail_au_demandeur']]")"
echo "   le membre voit le message, pas la note interne : $(call "$TM" note_de_frais_details "{\"note\":$RM}" | text | j "[d.get('dernier_message_du_bureau'), [h.get('message') for h in d['historique']]]")"
echo "   le membre répond : $(call "$TM" note_de_frais_completer "{\"note\":$RM,\"message\":\"ZZ voici la précision\"}" | text | j "d['completee']['statut']")"
echo "   bureau valide puis rembourse : $(call "$TB" note_de_frais_statut "{\"note\":$RM,\"statut\":\"approved\"}" | text | j "d['modifiee']['statut']") / $(call "$TB" note_de_frais_statut "{\"note\":$RM,\"statut\":\"paid\",\"message\":\"Virement fait\"}" | text | j "d['modifiee']['statut']")"
echo "   détails bureau (note interne visible) : $(call "$TB" note_de_frais_details "{\"note\":$RM}" | text | j "[h.get('message') for h in d['historique'] if h.get('interne_au_bureau')]")"
echo "   IBAN complet via le jeton du bureau : $(curl -s -H "Authorization: Bearer $TB" "$H/api/notes-de-frais/$RM?iban=complet" | j "d['report']['iban']")"
echo "   même requête depuis Périclès (session) : $(curl -s -H "Authorization: Bearer $JB" "$H/api/notes-de-frais/$RM?iban=complet" | j "d['report']['iban']")"
echo "   justificatif via le jeton : HTTP $(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $TB" "$H/api/notes-de-frais/$RM/fichiers/$(sql "SELECT id FROM expense_report_files WHERE report_id=$RM LIMIT 1")")"
echo "   suppression via le jeton : HTTP $(curl -s -o /dev/null -w '%{http_code}' -X DELETE -H "Authorization: Bearer $TB" $H/api/notes-de-frais/$RM)"
echo "   sauvegarde (non configurée en préversion) : $(call "$TB" tresorerie_sauvegarder '{}' | text)"
echo "   état trésorerie : $(call "$TB" tresorerie_etat '{}' | text | j "d['sauvegarde_drive']")"

echo "--- nettoyage"
sql "DELETE FROM expense_reports WHERE title LIKE 'ZZ %'; DELETE FROM oauth_tokens WHERE label='ZZ test roles'" >/dev/null
rm -f /tmp/zz-ndf.json
$C logs --tail 80 backend 2>&1 | grep -iE "error|erreur" | grep -v "Export" | tail -3
echo "TEST TERMINE"
