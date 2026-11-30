// Adresses publiques de Périclès vues par les assistants IA : l'adresse principale (PUBLIC_URL) et, pendant
// une transition, d'anciennes adresses (LEGACY_PUBLIC_URLS, ex : https://erp.arece.eu) encore relayées vers
// Périclès. Un assistant connecté à l'ancienne adresse a mémorisé son serveur MCP (<ancienne>/mcp) et ses
// métadonnées OAuth (émetteur, /token…) : on lui sert des métadonnées cohérentes avec l'hôte qu'il appelle,
// sans quoi il refuse la connexion. Les nouvelles connexions passent par l'adresse principale.
// Logique pure (aucun accès à la base) : testée dans test/mcp-origins.test.js.

const trimUrl = (url) => String(url || '').trim().replace(/\/+$/, '');

// Le SDK MCP exige un émetteur HTTPS (sauf localhost), sans chemin, requête ni fragment
function legacyOrigin(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const local = ['localhost', '127.0.0.1'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return null;
  if (url.pathname !== '/' || url.search || url.hash || url.username || url.password) return null;
  return url.origin;
}

// LEGACY_PUBLIC_URLS : liste séparée par des virgules ; entrées invalides ignorées (avec avertissement)
function parseLegacyUrls(value, primary, warn = console.warn) {
  const out = [];
  for (const raw of String(value || '').split(',')) {
    const trimmed = trimUrl(raw);
    if (!trimmed) continue;
    const origin = legacyOrigin(trimmed);
    if (!origin) {
      warn(`LEGACY_PUBLIC_URLS : adresse ignorée (HTTPS, sans chemin) : ${trimmed}`);
      continue;
    }
    if (origin !== primary && !out.includes(origin)) out.push(origin);
  }
  return out;
}

// Hôte demandé par le client. Derrière Caddy, X-Forwarded-Host reprend l'hôte d'origine ; à défaut, Host.
// Valeur non fiable par nature : elle ne sert qu'à choisir parmi les adresses connues (jamais à en fabriquer une).
function requestHost(req) {
  const headers = (req && req.headers) || {};
  const forwarded = headers['x-forwarded-host'];
  const first = String((Array.isArray(forwarded) ? forwarded[0] : forwarded) || '').split(',')[0].trim();
  return (first || String(headers.host || '').trim()).toLowerCase();
}

const hostOf = (url) => {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return null;
  }
};

function createOrigins(publicUrl, legacyValue, warn) {
  const primary = trimUrl(publicUrl);
  const legacy = parseLegacyUrls(legacyValue, primary, warn);
  const all = [primary, ...legacy];
  const byHost = new Map();
  for (const url of all) {
    const host = hostOf(url);
    if (host && !byHost.has(host)) byHost.set(host, url);
  }

  // Adresse connue correspondant à un hôte (port par défaut toléré), sinon l'adresse principale
  const forHost = (host) => {
    const h = String(host || '').toLowerCase();
    return byHost.get(h) || byHost.get(h.replace(/:(443|80)$/, '')) || primary;
  };

  // Émetteur à renvoyer (paramètre iss) au retour de la page « Autoriser » : celui des métadonnées que
  // l'assistant a lues au début de la connexion, mémorisé avec la demande. Demandes plus anciennes :
  // déduit de la ressource demandée (<adresse>/mcp), sinon l'adresse principale.
  const issuerFor = (params) => {
    if (params?.issuer && all.includes(params.issuer)) return params.issuer;
    if (params?.resource) {
      try {
        const origin = new URL(params.resource).origin;
        const known = all.find((url) => url.toLowerCase() === origin);
        if (known) return known;
      } catch {
        /* ressource illisible : adresse principale */
      }
    }
    return primary;
  };

  return { primary, legacy, all, forHost, forRequest: (req) => forHost(requestHost(req)), issuerFor };
}

// Métadonnées de ressource protégée (RFC 9728) servies sur une adresse donnée : la ressource et le serveur
// d'autorisation sont ceux de cette adresse ; la documentation renvoie toujours vers l'adresse principale.
function protectedResourceMetadata(base, { primary, scope, name }) {
  return {
    resource: `${base}/mcp`,
    authorization_servers: [base],
    scopes_supported: [scope],
    bearer_methods_supported: ['header'],
    resource_name: name,
    resource_documentation: `${primary}/connexion`,
  };
}

module.exports = { createOrigins, parseLegacyUrls, requestHost, protectedResourceMetadata };
