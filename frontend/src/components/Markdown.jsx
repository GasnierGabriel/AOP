import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import Modal from './Modal';
import { loadWikiImage, parseWikiImage } from '../wikiImages';

marked.setOptions({ gfm: true, breaks: true }); // tableaux, listes de tâches ; retour à la ligne = <br>

// Image transparente affichée le temps que l'image du wiki arrive (sa place est réservée : largeur et hauteur connues)
const PLACEHOLDER = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';

// Liens externes dans un nouvel onglet, sans accès à la page d'origine
// Images : chargées seulement à l'approche de l'écran, décodées sans bloquer, sans transmettre la page d'origine ;
// images du wiki (/api/wiki/images/…) : chargées avec la session du membre (voir wikiImages.js)
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A' && /^https?:\/\//i.test(node.getAttribute('href') || '')) {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
  }
  if (node.tagName === 'IMG') {
    node.setAttribute('loading', 'lazy');
    node.setAttribute('decoding', 'async');
    node.setAttribute('referrerpolicy', 'no-referrer');
    const wiki = parseWikiImage(node.getAttribute('src'));
    if (wiki) {
      node.setAttribute('data-wiki-image', wiki.id);
      node.setAttribute('src', PLACEHOLDER);
      node.classList.add('wiki-img', 'is-loading');
      if (wiki.width && wiki.height) {
        node.setAttribute('width', String(wiki.width));
        node.setAttribute('height', String(wiki.height));
      }
    }
  }
});

// Ancre d'un titre, comme sur Wikipedia / GitHub : « Règlement FSUK » → reglement-fsuk
// (même règle que l'outil MCP wiki_lire, dans backend/src/mcp/tools.js)
export function headingAnchor(text) {
  return (
    String(text)
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'section'
  );
}

const RESERVED_IDS = new Set(['root']); // identifiants déjà utilisés par l'application

// Encadrés : > [!INFO] / [!ASTUCE] / [!IMPORTANT] / [!ATTENTION] / [!DANGER] (et leurs équivalents GitHub en anglais),
// suivis d'un titre facultatif sur la même ligne
const CALLOUTS = {
  info: { icon: 'ℹ️', title: 'À savoir' },
  tip: { icon: '💡', title: 'Astuce' },
  important: { icon: '📌', title: 'Important' },
  warning: { icon: '⚠️', title: 'Attention' },
  danger: { icon: '⛔', title: 'Danger' },
};
const CALLOUT_ALIASES = {
  note: 'info', info: 'info', tip: 'tip', astuce: 'tip', important: 'important',
  warning: 'warning', attention: 'warning', caution: 'danger', danger: 'danger',
};

function enhanceCallouts(root) {
  root.querySelectorAll('blockquote').forEach((quote) => {
    const first = quote.firstElementChild;
    const textNode = first?.tagName === 'P' ? first.firstChild : null;
    const match = textNode?.nodeType === 3 ? /^\s*\[!([a-zé]+)\][ \t]*([^\n]*)/i.exec(textNode.textContent) : null;
    const type = match && CALLOUT_ALIASES[match[1].toLowerCase()];
    if (!type) return;
    const rest = textNode.textContent.slice(match[0].length).replace(/^\n/, '');
    textNode.textContent = rest;
    if (!rest && textNode.nextSibling?.nodeName === 'BR') textNode.nextSibling.remove();
    if (!first.textContent.trim() && !first.querySelector('img')) first.remove();

    const box = document.createElement('div');
    box.className = `callout callout-${type}`;
    box.setAttribute('role', 'note');
    const title = document.createElement('p');
    title.className = 'callout-title';
    const icon = document.createElement('span');
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = CALLOUTS[type].icon;
    title.append(icon, ` ${match[2].trim() || CALLOUTS[type].title}`);
    box.append(title, ...quote.childNodes);
    quote.replaceWith(box);
  });
}

// Image seule dans son paragraphe, avec un texte alternatif : affichée comme une figure légendée
function enhanceFigures(root) {
  root.querySelectorAll('p').forEach((p) => {
    const children = [...p.childNodes].filter((n) => !(n.nodeType === 3 && !n.textContent.trim()));
    const img = children.length === 1 && children[0].nodeName === 'IMG' ? children[0] : null;
    if (!img) return;
    const figure = document.createElement('figure');
    figure.className = 'markdown-figure';
    figure.append(img);
    const alt = (img.getAttribute('alt') || '').trim();
    if (alt && !/^image$/i.test(alt)) {
      const caption = document.createElement('figcaption');
      caption.textContent = alt;
      figure.append(caption);
    }
    p.replaceWith(figure);
  });
}

