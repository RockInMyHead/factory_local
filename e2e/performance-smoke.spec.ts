import { expect, test, type APIRequestContext, type Browser, type BrowserContextOptions, type TestInfo } from '@playwright/test';

type PerfStatus = 'OK' | 'FAIL';

type LoginResponse = {
  token?: string;
  user?: {
    login: string;
    role: string;
  };
  error?: string;
};

const credentials = {
  directorLogin: process.env.E2E_DIRECTOR_LOGIN || 'director',
  directorPassword: process.env.E2E_DIRECTOR_PASSWORD || 'director',
  adminLogin: process.env.E2E_ADMIN_LOGIN || 'admin',
  adminPassword: process.env.E2E_ADMIN_PASSWORD || 'admin!',
};

const deviceProfiles: Array<{ name: string; options: BrowserContextOptions }> = [
  {
    name: 'desktop-chrome-1366',
    options: {
      viewport: { width: 1366, height: 768 },
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    },
  },
  {
    name: 'mac-safari-like-1280',
    options: {
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 2,
      isMobile: false,
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
    },
  },
  {
    name: 'iphone-safari-like',
    options: {
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 3,
      isMobile: true,
      hasTouch: true,
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
    },
  },
];

function formatMs(ms: number) {
  return `${Math.round(ms)}ms`;
}

async function measure<T>(label: string, testInfo: TestInfo, action: () => Promise<T>): Promise<T> {
  const startedAt = performance.now();
  try {
    const value = await action();
    const durationMs = performance.now() - startedAt;
    await attachPerf(testInfo, label, 'OK', durationMs);
    console.log(`PERF | ${label} | OK | ${formatMs(durationMs)}`);
    return value;
  } catch (error) {
    const durationMs = performance.now() - startedAt;
    await attachPerf(testInfo, label, 'FAIL', durationMs, error);
    console.log(`PERF | ${label} | FAIL | ${formatMs(durationMs)} | ${String(error)}`);
    throw error;
  }
}

async function attachPerf(testInfo: TestInfo, label: string, status: PerfStatus, durationMs: number, error?: unknown) {
  await testInfo.attach(`performance-${label.replace(/[^a-z0-9а-яё_-]+/gi, '-')}`, {
    contentType: 'application/json',
    body: JSON.stringify(
      {
        label,
        status,
        durationMs: Math.round(durationMs),
        baseURL: testInfo.project.use.baseURL,
        browserProject: testInfo.project.name,
        error: error instanceof Error ? error.message : error ? String(error) : null,
        measuredAt: new Date().toISOString(),
      },
      null,
      2,
    ),
  });
}

async function apiLogin(request: APIRequestContext, login: string, password: string) {
  const response = await request.post('/api/auth/login', {
    data: { login, password },
    timeout: 30000,
  });
  const data = (await response.json().catch(() => ({}))) as LoginResponse;
  expect(response.ok(), data.error || `Login failed with HTTP ${response.status()}`).toBeTruthy();
  expect(data.token, 'Login response must contain auth token').toBeTruthy();
  expect(data.user, 'Login response must contain user').toBeTruthy();
  return data;
}

async function openAuthedPage(
  browser: Browser,
  options: BrowserContextOptions,
  token: string,
  path: string,
) {
  const context = await browser.newContext(options);
  await context.addInitScript((authToken) => {
    window.localStorage.setItem('warehouse_auth_token', authToken);
    document.cookie = `warehouse_auth_token=${encodeURIComponent(authToken)}; Path=/; SameSite=Lax`;
  }, token);
  const page = await context.newPage();
  await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => undefined);
  await expect(page, `${path} should not redirect to login`).not.toHaveURL(/\/login/i);
  await expect(page.locator('body'), `${path} should render visible content`).toBeVisible();
  await context.close();
}

test.describe('Open Factory performance smoke', () => {
  for (const profile of deviceProfiles) {
    test(`приветственная страница работает и быстро грузится: ${profile.name}`, async ({ browser }, testInfo) => {
      await measure(`landing:${profile.name}`, testInfo, async () => {
        const context = await browser.newContext(profile.options);
        const page = await context.newPage();
        await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 30000 });
        await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => undefined);
        await expect(page.locator('body')).toBeVisible();
        await expect(page).not.toHaveTitle(/404|error|ошибка/i);
        await context.close();
      });
    });

    test(`админ-панель открывается после авторизации: ${profile.name}`, async ({ browser, request }, testInfo) => {
      const admin = await measure(`admin-login-api:${profile.name}`, testInfo, () =>
        apiLogin(request, credentials.adminLogin, credentials.adminPassword),
      );
      await measure(`admin-page:${profile.name}`, testInfo, async () => {
        await openAuthedPage(browser, profile.options, admin.token!, '/admin');
      });
    });
  }

  test('логин работает и возвращает пользователя', async ({ request }, testInfo) => {
    await measure('login-api', testInfo, async () => {
      const data = await apiLogin(request, credentials.directorLogin, credentials.directorPassword);
      expect(data.user?.login).toBe(credentials.directorLogin);
    });
  });

});
