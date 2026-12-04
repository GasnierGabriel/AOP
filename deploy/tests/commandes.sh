#!/usr/bin/env bash
# Commandes, sur la PREVIEW : API (demandeur / autre membre / bureau), validations, suppression, badge, préférence, assistant IA
cd ~/arece-preview
C="docker compose -p arece-preview -f docker-compose.preview.yml"
sql() { $C exec -T postgres psql -U arece -d arece_db -tAc "$1" </dev/null; }
H=http://localhost:8081
A=$H/api/commandes

echo "--- tests automatiques"
$C exec -T backend npm test 2>&1 </dev/null | grep -E "^# (tests|pass|fail)|^not ok|ℹ (tests|pass|fail)"
echo "--- tables : $(sql "SELECT COUNT(*) FROM purchase_orders") commandes, $(sql "SELECT COUNT(*) FROM purchase_order_events") événements"

B=$(sql "SELECT id FROM users WHERE is_bureau AND status <> 'prospect' ORDER BY id LIMIT 1")
M=$(sql "SELECT id FROM users WHERE status='active' AND NOT is_bureau ORDER BY id LIMIT 1")
M2=$(sql "SELECT id FROM users WHERE status='active' AND NOT is_bureau AND id <> $M ORDER BY id LIMIT 1")
echo "   bureau=$B membre=$M autre membre=$M2"
jwt() { $C exec -T backend node -e "require('./src/auth').issueToken($1).then(t=>{console.log(t);process.exit(0)})" </dev/null; }
JB=$(jwt $B); JM=$(jwt $M); JM2=$(jwt $M2)
j() { python3 -c "import sys,json;d=json.load(sys.stdin);print(json.dumps($1, ensure_ascii=False))"; }
req() { curl -s -X "$1" "$A$2" -H "Authorization: Bearer $3" -H 'Content-Type: application/json' ${4:+-d "$4"}; }
code() { curl -s -o /tmp/cmd-body -w '%{http_code}' -X "$1" "$A$2" -H "Authorization: Bearer $3" -H 'Content-Type: application/json' ${4:+-d "$4"}; }
body() { cut -c1-140 /tmp/cmd-body; }

echo "--- droits"
echo "   sans session : $(code GET "" "")"
PO=$(sql "SELECT id FROM task_poles ORDER BY id LIMIT 1")

echo "--- création par un membre"
C1=$(code POST "" "$JM" "{\"title\":\"ZZ Roulements 6205\",\"supplier\":\"ZZ SKF\",\"url\":\"https://exemple.fr/p/6205\",\"quantity\":20,\"estimatedAmount\":\"49,90\",\"poleId\":$PO,\"neededBy\":\"2026-12-20\",\"details\":\"ZZ test\",\"note\":\"merci\"}")
echo "   HTTP $C1 : $(cat /tmp/cmd-body | j "[d['order'][k] for k in ('status','quantity','estimatedAmount','neededBy','canEdit','canDelete')] + [[(e['kind'], e['status'], e['note']) for e in d['order']['events']]] + ['treasuryOperationId' in d['order']]")"
O1=$(cat /tmp/cmd-body | j "d['order']['id']")
echo "   statut forcé à la création ignoré : $(req POST "" "$JM" '{"title":"ZZ Statut forcé","status":"delivered"}' | j "d['order']['status']")"
O0=$(sql "SELECT id FROM purchase_orders WHERE title='ZZ Statut forcé'")

echo "--- visibilité"
echo "   liste autre membre : $(req GET "" "$JM2" | j "[[(o['title'], o['canEdit'], o['canDelete'], 'treasuryOperationId' in o) for o in d['orders'] if o['id']==$O1], len(d['poles'])>0, len(d['carriers'])]")"
echo "   liste bureau : $(req GET "" "$JB" | j "[(o['canEdit'], o['canDelete'], 'treasuryOperationId' in o) for o in d['orders'] if o['id']==$O1]")"

