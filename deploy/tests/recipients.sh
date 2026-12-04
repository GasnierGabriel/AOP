#!/usr/bin/env bash
# Destinataires des mails « nouvelle commande / note de frais », sur la PREVIEW
cd ~/arece-preview
C="docker compose -p arece-preview -f docker-compose.preview.yml"
sql() { $C exec -T postgres psql -U arece -d arece_db -tAc "$1" </dev/null; }
H=http://localhost:8081/api

echo "--- tests automatiques"
$C exec -T backend npm test 2>&1 </dev/null | grep -E "^# (tests|pass|fail)|^not ok"

B=$(sql "SELECT id FROM users WHERE is_bureau AND status <> 'prospect' ORDER BY id LIMIT 1")
B2=$(sql "SELECT id FROM users WHERE is_bureau AND status <> 'prospect' ORDER BY id OFFSET 1 LIMIT 1")
M=$(sql "SELECT id FROM users WHERE status='active' AND NOT is_bureau ORDER BY id LIMIT 1")
jwt() { $C exec -T backend node -e "require('./src/auth').issueToken($1).then(t=>{console.log(t);process.exit(0)})" </dev/null; }
JB=$(jwt $B); JM=$(jwt $M)
j() { python3 -c "import sys,json;d=json.load(sys.stdin);print(json.dumps($1, ensure_ascii=False))"; }
put() { curl -s -o /tmp/zz-body -w '%{http_code}' -X PUT "$H/$1/notifications" -H "Authorization: Bearer $2" -H 'Content-Type: application/json' -d "$3"; }
who() { $C exec -T backend node -e "require('./src/notificationRecipients').recipientsFor('$1', { exceptUserId: ${2:-null} }).then(r=>{console.log(r.map(x=>x.full_name).join(', ') || '(personne)');process.exit(0)})" </dev/null; }

echo "--- droits"
echo "   membre : GET $(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $JM" $H/commandes/notifications) / PUT $(put commandes "$JM" '{"userIds":[]}')"
echo "   bureau GET commandes : $(curl -s -H "Authorization: Bearer $JB" $H/commandes/notifications | j "[len(d['recipients']), len(d['candidates']), sum(1 for c in d['candidates'] if not c['isBureau'])]")  (choisis, candidats, dont hors bureau)"
echo "   bureau GET notes de frais : $(curl -s -H "Authorization: Bearer $JB" $H/notes-de-frais/notifications | j "[len(d['recipients']), len(d['candidates']), all(c['isBureau'] for c in d['candidates'])]")  (candidats tous au bureau ?)"

echo "--- par défaut : tout le bureau"
echo "   commandes : $(who orders) ; nombre bureau : $(sql "SELECT COUNT(*) FROM users WHERE is_bureau AND status <> 'prospect' AND notify_orders")"

echo "--- choix : un membre du bureau + un membre simple pour les commandes"
echo "   PUT : $(put commandes "$JB" "{\"userIds\":[$B2,$M]}") $(cat /tmp/zz-body | j "[r['fullName'] for r in d['recipients']]")"
echo "   prévenus : $(who orders)"
echo "   l'auteur n'est pas prévenu de sa demande : $(who orders $M)"
echo "   membre simple refusé pour les notes de frais : $(put notes-de-frais "$JB" "{\"userIds\":[$M]}") $(cat /tmp/zz-body)"
echo "   ids invalides : $(put commandes "$JB" '{"userIds":["x"]}') / inexistant : $(put commandes "$JB" '{"userIds":[999999]}')"
echo "--- notes de frais : un seul membre du bureau"
put notes-de-frais "$JB" "{\"userIds\":[$B2]}" >/dev/null
echo "   prévenus : $(who expenses)"
sql "UPDATE users SET notify_expenses = FALSE WHERE id=$B2" >/dev/null
echo "   s'il a coupé ce mail : $(who expenses)  (la liste s'applique, pas de repli)"
sql "UPDATE users SET notify_expenses = TRUE, is_bureau = FALSE WHERE id=$B2" >/dev/null
echo "   s'il quitte le bureau : $(who expenses)  (repli sur tout le bureau)"
sql "UPDATE users SET is_bureau = TRUE WHERE id=$B2" >/dev/null
echo "--- retour au bureau entier"
echo "   PUT [] : $(put commandes "$JB" '{"userIds":[]}') $(put notes-de-frais "$JB" '{"userIds":[]}') ; lignes restantes : $(sql "SELECT COUNT(*) FROM notification_recipients")"
rm -f /tmp/zz-body
echo "TEST TERMINE"
