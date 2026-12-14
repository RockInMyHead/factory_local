import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { YandexMetrika, YANDEX_METRIKA_ID } from './YandexMetrika';
import { setCookieConsent } from '@/lib/cookieConsent';

const renderCounter = () => render(<MemoryRouter><YandexMetrika /></MemoryRouter>);

beforeEach(() => {
  localStorage.clear();
  document.getElementById('yandex-metrika-script')?.remove();
  delete window.ym;
});

afterEach(() => {
  cleanup();
  document.getElementById('yandex-metrika-script')?.remove();
  delete window.ym;
  localStorage.clear();
});

describe('YandexMetrika', () => {
  it('does not load analytics without consent', () => {
    renderCounter();
    expect(document.getElementById('yandex-metrika-script')).toBeNull();
    expect(window.ym).toBeUndefined();
  });

  it('does not load analytics after refusal', () => {
    setCookieConsent('rejected');
    renderCounter();
    expect(document.getElementById('yandex-metrika-script')).toBeNull();
  });

  it('loads once and initializes the specified counter after consent', () => {
    setCookieConsent('accepted');
    renderCounter();
    expect(document.querySelectorAll('#yandex-metrika-script')).toHaveLength(1);
    expect(document.getElementById('yandex-metrika-script')?.getAttribute('src'))
      .toBe(`https://mc.yandex.ru/metrika/tag.js?id=${YANDEX_METRIKA_ID}`);
    expect(window.ym?.a?.[0]?.slice(0, 2)).toEqual([YANDEX_METRIKA_ID, 'init']);
  });
});
