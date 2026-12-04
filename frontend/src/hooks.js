import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { errorMessage } from './api';

// Filtres et tri dans l'URL : updateParams({ cle: valeur }) remplace l'entrée d'historique en cours ;
// une valeur null, undefined ou vide retire la clé, sauf keepEmpty (vide gardé : « toutes les périodes »).
export function useUrlParams(keepEmpty) {
  const [params, setParams] = useSearchParams();
  const updateParams = (changes) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null || value === undefined || (value === '' && key !== keepEmpty)) next.delete(key);
      else next.set(key, value);
    }
    setParams(next, { replace: true });
  };
  return [params, updateParams];
}

// Action d'une fenêtre : busy pendant l'appel, message d'erreur en cas d'échec. Après un succès, busy reste vrai
// (la fenêtre se ferme), sauf stayOpen : la fenêtre reste ouverte et redevient utilisable.
export function useRun(stayOpen = false) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (action, fallback) => {
    setBusy(true);
    setError('');
    try {
      await action();
      if (stayOpen) setBusy(false);
    } catch (err) {
      setError(errorMessage(err, fallback));
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}
