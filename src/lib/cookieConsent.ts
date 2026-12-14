const STORAGE_KEY = 'smartspace_cookie_consent';
export const OPEN_COOKIE_CONSENT_EVENT = 'smartspace:open-cookie-consent';
export const COOKIE_CONSENT_CHANGE_EVENT = 'smartspace:cookie-consent-changed';

export type CookieConsentValue = 'accepted' | 'rejected';

export function getCookieConsent(): CookieConsentValue | null {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v === 'accepted' || v === 'rejected') return v;
  } catch {
    /* private mode */
  }
  return null;
}

export function setCookieConsent(value: CookieConsentValue): void {
  try {
    localStorage.setItem(STORAGE_KEY, value);
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new CustomEvent<CookieConsentValue>(COOKIE_CONSENT_CHANGE_EVENT, { detail: value }));
}