// Ajoute un identifiant et un lien « # » à chaque titre, les encadrés et les figures ; renvoie aussi le sommaire
function enhance(html) {
  const template = document.createElement('template');
  template.innerHTML = html;
  enhanceCallouts(template.content);
  enhanceFigures(template.content);
  const seen = new Set(RESERVED_IDS);
  const toc = [];
  template.content.querySelectorAll('h1, h2, h3, h4, h5, h6').forEach((h) => {
    const text = h.textContent.trim();
    const base = headingAnchor(text);
    let id = base;
    for (let n = 2; seen.has(id); n += 1) id = `${base}-${n}`; // titres identiques : -2, -3…
    seen.add(id);
    h.id = id;
    const link = document.createElement('a');
    link.className = 'heading-anchor';
    link.href = `#${id}`;
    link.setAttribute('aria-label', `Lien vers la section « ${text} »`);
    link.title = 'Copier le lien vers cette section';
    link.textContent = '#';
    h.appendChild(link);
    toc.push({ id, text, level: Number(h.tagName[1]) });
  });
  return { html: template.innerHTML, toc };
}

// Mermaid (lourd) n'est chargé que si une page contient un diagramme
let mermaidPromise = null;
function loadMermaid() {
  if (!mermaidPromise) {
    mermaidPromise = import('mermaid').then(({ default: mermaid }) => {
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict', // pas de HTML ni de clics/scripts dans les libellés
        htmlLabels: false, // libellés en texte SVG : rien de HTML à injecter, et ils survivent au nettoyage DOMPurify
        flowchart: { htmlLabels: false },
        theme: 'base',
        fontFamily: 'Poppins, Arial, sans-serif',
        themeVariables: {
          primaryColor: '#e8ecf5',
          primaryBorderColor: '#000f2e',
          primaryTextColor: '#000f2e',
          lineColor: '#000f2e',
          secondaryColor: '#fde8ea',
          tertiaryColor: '#f3f4f7',
        },
      });
      return mermaid;
    });
  }
  return mermaidPromise;
}

let diagramCount = 0;

// Remplace les blocs ```mermaid par le diagramme rendu ; en cas d'erreur, garde le code et affiche l'erreur
async function renderDiagrams(container, isCancelled) {
  const blocks = [...container.querySelectorAll('pre > code.language-mermaid')];
  if (blocks.length === 0) return;
  const mermaid = await loadMermaid();
  for (const code of blocks) {
    if (isCancelled()) return;
    const pre = code.parentElement;
    const source = code.textContent;
    diagramCount += 1;
    const id = `mermaid-${diagramCount}`;
    try {
      const { svg } = await mermaid.render(id, source);
      if (isCancelled() || !pre.isConnected) return;
      const figure = document.createElement('div');
      figure.className = 'mermaid-diagram';
      figure.innerHTML = DOMPurify.sanitize(svg, { USE_PROFILES: { html: true, svg: true, svgFilters: true }, ADD_TAGS: ['foreignObject'] });
      pre.replaceWith(figure);
    } catch (err) {
      document.getElementById(`d${id}`)?.remove(); // conteneur temporaire laissé par mermaid en cas d'erreur
      if (isCancelled() || !pre.isConnected) return;
      const message = document.createElement('p');
      message.className = 'mermaid-error';
      message.textContent = `Diagramme Mermaid invalide : ${String(err?.message || err).split('\n')[0]}`;
      pre.after(message);
    }
  }
}

// Images du wiki : téléchargées avec la session, puis affichées (une seule fois par image et par visite)
function loadImages(container, isCancelled) {
  container.querySelectorAll('img[data-wiki-image]').forEach((img) => {
    loadWikiImage(img.dataset.wikiImage).then(
      (url) => {
        if (isCancelled() || !img.isConnected) return;
        img.src = url;
        img.classList.remove('is-loading');
      },
      () => {
        if (isCancelled() || !img.isConnected) return;
        img.classList.remove('is-loading');
        img.classList.add('is-broken');
        img.title = 'Image introuvable';
      }
    );
  });
}

// Fait défiler jusqu'au titre visé par l'adresse (#ancre), une fois le contenu affiché
function scrollToHash(container) {
  const hash = window.location.hash.slice(1);
  if (!hash || !container) return;
  let id = hash;
  try {
    id = decodeURIComponent(hash);
  } catch {
    // ancre mal encodée : on la cherche telle quelle
  }
  const target = container.querySelector(`[id="${CSS.escape(id)}"]`);
  if (target) target.scrollIntoView({ block: 'start' });
}

