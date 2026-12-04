#!/usr/bin/env bash
# Dépendances entre tâches, sur la PREVIEW
cd ~/arece-preview
C="docker compose -p arece-preview -f docker-compose.preview.yml"
sql() { $C exec -T postgres psql -U arece -d arece_db -tAc "$1" </dev/null; }
H=http://127.0.0.1:8081/api
PW='MotDePasse-Test-123'

echo "--- tests automatiques"
$C exec -T backend npm test 2>&1 </dev/null | grep -E "^# (tests|pass|fail)|^not ok|ℹ (tests|pass|fail)"

curl -s -o /dev/null -X POST $H/auth/signup -H 'content-type: application/json' -d "{\"fullName\":\"Test Dependances\",\"email\":\"bureau.deps@example.org\",\"password\":\"$PW\"}"
sql "UPDATE users SET status='active', is_bureau=true, level=2 WHERE email='bureau.deps@example.org'" >/dev/null
T=$(curl -s -X POST $H/auth/login -H 'content-type: application/json' -d "{\"email\":\"bureau.deps@example.org\",\"password\":\"$PW\"}" | python3 -c "import sys,json;print(json.load(sys.stdin)['token'])")
api() { curl -s -X "$1" "$H/tasks$2" -H "Authorization: Bearer $T" -H 'content-type: application/json' ${3:+-d "$3"}; }
code() { curl -s -o /tmp/deps-body -w '%{http_code}' -X "$1" "$H/tasks$2" -H "Authorization: Bearer $T" -H 'content-type: application/json' ${3:+-d "$3"}; }
idof() { python3 -c "import sys,json;d=json.load(sys.stdin);print((d.get('task') or d)['id'])"; }

echo "--- création d'une chaîne A → B → C"
A=$(api POST "" '{"title":"TEST deps A : réserver la salle"}' | idof)
B=$(api POST "" "{\"title\":\"TEST deps B : envoyer les invitations\",\"dependsOn\":[$A]}" | idof)
C3=$(api POST "" "{\"title\":\"TEST deps C : imprimer les badges\",\"status\":\"doing\",\"dependsOn\":[$B,$A]}" | idof)
echo "   ids A=$A B=$B C=$C3 ; liens en base : $(sql "SELECT string_agg(task_id||'<-'||depends_on_id, ' ' ORDER BY task_id, depends_on_id) FROM task_dependencies WHERE task_id IN ($A,$B,$C3)")"
echo "   GET /tasks renvoie dependsOn : $(api GET "" | python3 -c "import sys,json;d={t['id']:t['dependsOn'] for t in json.load(sys.stdin)['tasks']};print({k:d[k] for k in ($A,$B,$C3)})")"

echo "--- refus"
echo "   boucle directe A dépend de B : HTTP $(code PATCH /$A "{\"dependsOn\":[$B]}") $(cat /tmp/deps-body)"
echo "   boucle indirecte A dépend de C : HTTP $(code PATCH /$A "{\"dependsOn\":[$C3]}") $(cat /tmp/deps-body)"
echo "   A dépend de A : HTTP $(code PATCH /$A "{\"dependsOn\":[$A]}") $(cat /tmp/deps-body)"
echo "   tâche inexistante : HTTP $(code PATCH /$A '{"dependsOn":[99999999]}') $(cat /tmp/deps-body)"
echo "   pas une liste : HTTP $(code PATCH /$A '{"dependsOn":"3"}') $(cat /tmp/deps-body)"
echo "   création avec dépendance invalide n'ajoute pas de tâche : HTTP $(code POST "" '{"title":"TEST deps X","dependsOn":[0]}') ; tâches X en base : $(sql "SELECT COUNT(*) FROM tasks WHERE title='TEST deps X'")"
echo "   liens inchangés après les refus : $(sql "SELECT string_agg(task_id||'<-'||depends_on_id, ' ' ORDER BY task_id, depends_on_id) FROM task_dependencies WHERE task_id IN ($A,$B,$C3)")"

echo "--- modification sans toucher aux dépendances (dependsOn absent) : les garde"
api PATCH /$B '{"priority":"high"}' >/dev/null
echo "   B dépend toujours de A : $(sql "SELECT COUNT(*) FROM task_dependencies WHERE task_id=$B AND depends_on_id=$A")"
echo "--- remplacement : C ne dépend plus que de B"
api PATCH /$C3 "{\"dependsOn\":[$B]}" >/dev/null
echo "   liens de C : $(sql "SELECT string_agg(depends_on_id::text, ',') FROM task_dependencies WHERE task_id=$C3")"

echo "--- suppression de B : ses liens disparaissent"
echo "   HTTP $(code DELETE /$B) ; liens restants avec B : $(sql "SELECT COUNT(*) FROM task_dependencies WHERE task_id=$B OR depends_on_id=$B")"
echo "--- nettoyage"
api DELETE /$A >/dev/null; api DELETE /$C3 >/dev/null
echo "   tâches TEST restantes : $(sql "SELECT COUNT(*) FROM tasks WHERE title LIKE 'TEST deps%'") ; liens totaux : $(sql "SELECT COUNT(*) FROM task_dependencies")"
$C logs --tail 60 backend 2>&1 | grep -iE "error|erreur" | tail -3
echo "TEST TERMINE"
