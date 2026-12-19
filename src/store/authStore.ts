import { activatePrintAccount, clearPrintAccount, keepUnassignedTemplatesLocal } from '@/lib/printAccount.js';
import type { ProductStatus } from '@/lib/product';
import { create } from 'zustand';

// Cookie scope ignores ports. A dedicated XYZ station must not overwrite
// the login of the planar station running on the same host.
const TOKEN_KEY = import.meta.env.VITE_SCLAD_SPATIAL_ONLY === 'true'
  ? 'warehouse_xyz_auth_token' : 'warehouse_auth_token';
const AUTH_COOKIE_MAX_AGE_SECONDS = 10 * 365 * 24 * 60 * 60;
const AUTH_HYDRATE_TIMEOUT_MS = 8000;

function getCookieToken(): string | null {
  if (typeof document === 'undefined') return null;
  const prefix = `${TOKEN_KEY}=`;
  const found = document.cookie
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix));
  return found ? decodeURIComponent(found.slice(prefix.length)) : null;
}

function persistAuthToken(token: string) {
  const secure = typeof window !== 'undefined' && window.location.protocol === 'https:' ? '; Secure' : '';
  localStorage.setItem(TOKEN_KEY, token);
  document.cookie = `${TOKEN_KEY}=${encodeURIComponent(token)}; Max-Age=${AUTH_COOKIE_MAX_AGE_SECONDS}; Path=/; SameSite=Lax${secure}`;
}

function clearAuthToken() {
  keepUnassignedTemplatesLocal();
  clearPrintAccount();
  localStorage.removeItem(TOKEN_KEY);
  document.cookie = `${TOKEN_KEY}=; Max-Age=0; Path=/; SameSite=Lax`;
}

async function fetchWithTimeout(input: RequestInfo | URL, init: RequestInit = {}, timeoutMs = AUTH_HYDRATE_TIMEOUT_MS) {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timeout);
  }
}

export type UserRole = 'director' | 'employee' | 'admin';

export interface AuthUser {
  product?: ProductStatus;
  id: number;
  login: string;
  fullName?: string;
  displayName?: string;
  photoUrl?: string;
  workTimeFrom?: string;
  workTimeTo?: string;
  workDays?: string[];
  warehouseRole?: string;
  importanceRank?: number;
  performanceRating?: {
    score: number;
    label: string;
    actions30d: number;
    uniqueActionTypes30d: number;
    lastActionAt: string | null;
  };
  role: UserRole;
  companyId: number | null;
  companyName: string | null;
  companyFeatures: CompanyFeatures;
  oneC?: {
    enabled: boolean;
    baseUrl: string;
    tokenConfigured: boolean;
    tokenMasked: string;
  };
  permissions: string[];
}

export type Permission =
  | 'view_warehouse'
  | 'edit_warehouse'
  | 'view_production'
  | 'edit_production'
  | 'manage_employees'
  | 'manage_company'
  | 'manage_users'
  | 'actions'
  | 'receiving'
  | 'inventory'
  | 'scanner'
  | 'printer'
  | 'print_constructor'
  | 'ai_chat'
  | 'navigation';
export type CompanyFeature =
  | 'shelves'
  | 'zones'
  | 'pallets'
  | 'boxes'
  | 'items'
  | 'coils'
  | 'scanner'
  | 'navigation'
  | 'aiChat'
  | 'aiAssessment'
  | 'openclawAgent'
  | 'oneCIntegration';
export type CompanyFeatures = Record<CompanyFeature, boolean>;

export const DEFAULT_COMPANY_FEATURES: CompanyFeatures = {
  shelves: true,
  zones: true,
  pallets: true,
  boxes: true,
  items: true,
  coils: true,
  scanner: true,
  navigation: true,
  aiChat: true,
  aiAssessment: true,
  openclawAgent: true,
  oneCIntegration: false,
};

type LoginResult = 'ok' | 'needs_verification' | false;
let hydratePromise: Promise<void> | null = null;

interface AuthState {
  token: string | null;
  user: AuthUser | null;
  ready: boolean;
  error: string | null;
  login: (login: string, password: string) => Promise<LoginResult>;
  verifyEmail: (login: string, code: string) => Promise<boolean>;
  resendVerification: (login: string) => Promise<{ ok: boolean; error?: string }>;
  logout: () => void;
  hydrate: () => Promise<void>;
  validateSession: () => Promise<boolean>;
  setUser: (user: AuthUser) => void;
  clearError: () => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  token: null,
  user: null,
  ready: false,
  error: null,

  clearError: () => set({ error: null }),
  setUser: (user) => set({ user }),