// Sommaire ; la section en cours de lecture y est mise en évidence
function Toc({ items, active }) {
  const min = Math.min(...items.map((i) => i.level));
  return (
    <nav className="markdown-toc" aria-label="Sommaire">
      <strong>Sommaire</strong>
      <ol>
        {items.map((i) => (
          <li key={i.id} style={{ paddingLeft: `${(i.level - min) * 0.9}em` }}>
            <a href={`#${i.id}`} className={active === i.id ? 'is-active' : undefined} aria-current={active === i.id ? 'location' : undefined}>
              {i.text}
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}

// Rendu Markdown, nettoyé (aucun script ni HTML dangereux, même si le texte en contient), avec ancres sur les titres,
// encadrés, figures légendées, images du wiki, sommaire facultatif (toc) dès 3 titres, et diagrammes Mermaid.
// Un clic sur une image l'agrandit.
export default function Markdown({ source, toc = false }) {
  const { html, toc: items } = useMemo(() => enhance(DOMPurify.sanitize(marked.parse(source || ''))), [source]);
  const ref = useRef(null);
  const navigate = useNavigate();
  const { hash } = useLocation();
  const [zoom, setZoom] = useState(null); // { src, alt }
  const [active, setActive] = useState(null);
  const showToc = toc && items.length >= 3;

  useEffect(() => {
    if (!ref.current) return undefined;
    let cancelled = false;
    loadImages(ref.current, () => cancelled);
    scrollToHash(ref.current);
    // Petit délai : dans l'aperçu de l'éditeur, on ne redessine pas à chaque touche
    const timer = setTimeout(
      () =>
        renderDiagrams(ref.current, () => cancelled)
          .then(() => !cancelled && scrollToHash(ref.current)) // les diagrammes décalent la page
          .catch(() => {}),
      250
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [html]);

  // Lien interne vers une autre ancre de la même page (navigation sans rechargement)
  useEffect(() => {
    scrollToHash(ref.current);
  }, [hash]);

  // Section en cours de lecture : le dernier titre passé sous la barre de navigation
  useEffect(() => {
    if (!showToc || !ref.current) return undefined;
    const headings = [...ref.current.querySelectorAll('h1[id], h2[id], h3[id], h4[id], h5[id], h6[id]')];
    const onScroll = () => {
      let current = headings[0]?.id || null;
      for (const h of headings) {
        if (h.getBoundingClientRect().top <= 120) current = h.id;
        else break;
      }
      setActive(current);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [html, showToc]);

  // « # » d'un titre : copie le lien de la section ; liens internes (/wiki/…) : navigation sans recharger l'appli ;
  // image : agrandie
  const onClick = (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const img = e.target.closest('img');
    if (img && !e.target.closest('a') && !img.classList.contains('is-loading') && !img.classList.contains('is-broken')) {
      setZoom({ src: img.currentSrc || img.src, alt: img.getAttribute('alt') || '' });
      return;
    }
    const link = e.target.closest('a');
    if (!link) return;
    if (link.classList.contains('heading-anchor')) {
      const url = `${window.location.origin}${window.location.pathname}${link.getAttribute('href')}`;
      navigator.clipboard?.writeText(url).then(
        () => {
          link.classList.add('copied');
          link.setAttribute('aria-label', 'Lien copié');
          setTimeout(() => {
            link.classList.remove('copied');
            link.setAttribute('aria-label', `Lien vers la section « ${link.parentElement?.textContent.replace(/#$/, '').trim()} »`);
          }, 1500);
        },
        () => {}
      );
      return; // le navigateur suit l'ancre normalement
    }
    const href = link.getAttribute('href') || '';
    if (href.startsWith('/') && !href.startsWith('//') && !link.target) {
      e.preventDefault();
      navigate(href);
    }
  };

  if (!source?.trim()) return <p className="muted">Cette page est vide pour l'instant.</p>;
  return (
    <div className={showToc ? 'markdown-with-toc' : undefined}>
      {showToc && <Toc items={items} active={active} />}
      <div ref={ref} className="markdown" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />
      {zoom && (
        <Modal onClose={() => setZoom(null)} className="photo-viewer image-zoom" labelledBy="image-zoom-title">
          <div className="photo-viewer-bar">
            <p id="image-zoom-title" className="photo-viewer-title">
              {zoom.alt || 'Image'}
            </p>
            <div className="photo-viewer-actions">
              <button type="button" className="btn btn-ghost btn-sm photo-viewer-close" onClick={() => setZoom(null)} aria-label="Fermer" data-autofocus>
                ✕
              </button>
            </div>
          </div>
          <div className="photo-viewer-stage" onClick={() => setZoom(null)}>
            <img src={zoom.src} alt={zoom.alt} className="photo-viewer-img" />
          </div>
        </Modal>
      )}
    </div>
  );
}
