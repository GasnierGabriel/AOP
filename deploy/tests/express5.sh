#!/usr/bin/env bash
# Express 5 sur la PREVIEW : corps de requête, erreurs, 404, MCP, OAuth, redirections, limites de débit
cd ~/arece-preview
C="docker compose -p arece-preview -f docker-compose.preview.yml"
sql() { $C exec -T postgres psql -U arece -d arece_db -tAc "$1" </dev/null; }
H=http://localhost:8081
B=$(sql "SELECT id FROM users WHERE is_bureau AND status <> 'prospect' ORDER BY id LIMIT 1")
J=$($C exec -T backend node -e "require('./src/auth').issueToken($B).then(t=>{console.log(t);process.exit(0)})" </dev/null)
c() { curl -s -o /tmp/e5 -w '%{http_code}' "$@"; }

echo "--- version : express $($C exec -T backend node -e "console.log(require('express/package.json').version)" </dev/null) ; copies : $($C exec -T backend sh -c 'find node_modules -path "*/express/package.json" | wc -l' </dev/null) ; async-errors : $($C exec -T backend sh -c 'ls node_modules | grep -c express-async-errors' </dev/null)"
echo "--- corps de requête"
echo "   POST sans corps ni Content-Type : $(c -X POST $H/api/tasks -H "Authorization: Bearer $J") $(cat /tmp/e5)"
echo "   POST text/plain : $(c -X POST $H/api/tresorerie/operations -H "Authorization: Bearer $J" -H 'Content-Type: text/plain' -d 'x') $(cat /tmp/e5)"
echo "   JSON invalide : $(c -X POST $H/api/tasks -H "Authorization: Bearer $J" -H 'Content-Type: application/json' -d '{x') $(cat /tmp/e5)"
python3 -c "print('{\"title\":\"' + 'a'*600000 + '\"}')" > /tmp/e5big
echo "   trop gros : $(c -X POST $H/api/tasks -H "Authorization: Bearer $J" -H 'Content-Type: application/json' --data-binary @/tmp/e5big) $(cat /tmp/e5)"
echo "   login sans corps : $(c -X POST $H/api/auth/login) $(cat /tmp/e5)"
echo "   login faux : $(c -X POST $H/api/auth/login -H 'Content-Type: application/json' -d '{"email":"zz@example.org","password":"x"}') $(cat /tmp/e5)"
echo "   avatar sans image : $(c -X POST $H/api/annuaire/profile/avatar -H "Authorization: Bearer $J") $(cat /tmp/e5 | head -c 120)"
echo "--- routes"
echo "   route inconnue : $(c $H/api/nimporte/quoi) $(cat /tmp/e5)"
echo "   sans session : $(c $H/api/tasks) $(cat /tmp/e5)"
echo "   santé : $(c $H/api/health) $(cat /tmp/e5)"
echo "   wiki (requête) : $(c "$H/api/wiki/pages?q=a&tri=titre" -H "Authorization: Bearer $J")"
echo "   trésorerie historique ?limite : $(c "$H/api/tresorerie/historique?limite=3" -H "Authorization: Bearer $J") $(python3 -c "import json;d=json.load(open('/tmp/e5'));print(len(d.get('log', d.get('entries', d)) if isinstance(d,dict) else d))" 2>/dev/null)"
echo "   site (SPA) : $(c $H/taches)"
echo "--- identifiants d'URL invalides (attendu : 400/404, jamais 500)"
for id in abc 99999999999; do
  echo "   $id : opération $(c -X PATCH $H/api/tresorerie/operations/$id -H "Authorization: Bearer $J" -H 'Content-Type: application/json' -d '{"label":"x"}')"     "compte $(c -X DELETE $H/api/tresorerie/comptes/$id -H "Authorization: Bearer $J")"     "catégorie $(c -X DELETE $H/api/tresorerie/categories/$id -H "Authorization: Bearer $J")"     "commande $(c -X DELETE $H/api/commandes/$id -H "Authorization: Bearer $J")"     "note $(c $H/api/notes-de-frais/$id -H "Authorization: Bearer $J") $(c -X DELETE $H/api/notes-de-frais/$id -H "Authorization: Bearer $J")"     "wiki $(c -X DELETE $H/api/wiki/categories/$id -H "Authorization: Bearer $J") $(c $H/api/wiki/pages/x/revisions/$id -H "Authorization: Bearer $J")"     "jeton $(c -X DELETE $H/api/mcp/jetons/$id -H "Authorization: Bearer $J")"
done
echo "--- MCP / OAuth"
echo "   métadonnées : $(c $H/.well-known/oauth-authorization-server) $(python3 -c "import json;print(json.load(open('/tmp/e5'))['authorization_endpoint'])")"
echo "   ressource : $(c $H/.well-known/oauth-protected-resource/mcp)"
echo "   /mcp sans jeton : $(curl -s -o /dev/null -D - -X POST $H/mcp -H 'Content-Type: application/json' -d '{}' | grep -iE '^HTTP|www-authenticate' | tr -d '\r' | tr '\n' ' ')"
echo "   OPTIONS /mcp : $(curl -s -o /dev/null -w '%{http_code}' -X OPTIONS $H/mcp -H 'Origin: https://claude.ai' -H 'Access-Control-Request-Method: POST')"
echo "   /authorize sans paramètres : $(c "$H/authorize")"
echo "   /register vide : $(c -X POST $H/register -H 'Content-Type: application/json' -d '{}') $(cat /tmp/e5 | head -c 100)"
echo "--- Google (redirections)"
echo "   départ : $(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' $H/api/auth/google/start | cut -c1-80)"
echo "--- limites de débit"
echo "   en-tête RateLimit sur /api/auth/login : $(curl -s -D - -o /dev/null -X POST $H/api/auth/login -H 'Content-Type: application/json' -d '{}' | grep -ciE '^ratelimit')"
echo "--- logs backend (erreurs)"
$C logs backend 2>&1 | grep -iE "error|erreur|deprecat" | grep -v "mail non configuré" | head -8
rm -f /tmp/e5 /tmp/e5big
echo "TEST TERMINE"
