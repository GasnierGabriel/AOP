import { useEffect, useState } from 'react';
import { loadWikiImage, parseWikiImage } from '../wikiImages';

// Vignette d'une page du wiki : sa première image, sinon l'emoji de sa catégorie sur un fond coloré
export default function WikiThumb({ cover, emoji }) {
  const image = parseWikiImage(cover);
  const [src, setSrc] = useState(null);

  useEffect(() => {
    if (!image) return undefined;
    let cancelled = false;
    loadWikiImage(image.id).then(
      (url) => !cancelled && setSrc(url),
      () => {}
    );
    return () => {
      cancelled = true;
    };
  }, [image?.id]);

  return (
    <span className="wiki-thumb" aria-hidden="true">
      {src ? <img src={src} alt="" decoding="async" /> : <span className="wiki-thumb-emoji">{emoji || '📄'}</span>}
    </span>
  );
}
