// Changement d'adresse (erp.arece.eu → pericles.arece.eu) : choix des métadonnées OAuth selon l'hôte appelé
const test = require('node:test');
const assert = require('node:assert/strict');
const { createOrigins, parseLegacyUrls, requestHost, protectedResourceMetadata } = require('../src/mcp/origins');

const NEW = 'https://pericles.arece.eu';
const OLD = 'https://erp.arece.eu';
const silent = () => {};

test('anciennes adresses : liste nettoyée, entrées invalides ou en double ignorées', () => {
  const warnings = [];
  const legacy = parseLegacyUrls(
    ` ${OLD}/ ,https://ERP.arece.eu,, http://erp.arece.eu, https://erp.arece.eu/mcp, pas-une-url, ${NEW}`,
    NEW,
    (msg) => warnings.push(msg)
  );
  assert.deepEqual(legacy, [OLD]);
  assert.equal(warnings.length, 3); // http hors localhost, chemin, adresse illisible
  assert.deepEqual(parseLegacyUrls(undefined, NEW, silent), []);
  assert.deepEqual(parseLegacyUrls('', NEW, silent), []);
  assert.deepEqual(parseLegacyUrls('http://localhost:8080', NEW, silent), ['http://localhost:8080']);
});

test('hôte demandé : X-Forwarded-Host (Caddy) puis Host', () => {
  assert.equal(requestHost({ headers: { host: 'backend:3000', 'x-forwarded-host': 'ERP.arece.eu' } }), 'erp.arece.eu');
  assert.equal(requestHost({ headers: { 'x-forwarded-host': 'erp.arece.eu, autre.exemple' } }), 'erp.arece.eu');
  assert.equal(requestHost({ headers: { host: 'pericles.arece.eu' } }), 'pericles.arece.eu');
  assert.equal(requestHost({ headers: {} }), '');
  assert.equal(requestHost(undefined), '');
});

test('adresse servie selon l’hôte : ancienne si connue, principale sinon', () => {
  const origins = createOrigins(`${NEW}/`, OLD, silent);
  assert.equal(origins.primary, NEW);
  assert.deepEqual(origins.all, [NEW, OLD]);
  assert.equal(origins.forHost('erp.arece.eu'), OLD);
  assert.equal(origins.forHost('erp.arece.eu:443'), OLD);
  assert.equal(origins.forHost('pericles.arece.eu'), NEW);
  assert.equal(origins.forHost('backend:3000'), NEW);
  assert.equal(origins.forHost('evil.example'), NEW);
  assert.equal(origins.forRequest({ headers: { host: 'backend:3000', 'x-forwarded-host': 'erp.arece.eu' } }), OLD);

  // Sans LEGACY_PUBLIC_URLS : toujours l'adresse principale
  const seule = createOrigins(NEW, undefined, silent);
  assert.deepEqual(seule.all, [NEW]);
  assert.equal(seule.forHost('erp.arece.eu'), NEW);
});

test('paramètre iss au retour de « Autoriser » : émetteur vu par l’assistant', () => {
  const origins = createOrigins(NEW, OLD, silent);
  assert.equal(origins.issuerFor({ issuer: OLD, resource: `${OLD}/mcp` }), OLD);
  assert.equal(origins.issuerFor({ issuer: NEW, resource: `${NEW}/mcp` }), NEW);
  // Demande enregistrée avant la mise à jour (sans émetteur) : déduit de la ressource
  assert.equal(origins.issuerFor({ resource: `${OLD}/mcp` }), OLD);
  assert.equal(origins.issuerFor({ resource: null }), NEW);
  // Valeurs inconnues ou illisibles : adresse principale
  assert.equal(origins.issuerFor({ issuer: 'https://evil.example', resource: 'https://evil.example/mcp' }), NEW);
  assert.equal(origins.issuerFor({ resource: 'pas une url' }), NEW);
  // Transition terminée (LEGACY_PUBLIC_URLS vidée) : plus d'ancien émetteur
  assert.equal(createOrigins(NEW, '', silent).issuerFor({ issuer: OLD, resource: `${OLD}/mcp` }), NEW);
});

test('métadonnées de ressource protégée cohérentes avec l’adresse servie', () => {
  const opts = { primary: NEW, scope: 'erp', name: 'Périclès (ARECE)' };
  const old = protectedResourceMetadata(OLD, opts);
  assert.equal(old.resource, `${OLD}/mcp`);
  assert.deepEqual(old.authorization_servers, [OLD]);
  assert.deepEqual(old.scopes_supported, ['erp']);
  assert.equal(old.resource_documentation, `${NEW}/connexion`);
  const current = protectedResourceMetadata(NEW, opts);
  assert.equal(current.resource, `${NEW}/mcp`);
  assert.deepEqual(current.authorization_servers, [NEW]);
});
