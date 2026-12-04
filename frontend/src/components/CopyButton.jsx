import { useEffect, useRef, useState } from 'react';

// Copie dans le presse-papiers avec un retour « Copié », aussi annoncé aux lecteurs d'écran (zone role="status").
// Le bouton reste actif pendant le retour (copier deux fois est sans risque) ; un nouveau clic relance le délai.
export default function CopyButton({ text, label = 'Copier' }) {
  const [status, setStatus] = useState(''); // '', 'copied', 'failed'
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(text);
      setStatus('copied');
    } catch {
      setStatus('failed'); // presse-papiers indisponible (HTTP, permissions) : copie à la main
    }
    timer.current = setTimeout(() => setStatus(''), 2000);
  };
  return (
    <>
      <button type="button" className="btn btn-outline btn-sm" onClick={copy}>
        {status === 'copied' ? 'Copié ✓' : label}
      </button>
      <span role="status" className="sr-only">
        {status === 'copied' ? 'Copié dans le presse-papiers' : status === 'failed' ? 'Copie impossible, sélectionne le texte à la main' : ''}
      </span>
    </>
  );
}
