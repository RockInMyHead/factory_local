import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { COOKIE_CONSENT_CHANGE_EVENT, getCookieConsent } from '@/lib/cookieConsent';
import { trackHomeStage } from '@/lib/homeAnalytics';

export function HomeVisitTracker() {
  const location = useLocation();
  const [accepted, setAccepted] = useState(() => getCookieConsent() === 'accepted');
  const last = useRef('');
  useEffect(() => {
    const update = () => {
      const consent = getCookieConsent() === 'accepted'; setAccepted(consent);
      if (!consent) { last.current = ''; try { localStorage.removeItem('of-analytics-visitor'); sessionStorage.removeItem('of-analytics-session'); } catch { /* Storage disabled. */ } }
    };
    window.addEventListener(COOKIE_CONSENT_CHANGE_EVENT, update);
    return () => window.removeEventListener(COOKIE_CONSENT_CHANGE_EVENT, update);
  }, []);
  useEffect(() => {
    if (!accepted || !['/', '/demo'].includes(location.pathname) || last.current === location.key) return;
    try {
      last.current = location.key;
      trackHomeStage(location.pathname === '/' ? 'home' : 'demo');
    } catch { /* Analytics must never interrupt the site. */ }
  }, [accepted, location.pathname, location.key]);
  return null;
}