echo "--- modification"
echo "   autre membre : HTTP $(code PATCH /$O1 "$JM2" '{"status":"cancelled"}') $(body)"
echo "   autre membre, simple message : HTTP $(code PATCH /$O1 "$JM2" '{"note":"coucou"}')"
echo "   demandeur (quantité 25 + message) : HTTP $(code PATCH /$O1 "$JM" '{"quantity":25,"note":"finalement 25"}') $(cat /tmp/cmd-body | j "[d['order']['quantity'], [(e['kind'], e['note']) for e in d['order']['events']][-1]]")"
echo "   demandeur, trésorerie : HTTP $(code PATCH /$O1 "$JM" '{"treasuryOperationId":1}') $(body)"
echo "   bureau → en attente : $(req PATCH /$O1 "$JB" '{"status":"pending","note":"devis demandé"}' | j "[d['order']['status'], d['order']['orderedAt'], [(e['kind'], e['status'], e['note']) for e in d['order']['events']][-1]]")"
R=$(req PATCH /$O1 "$JB" '{"status":"ordered","orderReference":"ZZ-CMD-42","carrier":"laposte","trackingNumber":"6A 123 456 789","expectedDelivery":"2026-12-10","finalAmount":"52,30"}')
echo "   bureau → commandée : $(echo "$R" | j "[d['order'][k] for k in ('status','orderReference','carrier','trackingNumber','trackingUrl','expectedDelivery','finalAmount')] + [d['order']['orderedAt'] is not None, d['order']['deliveredAt']]")"
echo "   événements : $(echo "$R" | j "[(e['kind'], e['status']) for e in d['order']['events']]")"
echo "   suivi = lien direct : $(req PATCH /$O1 "$JB" '{"carrier":"other","trackingNumber":"https://suivi.exemple.fr/colis/42"}' | j "[d['order']['trackingUrl'], [e['kind'] for e in d['order']['events']][-1]]")"
req PATCH /$O1 "$JB" '{"carrier":"dhl","trackingNumber":"JD0001"}' >/dev/null
OA=$(sql "SELECT ordered_at FROM purchase_orders WHERE id=$O1")
R=$(req PATCH /$O1 "$JB" '{"status":"delivered"}')
echo "   bureau → livrée : $(echo "$R" | j "[d['order']['status'], d['order']['deliveredAt'] is not None, d['order']['trackingUrl']]") ; ordered_at conservé : $([ "$OA" = "$(sql "SELECT ordered_at FROM purchase_orders WHERE id=$O1")" ] && echo oui || echo NON)"
echo "   retour en commandée → delivered_at vidé : $(req PATCH /$O1 "$JB" '{"status":"ordered"}' | j "d['order']['deliveredAt']")"
req PATCH /$O1 "$JB" '{"status":"delivered"}' >/dev/null

echo "--- validations"
echo "   titre vide : HTTP $(code POST "" "$JM" '{"title":"  "}') $(body)"
echo "   lien invalide : HTTP $(code POST "" "$JM" '{"title":"ZZ x","url":"pas un lien"}') $(body)"
echo "   quantité 0 : HTTP $(code POST "" "$JM" '{"title":"ZZ x","quantity":0}') $(body)"
echo "   montant négatif : HTTP $(code POST "" "$JM" '{"title":"ZZ x","estimatedAmount":"-3"}') $(body)"
echo "   pôle inexistant : HTTP $(code POST "" "$JM" '{"title":"ZZ x","poleId":999999}') $(body)"
echo "   statut inconnu : HTTP $(code PATCH /$O1 "$JB" '{"status":"perdue"}') $(body)"
echo "   transporteur inconnu : HTTP $(code PATCH /$O1 "$JB" '{"carrier":"pigeon"}') $(body)"
echo "   rien à modifier : HTTP $(code PATCH /$O1 "$JB" '{}') $(body)"
echo "   opération de trésorerie inexistante : HTTP $(code PATCH /$O1 "$JB" '{"treasuryOperationId":999999}') $(body)"
echo "   id invalide : PATCH $(code PATCH /abc "$JB" '{"status":"pending"}') DELETE $(code DELETE /abc "$JB") ; inexistant : $(code PATCH /999999 "$JB" '{"status":"pending"}')"
echo "   commandes ZZ x créées malgré tout : $(sql "SELECT COUNT(*) FROM purchase_orders WHERE title='ZZ x'")"

