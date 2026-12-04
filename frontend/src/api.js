export const TOKEN_KEY = 'arece_token';

export const API_BASE = process.env.REACT_APP_API_URL || 'http://localhost:3000/api';

// Adresses refusées comme identifiant (même liste par défaut que l'API)
export const BLOCKED_EMAIL_DOMAINS = ['arece.eu', 'edu.ece.fr'];
export const isBlockedEmail = (email = '') =>
  BLOCKED_EMAIL_DOMAINS.includes(email.trim().toLowerCase().split('@').pop());

// Client de l'API sur fetch : renvoie { data } ; une erreur HTTP porte err.response = { status, data } ;
// sans réponse du serveur, err.response est absent (voir errorMessage).
async function request(method, path, body, { params, headers = {}, responseType } = {}) {
  const url = new URL(`${API_BASE}${path}`, window.location.origin);
  for (const [key, value] of Object.entries(params || {})) if (value != null) url.searchParams.set(key, value);
  const token = localStorage.getItem(TOKEN_KEY);
  const init = { method, headers: { ...headers } };
  if (token) init.headers.Authorization = `Bearer ${token}`;
  if (body instanceof Blob) init.body = body; // fichier envoyé tel quel (Content-Type fourni par l'appelant)
  else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(url, init);
  const data =
    responseType === 'blob' && res.ok
      ? await res.blob()
      : await res.text().then((text) => {
          try {
            return text ? JSON.parse(text) : '';
          } catch {
            return text;
          }
        });
  if (res.ok) return { data };

  // Session expirée / révoquée : on nettoie et on renvoie vers /login
  if (res.status === 401 && localStorage.getItem(TOKEN_KEY)) {
    localStorage.removeItem(TOKEN_KEY);
    window.location.assign('/login');
  }
  throw Object.assign(new Error(`Erreur ${res.status}`), { response: { status: res.status, data } });
}

const api = {
  get: (path, config) => request('GET', path, undefined, config),
  delete: (path, config) => request('DELETE', path, undefined, config),
  post: (path, body, config) => request('POST', path, body, config),
  put: (path, body, config) => request('PUT', path, body, config),
  patch: (path, body, config) => request('PATCH', path, body, config),
};

export function errorMessage(error, fallback = 'Une erreur est survenue') {
  if (!error.response) return 'Serveur injoignable, réessaie dans un instant';
  return error.response.data?.error || fallback;
}

export default api;
