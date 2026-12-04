#!/usr/bin/env bash
# Allègement (socle) sur la PREVIEW : dates, identifiants, transactions, libellés MCP, .env
cd ~/arece-preview
C="docker compose -p arece-preview -f docker-compose.preview.yml"
sql() { $C exec -T postgres psql -U arece -d arece_db -tAc "$1" </dev/null; }
H=http://localhost:8081/api
B=$(sql "SELECT id FROM users WHERE is_bureau AND status <> 'prospect' ORDER BY id LIMIT 1")
jwt() { $C exec -T backend node -e "require('./src/auth').issueToken($1).then(t=>{console.log(t);process.exit(0)})" </dev/null; }
JB=$(jwt $B)
code() { curl -s -o /tmp/al-body -w '%{http_code}' -X "$1" "$H$2" -H "Authorization: Bearer $JB" -H 'Content-Type: application/json' ${3:+-d "$3"}; }
j() { python3 -c "import sys,json;d=json.load(sys.stdin);print(json.dumps($1, ensure_ascii=False))"; }

echo "--- tests automatiques"
$C exec -T backend npm test 2>&1 </dev/null | grep -E "^# (tests|pass|fail)|^not ok|ℹ (tests|pass|fail)"

echo "--- identifiants d'URL"
for p in /annuaire/abc /annuaire/0 /annuaire/2147483648 /tasks/abc /sponsoring/abc /gallery/albums/abc; do echo "   GET $p : $(code GET $p)"; done
echo "   GET /annuaire/$B : $(code GET /annuaire/$B)"

echo "--- tâches : date + transaction"
echo "   date impossible (31 février) : $(code POST /tasks '{"title":"zz-allegement","dueDate":"2026-02-31"}') $(cat /tmp/al-body)"
echo "   création : $(code POST /tasks '{"title":"zz-allegement","dueDate":"2026-02-28"}')"
T=$(cat /tmp/al-body | j "d.get('id') or d.get('task',{}).get('id')")
echo "   modification : $(code PATCH /tasks/$T '{"status":"doing","dueDate":"2026-03-01"}') ; base : $(sql "SELECT status||' '||due_date FROM tasks WHERE id=$T")"
echo "   suppression : $(code DELETE /tasks/$T)"

echo "--- sponsoring : date de relance"
echo "   date impossible : $(code POST /sponsoring '{"name":"zz-allegement","nextActionDate":"2026-02-30"}') $(cat /tmp/al-body)"

echo "--- trésorerie : opération (transaction)"
ACC=$(sql "SELECT id FROM treasury_accounts WHERE NOT archived ORDER BY id LIMIT 1")
echo "   date impossible : $(code POST /tresorerie/operations "{\"accountId\":$ACC,\"label\":\"zz\",\"amount\":\"-1\",\"date\":\"2026-02-30\"}") $(cat /tmp/al-body)"
echo "   ajout : $(code POST /tresorerie/operations "{\"accountId\":$ACC,\"label\":\"zz-allegement\",\"amount\":\"-1,50\",\"date\":\"2026-12-01\"}")"
O=$(cat /tmp/al-body | j "d.get('id') or d.get('operation',{}).get('id')")
echo "   modification : $(code PATCH /tresorerie/operations/$O '{"amount":"-2"}') ; base : $(sql "SELECT amount FROM treasury_operations WHERE id=$O")"
echo "   suppression : $(code DELETE /tresorerie/operations/$O) ; reste : $(sql "SELECT COUNT(*) FROM treasury_operations WHERE label='zz-allegement'")"

echo "--- MCP : libellés"
$C exec -T backend node -e "
const o=require('./src/orders'), e=require('./src/expenses'), s=require('./src/sponsoringExport/sheet');
console.log('   commandes', JSON.stringify(o.STATUS_LABEL)); console.log('   notes', JSON.stringify(e.STATUS_LABEL)); console.log('   apports', JSON.stringify(s.CONTRIBUTION));
require('./src/mcp/tools'); console.log('   module MCP chargé');" </dev/null

echo "--- .env (Node 22) : fichier lu, variables du conteneur prioritaires"
$C exec -T -w /tmp backend sh -c 'printf "DATABASE_URL=fichier\nZZ_TEST=fichier\n" > /tmp/.env && node -e "try { process.loadEnvFile(); } catch {} console.log(\"   DATABASE_URL du conteneur gardée :\", process.env.DATABASE_URL !== \"fichier\", \"; ZZ_TEST :\", process.env.ZZ_TEST)"; rm -f /tmp/.env' </dev/null
echo "   sans .env : $($C exec -T -w / backend node -e 'try { process.loadEnvFile(); } catch {} console.log("ok")' </dev/null)"
echo "   nodemon absent : $($C exec -T backend sh -c 'ls node_modules | grep -c -x -e nodemon -e dotenv' </dev/null)"
rm -f /tmp/al-body
echo "TEST TERMINE"
