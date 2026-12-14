import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { COOKIE_CONSENT_CHANGE_EVENT, getCookieConsent, type CookieConsentValue } from '@/lib/cookieConsent';

export const YANDEX_METRIKA_ID = 113338544;
const SCRIPT_ID = 'yandex-metrika-script';

type MetrikaCall = [number, string, ...unknown[]];
type MetrikaFunction = ((...args: MetrikaCall) => void) & { a?: MetrikaCall[]; l?: number };

declare global {
  interface Window {
    ym?: MetrikaFunction;
  }
}

export function YandexMetrika() {
  const { pathname, search } = useLocation();
  const [accepted, setAccepted] = useState(() => getCookieConsent() === 'accepted');
  const initialized = useRef(false);
  const previousUrl = useRef<string | null>(null);

  useEffect(() => {
    const onConsentChange = (event: Event) => {
      const value = (event as CustomEvent<CookieConsentValue>).detail;
      if (value === 'rejected' && initialized.current) {
        // An already loaded third-party script cannot be reliably unloaded.
        window.location.reload();
        return;
      }
      setAccepted(value === 'accepted');
    };
    window.addEventListener(COOKIE_CONSENT_CHANGE_EVENT, onConsentChange);
    return () => window.removeEventListener(COOKIE_CONSENT_CHANGE_EVENT, onConsentChange);
  }, []);

  useEffect(() => {
    if (!accepted) return;

    const url = `${window.location.origin}${pathname}${search}`;
    if (!initialized.current) {
      initialized.current = true;
      if (!window.ym) {
        const queued: MetrikaFunction = (...args) => { (queued.a ||= []).push(args); };
        queued.l = Date.now();
        window.ym = queued;
      }
      if (!document.getElementById(SCRIPT_ID)) {
        const script = document.createElement('script');
        script.id = SCRIPT_ID;
        script.src = `https://mc.yandex.ru/metrika/tag.js?id=${YANDEX_METRIKA_ID}`;
        script.async = true;
        document.head.appendChild(script);
      }
      window.ym(YANDEX_METRIKA_ID, 'init', {
        ssr: true,
        webvisor: true,
        clickmap: true,
        ecommerce: 'dataLayer',
        referrer: document.referrer,
        url,
        accurateTrackBounce: true,
      });
      previousUrl.current = url;
      return;
    }

    if (previousUrl.current !== url) {
      window.ym?.(YANDEX_METRIKA_ID, 'hit', url, { title: document.title, referer: previousUrl.current });
      previousUrl.current = url;
    }
  }, [accepted, pathname, search]);

  return null;
}
