import { getCookieConsent } from './cookieConsent';

type Stage = 'home' | 'demo' | 'form_start' | 'proposal_success';
export function trackHomeStage(type: Stage) {
  if (getCookieConsent() !== 'accepted') return;
  try {
    let visitorId = localStorage.getItem('of-analytics-visitor');
    if (!visitorId) { visitorId = crypto.randomUUID(); localStorage.setItem('of-analytics-visitor', visitorId); }
    const stamp = Date.now();
    const saved = JSON.parse(sessionStorage.getItem('of-analytics-session') || 'null');
    const session = saved && stamp - saved.time < 30 * 60 * 1000 ? saved : { id: crypto.randomUUID(), time: stamp, home: false };
    if (type === 'home') session.home = true;
    if (!session.home) return;
    session.stages ||= {};
    if (type !== 'home' && session.stages[type]) return;
    session.stages[type] = true;
    session.time = stamp;
    sessionStorage.setItem('of-analytics-session', JSON.stringify(session));
    const params = new URLSearchParams(location.search);
    // Only a source label is sent: no full URL, query, campaign, form values or identity.
    const utm = params.get('utm_source') || '';
    const source = /^[a-z0-9_-]{1,40}$/i.test(utm) ? utm.toLowerCase() : undefined;
    let referrerHost: string | undefined;
    try { referrerHost = new URL(document.referrer).hostname; } catch { /* Direct visit. */ }
    void fetch('/api/analytics/home-view', { method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
      body: JSON.stringify({ visitorId, eventId: crypto.randomUUID(), sessionId: session.id, type, ...(type === 'home' ? { source, referrerHost } : {}) }),
    }).catch(() => {});
  } catch { /* Analytics must never affect product actions. */ }
}
