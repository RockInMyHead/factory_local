import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import pages from '../../../seo-pages.json';
import { socialImages } from './socialImages';

const BASE_URL = 'https://open-factory.ru';
const DEFAULT_TITLE = 'Open Factory — умный склад';

function setMeta(selector: string, attribute: string, value: string) {
  let element = document.head.querySelector<HTMLMetaElement>(selector);
  if (!element) {
    element = document.createElement('meta');
    if (attribute === 'name') element.name = selector.match(/name="([^"]+)"/)?.[1] ?? '';
    else element.setAttribute('property', selector.match(/property="([^"]+)"/)?.[1] ?? '');
    document.head.appendChild(element);
  }
  element.content = value;
}

export function RouteSeo() {
  const { pathname } = useLocation();

  useEffect(() => {
    const normalizedPath = pathname === '/' ? '/' : pathname.replace(/\/$/, '');
    const page = pages.find((entry) => entry.path === normalizedPath);
    const title = page?.title ?? DEFAULT_TITLE;
    const description = page?.description ?? 'Рабочее пространство Open Factory.';
    document.title = title;
    setMeta('meta[name="description"]', 'name', description);
    setMeta('meta[name="robots"]', 'name', page?.indexable ? 'index, follow' : 'noindex, nofollow');
    setMeta('meta[property="og:title"]', 'property', title);
    setMeta('meta[property="og:description"]', 'property', description);
    setMeta('meta[property="og:url"]', 'property', `${BASE_URL}${normalizedPath}`);
    const image = page?.imageAsset ? socialImages[page.imageAsset] : undefined;
    if (image) {
      setMeta('meta[property="og:image"]', 'property', new URL(image, BASE_URL).href);
      setMeta('meta[property="og:image:alt"]', 'property', title);
      setMeta('meta[property="og:image:width"]', 'property', '1200');
      setMeta('meta[property="og:image:height"]', 'property', '800');
      setMeta('meta[name="twitter:image"]', 'name', new URL(image, BASE_URL).href);
      setMeta('meta[name="twitter:card"]', 'name', 'summary_large_image');
    } else {
      document.head.querySelectorAll('meta[property^="og:image"],meta[name="twitter:image"]').forEach(element => element.remove());
      setMeta('meta[name="twitter:card"]', 'name', 'summary');
    }
    let canonical = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (page?.indexable) {
      if (!canonical) {
        canonical = document.createElement('link');
        canonical.rel = 'canonical';
        document.head.appendChild(canonical);
      }
      canonical.href = `${BASE_URL}${normalizedPath}`;
    } else {
      canonical?.remove();
    }
  }, [pathname]);

  return null;
}
