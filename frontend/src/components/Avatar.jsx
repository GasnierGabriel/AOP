import { useState } from 'react';
import { API_BASE } from '../api';
import { initials } from '../utils';

/**
 * Photo de profil d'un membre, ou ses initiales s'il n'en a pas (ou si l'image ne charge pas).
 * url : adresse relative à l'API (« /avatars/<id> », fournie par l'API) ; décoratif : le nom est toujours écrit à côté.
 */
export default function Avatar({ url, name, className = 'avatar', title }) {
  const [broken, setBroken] = useState(null); // adresse qui n'a pas chargé
  if (url && broken !== url) {
    return (
      <img
        src={`${API_BASE}${url}`}
        alt=""
        className={`${className} avatar-photo`}
        title={title}
        loading="lazy"
        decoding="async"
        onError={() => setBroken(url)}
      />
    );
  }
  return (
    <span className={className} title={title} aria-hidden="true">
      {initials(name)}
    </span>
  );
}