echo "--- trésorerie (bureau)"
ACC=$(sql "SELECT id FROM treasury_accounts WHERE NOT archived ORDER BY id LIMIT 1")
if [ -n "$ACC" ]; then
  OP=$(curl -s -X POST $H/api/tresorerie/operations -H "Authorization: Bearer $JB" -H 'Content-Type: application/json' -d "{\"accountId\":$ACC,\"date\":\"2026-12-02\",\"label\":\"ZZ Commande roulements\",\"amount\":-52.3}" | j "d['operation']['id']")
  echo "   lien opération $OP : $(req PATCH /$O1 "$JB" "{\"treasuryOperationId\":$OP}" | j "[d['order']['treasuryOperationId'], [e['kind'] for e in d['order']['events']][-1]]")"
  echo "   vu par le demandeur : $(req GET "" "$JM" | j "['treasuryOperationId' in o for o in d['orders'] if o['id']==$O1]")"
  curl -s -o /dev/null -X DELETE $H/api/tresorerie/operations/$OP -H "Authorization: Bearer $JB"
  echo "   après suppression de l'opération : $(sql "SELECT COALESCE(treasury_operation_id::text,'NULL') FROM purchase_orders WHERE id=$O1")"
else
  echo "   aucun compte de trésorerie en prod : test du lien sauté"
fi

echo "--- badge et préférence"
C2=$(req POST "" "$JM2" '{"title":"ZZ Gants nitrile"}' | j "d['order']['id']")
echo "   newOrders (bureau) : $(curl -s $H/api/auth/me -H "Authorization: Bearer $JB" | j "d['permissions'].get('newOrders')") (requested en base : $(sql "SELECT COUNT(*) FROM purchase_orders WHERE status='requested'"))"
echo "   newOrders (membre) : $(curl -s $H/api/auth/me -H "Authorization: Bearer $JM" | j "d['permissions'].get('newOrders')")"
echo "   préférence orders=false : $(curl -s -X PUT $H/api/auth/notifications -H "Authorization: Bearer $JM" -H 'Content-Type: application/json' -d '{"orders":false}' | j "d['notifications']['orders']") ; /me : $(curl -s $H/api/auth/me -H "Authorization: Bearer $JM" | j "d['user']['notifications']['orders']")"
curl -s -o /dev/null -X PUT $H/api/auth/notifications -H "Authorization: Bearer $JM" -H 'Content-Type: application/json' -d '{"orders":true}'
echo "   préférence invalide : HTTP $(curl -s -o /dev/null -w '%{http_code}' -X PUT $H/api/auth/notifications -H "Authorization: Bearer $JM" -H 'Content-Type: application/json' -d '{"orders":"non"}')"

echo "--- suppression"
echo "   autre membre : HTTP $(code DELETE /$C2 "$JM")"
echo "   demandeur, livrée : HTTP $(code DELETE /$O1 "$JM") $(body)"
echo "   demandeur, demandée : HTTP $(code DELETE /$C2 "$JM2")"
echo "   bureau, livrée : HTTP $(code DELETE /$O1 "$JB") ; événements restants : $(sql "SELECT COUNT(*) FROM purchase_order_events WHERE order_id=$O1")"