  logout: () => {
    const token = useAuthStore.getState().token;
    if (token) {
      void fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => undefined);
    }
    clearAuthToken();
    set({ token: null, user: null });
  },

  login: async (login, password) => {
    set({ error: null });
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ login, password }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        code?: string;
        token?: string;
        user?: AuthUser;
      };
      if (res.status === 403 && data.code === 'EMAIL_NOT_VERIFIED') {
        set({ error: null });
        return 'needs_verification';
      }
      if (!res.ok || !data.token || !data.user) {
        set({ error: data.error || 'Ошибка входа' });
        return false;
      }
      keepUnassignedTemplatesLocal();
      persistAuthToken(data.token);
      await activatePrintAccount(data.user, data.token).catch(console.error);
      set({ token: data.token, user: data.user, ready: true });
      return 'ok';
    } catch {
      set({ error: 'Нет связи с сервером. Запущен ли API?' });
      return false;
    }
  },

  verifyEmail: async (login, code) => {
    set({ error: null });
    try {
      const res = await fetch('/api/auth/verify-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ login: login.trim(), code }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        token?: string;
        user?: AuthUser;
      };
      if (!res.ok || !data.token || !data.user) {
        set({ error: data.error || 'Неверный код' });
        return false;
      }
      keepUnassignedTemplatesLocal();
      persistAuthToken(data.token);
      await activatePrintAccount(data.user, data.token).catch(console.error);
      set({ token: data.token, user: data.user, ready: true });
      return true;
    } catch {
      set({ error: 'Нет связи с сервером' });
      return false;
    }
  },

  resendVerification: async (login) => {
    try {
      const res = await fetch('/api/auth/resend-verification', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ login: login.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        return { ok: false, error: data.error || 'Не удалось отправить' };
      }
      return { ok: true };
    } catch {
      return { ok: false, error: 'Нет связи с сервером' };
    }
  },

  hydrate: async () => {
    const current = useAuthStore.getState();
    if (current.ready && current.token && current.user) return;
    if (hydratePromise) return hydratePromise;

    hydratePromise = (async () => {
      const token = localStorage.getItem(TOKEN_KEY) || getCookieToken();
      if (!token) {
        set({ token: null, user: null, ready: true });
        return;
      }
      persistAuthToken(token);
      set({ token });
      try {
        const res = await fetchWithTimeout('/api/auth/me', {
          headers: { Authorization: `Bearer ${token}` },
          credentials: 'include',
        });
        if (!res.ok) throw new Error('unauthorized');
        const data = (await res.json()) as { token?: string; user: AuthUser };
        if (data.token) persistAuthToken(data.token);
        await activatePrintAccount(data.user, data.token || token, true).catch(console.error);
        if (useAuthStore.getState().token !== token) return;
        set({ token: data.token || token, user: data.user, ready: true });
      } catch {
        clearAuthToken();
        set({ token: null, user: null, ready: true });
      }
    })().finally(() => {
      hydratePromise = null;
    });
    return hydratePromise;
  },

  validateSession: async () => {
    const token = useAuthStore.getState().token;
    if (!token) return false;
    try {
      const res = await fetchWithTimeout('/api/auth/me', {
        headers: { Authorization: `Bearer ${token}` },
        credentials: 'include',
      });
      if (useAuthStore.getState().token !== token) return false;
      if (res.status === 401) {
        const data = await res.json().catch(() => ({})) as { code?: string };
        if (useAuthStore.getState().token !== token) return false;
        clearAuthToken();
        const error = data.code === 'SESSION_REPLACED'
          ? 'Вход совершён с другого устройства'
          : 'Сессия завершилась. Войдите снова.';
        set({ token: null, user: null, ready: true, error });
        return false;
      }
      if (!res.ok) return false;
      const data = (await res.json()) as { token?: string; user: AuthUser };
      if (useAuthStore.getState().token !== token) return false;
      if (data.token) persistAuthToken(data.token);
      set({ token: data.token || token, user: data.user, ready: true });
      return true;
    } catch {
      return false;
    }
  },
}));

export function canUser(user: AuthUser | null | undefined, permission: Permission): boolean {
  if (!user) return false;
  if (user.role !== 'admin' && user.product?.readonly && permission !== 'view_warehouse') return false;
  if (user.role !== 'admin' && permission === 'manage_employees' && user.product?.blockedFeatures.includes('employees')) return false;
  if (user.role === 'admin' || user.role === 'director') return true;
  return user.permissions.includes(permission);
}

export function companyHasFeature(user: AuthUser | null | undefined, feature: CompanyFeature): boolean {
  if (!user) return false;
  if (user.role === 'admin') return true;
  return user.companyFeatures?.[feature] ?? DEFAULT_COMPANY_FEATURES[feature];
}

export const useCan = (permission: Permission) => useAuthStore((s) => canUser(s.user, permission));
/** Только администратор платформы (не директор склада). */
export const useIsAdmin = () => useAuthStore((s) => s.user?.role === 'admin');
export const useIsDirector = () => useAuthStore((s) => s.user?.role === 'director');
export const useCanEditWarehouse = () => useCan('edit_warehouse');
export const useCanViewWarehouse = () => useCan('view_warehouse');
export const useCompanyFeature = (feature: CompanyFeature) => useAuthStore((s) => companyHasFeature(s.user, feature));
