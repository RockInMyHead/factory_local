import { render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { HomeVisitTracker } from './HomeVisitTracker';
import { setCookieConsent } from '@/lib/cookieConsent';
import { act } from 'react';

describe('own home analytics', () => {
  beforeEach(() => { localStorage.clear(); sessionStorage.clear(); vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true })); });
  afterEach(() => vi.unstubAllGlobals());
  it('never tracks without consent', () => {
    render(<MemoryRouter><HomeVisitTracker/></MemoryRouter>);
    expect(fetch).not.toHaveBeenCalled(); expect(localStorage.getItem('of-analytics-visitor')).toBeNull();
  });
  it('tracks once after consent, without query or form data, and clears ID after refusal', async () => {
    render(<MemoryRouter initialEntries={['/?private=secret']}><HomeVisitTracker/></MemoryRouter>);
    act(() => setCookieConsent('accepted'));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    const body = vi.mocked(fetch).mock.calls[0][1]?.body as string;
    expect(body).not.toContain('secret'); expect(JSON.parse(body).type).toBe('home'); expect(JSON.parse(body).sessionId).toBeTruthy();
    act(() => setCookieConsent('rejected'));
    expect(localStorage.getItem('of-analytics-visitor')).toBeNull();
  });
  it('does not count private application routes', () => {
    setCookieConsent('accepted'); render(<MemoryRouter initialEntries={['/app']}><HomeVisitTracker/></MemoryRouter>);
    expect(fetch).not.toHaveBeenCalled();
  });
});