echo "--- assistant IA (MCP)"
pat() { curl -s -X POST $H/api/mcp/jetons -H "Authorization: Bearer $1" -H 'Content-Type: application/json' -d '{"label":"ZZ test commandes"}' | python3 -c "import sys,json;print(json.load(sys.stdin)['token'])"; }
TB=$(pat "$JB"); TM=$(pat "$JM"); TM2=$(pat "$JM2")
mcp() { curl -s -X POST $H/mcp -H "Authorization: Bearer $1" -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' -d "$2"; }
call() { mcp "$1" "{\"jsonrpc\":\"2.0\",\"id\":9,\"method\":\"tools/call\",\"params\":{\"name\":\"$2\",\"arguments\":$3}}"; }
text() { python3 -c "import sys,json; d=json.load(sys.stdin); r=d.get('result') or {}; print(('ERREUR : ' if r.get('isError') else '') + (r.get('content') or [{'text': json.dumps(d.get('error'))}])[0]['text'])"; }
tools() { mcp "$1" '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' | python3 -c "import sys,json;print(sorted(t['name'] for t in json.load(sys.stdin)['result']['tools'] if 'commande' in t['name']))"; }
echo "   outils membre : $(tools "$TM")"
echo "   outils bureau : $(tools "$TB")"
echo "   consignes : $(mcp "$TM" '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}' | python3 -c "import sys,json;i=json.load(sys.stdin)['result']['instructions'];print('commandes expliquées' if 'Commandes :' in i else 'ABSENT')")"
POLE=$(sql "SELECT name FROM task_poles ORDER BY id LIMIT 1")
R=$(call "$TM" commande_creer "{\"article\":\"ZZ MCP forets 6 mm\",\"fournisseur\":\"ZZ Brico\",\"quantite\":3,\"montant_estime\":12.5,\"pole\":\"$POLE\",\"pour_le\":\"2026-12-15\"}" | text)
echo "   créer : $(echo "$R" | j "{k: d['creee'].get(k) for k in ('article','statut','quantite','montant_estime','pole','demandeur')}")"
MID=$(echo "$R" | j "d['creee']['id']")
echo "   événement via assistant : $(sql "SELECT kind || ' via_mcp=' || via_mcp FROM purchase_order_events WHERE order_id=$MID")"
echo "   modifier par un non-demandeur : $(call "$TM2" commande_modifier "{\"id\":$MID,\"statut\":\"cancelled\"}" | text | cut -c1-140)"
echo "   modifier par le demandeur (statut + suivi) : $(call "$TM" commande_modifier "{\"id\":$MID,\"statut\":\"ordered\",\"transporteur\":\"ups\",\"numero_suivi\":\"1Z999\",\"message\":\"commandé ce matin\"}" | text | j "[d['modifiee']['statut'], d['modifiee'].get('suivi')]")"
echo "   modifier par le bureau (livrée) : $(call "$TB" commande_modifier "{\"id\":$MID,\"statut\":\"delivered\"}" | text | j "[d['modifiee']['statut'], d['modifiee'].get('livree_le') is not None]")"
echo "   lister (recherche ZZ MCP, toutes) : $(call "$TM2" commandes_lister '{"statut":"toutes","recherche":"zz mcp"}' | text | j "[d['total'], [(c['article'], c['statut'], c['peut_modifier']) for c in d['commandes']]]")"
echo "   lister mes demandes (en cours) : $(call "$TM" commandes_lister '{"mes_demandes":true}' | text | j "d['total']")"
echo "   détails : $(call "$TB" commande_details "{\"id\":$MID}" | text | j "[d['lien'], [(h['evenement'], h.get('message')) for h in d['historique']]]")"
echo "   introuvable : $(call "$TB" commande_details '{"id":999999}' | text)"
echo "   DELETE avec jeton d'assistant (bureau) : HTTP $(curl -s -o /dev/null -w '%{http_code}' -X DELETE -H "Authorization: Bearer $TB" $A/$MID)"
echo "   DELETE avec jeton d'assistant (demandeur) : HTTP $(curl -s -o /dev/null -w '%{http_code}' -X DELETE -H "Authorization: Bearer $TM" $A/$MID)"
echo "   PATCH trésorerie avec jeton d'assistant (membre) : HTTP $(curl -s -o /tmp/cmd-body -w '%{http_code}' -X PATCH -H "Authorization: Bearer $TM" -H 'Content-Type: application/json' -d '{"treasuryOperationId":1}' $A/$MID)"
echo "   commande toujours là : $(sql "SELECT COUNT(*) FROM purchase_orders WHERE id=$MID")"

echo "--- nettoyage"
code DELETE /$MID "$JB" >/dev/null
code DELETE /$O0 "$JB" >/dev/null
sql "DELETE FROM oauth_tokens WHERE label='ZZ test commandes'" >/dev/null 2>&1
echo "   commandes ZZ restantes : $(sql "SELECT COUNT(*) FROM purchase_orders WHERE title LIKE 'ZZ%'") ; jetons : $(sql "SELECT COUNT(*) FROM oauth_tokens WHERE label='ZZ test commandes'") ; opérations ZZ : $(sql "SELECT COUNT(*) FROM treasury_operations WHERE label LIKE 'ZZ%'")"
$C logs --tail 150 backend 2>&1 | grep -iE "error|erreur" | tail -5
echo "TEST TERMINE"
