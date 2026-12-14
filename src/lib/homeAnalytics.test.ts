import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { setCookieConsent } from './cookieConsent';
import { trackHomeStage } from './homeAnalytics';
describe('home conversion events', () => {
  beforeEach(() => { localStorage.clear(); sessionStorage.clear(); vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true })); });
  afterEach(() => vi.unstubAllGlobals());
  it('requires consent and a home visit before conversion', () => {
    trackHomeStage('home'); expect(fetch).not.toHaveBeenCalled();
    setCookieConsent('accepted'); trackHomeStage('demo'); expect(fetch).not.toHaveBeenCalled();
    trackHomeStage('home'); trackHomeStage('form_start'); trackHomeStage('form_start'); trackHomeStage('proposal_success');
    expect(fetch).toHaveBeenCalledTimes(3);
    const bodies = vi.mocked(fetch).mock.calls.map(call => JSON.parse(call[1]!.body as string));
    expect(bodies.map(body => body.type)).toEqual(['home', 'form_start', 'proposal_success']);
    expect(new Set(bodies.map(body => body.sessionId)).size).toBe(1);
  });
});
