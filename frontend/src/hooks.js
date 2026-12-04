import { useSearchParams } from 'react-router-dom';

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
