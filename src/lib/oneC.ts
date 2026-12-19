export type OneCProduct = {
  id: string;
  name: string;
  code?: string;
  article?: string;
  warehouseId?: string;
  warehouseName?: string;
  unitId?: string;
  receivedAt?: string;
  stale?: boolean;
  description?: string;
  unit?: string;
  weightKg?: number;
  quantity?: number;
  availableQuantity?: number;
  stock?: number;
  count?: number;
  amount?: number;
  balance?: number;
  qty?: number;
  supplier?: string;
  date?: string;
  barcodes?: Array<{ value: string; type: string }>;
};

export type OneCLookupResult = {
  enabled: boolean;
  products: Record<string, OneCProduct>;
  warning?: string;
};

async function fetchOneCJson(url: string, token: string, timeoutMs: number) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error('1С не ответила вовремя. Повторите поиск.'));
      controller.abort();
    }, timeoutMs);
  });
  try {
    return await Promise.race([
      (async () => {
        const response = await fetch(url, {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
        return data;
      })(),
      deadline,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchOneCLookup(ids: string[], token: string | null): Promise<OneCLookupResult> {
  const uniqueIds = Array.from(new Set(ids.map((id) => id.trim()).filter(Boolean))).slice(0, 80);
  if (!token || uniqueIds.length === 0) return { enabled: false, products: {} };
  const data = await fetchOneCJson(`/api/integrations/1c/products?ids=${encodeURIComponent(uniqueIds.join(','))}`, token, 5000) as OneCLookupResult;
  const products = { ...(data.products || {}) };
  const normalizedProducts = new Map<string, OneCProduct>();
  Object.entries(products).forEach(([key, product]) => {
    normalizedProducts.set(normalizeOneCId(key), product);
    normalizedProducts.set(normalizeOneCId(product.id), product);
  });
  uniqueIds.forEach((id) => {
    if (products[id]) return;
    const product = normalizedProducts.get(normalizeOneCId(id));
    if (product) products[id] = product;
  });
  return { enabled: data.enabled !== false, products, warning: data.warning };
}

export type OneCCatalogResponse = {
  enabled: boolean;
  products: OneCProduct[];
  warning?: string;
};

export async function fetchOneCProducts(ids: string[], token: string | null): Promise<Record<string, OneCProduct>> {
  const uniqueIds = Array.from(new Set(ids.map((id) => id.trim()).filter(Boolean))).slice(0, 80);
  if (!token || uniqueIds.length === 0) return {};
  const response = await fetch(`/api/integrations/1c/products?ids=${encodeURIComponent(uniqueIds.join(','))}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await response.json().catch(() => ({}))) as { products?: Record<string, OneCProduct> };
  if (!response.ok || !data.products) return {};
  return data.products;
}

export async function fetchOneCCatalog(token: string | null): Promise<OneCCatalogResponse> {
  if (!token) return { enabled: false, products: [] };
  const data = await fetchOneCJson('/api/integrations/1c/products', token, 12000) as {
    enabled?: boolean; products?: Record<string, OneCProduct>; warning?: string;
  };
  return {
    enabled: Boolean(data.enabled),
    products: Object.values(data.products || {}),
    warning: data.warning,
  };
}

export function getOneCDisplayName(products: Record<string, OneCProduct>, id: string, fallback: string) {
  return findOneCProduct(products, id)?.name || fallback;
}

function normalizeOneCId(id: string) {
  return String(id || '').trim().toLowerCase();
}

export function normalizeOneCCode(code?: string | null): string {
  const clean = normalizeOneCId(code ?? '');
  return /^\d+$/.test(clean) ? clean.replace(/^0+(?=\d)/, '') : clean;
}

export function findOneCProduct(products: Record<string, OneCProduct>, id: string): OneCProduct | null {
  return matchOneCProduct(products, id).product;
}

export function matchOneCProduct(products: Record<string, OneCProduct>, id: string) {
  const cleanId = String(id || '').trim();
  if (!cleanId) return { product: null, ambiguous: false };
  if (Object.prototype.hasOwnProperty.call(products, cleanId)) return { product: products[cleanId], ambiguous: false };
  const normalizedId = normalizeOneCId(cleanId);
  const entries = Object.entries(products);
  const exactId = entries.find(([key, product]) => normalizeOneCId(key) === normalizedId || normalizeOneCId(product.id) === normalizedId);
  if (exactId) return { product: exactId[1], ambiguous: false };

  const exactCodes = new Map<string, OneCProduct>();
  const normalizedCodes = new Map<string, OneCProduct>();
  const code = normalizeOneCCode(normalizedId);
  const numeric = /^\d+$/.test(code);
  for (const [, product] of entries) {
    if (normalizeOneCId(product.code ?? '') === normalizedId) exactCodes.set(product.id, product);
    if (numeric && [product.code, product.id].some(value => normalizeOneCCode(value) === code)) {
      normalizedCodes.set(product.id, product);
    }
  }
  const matches = exactCodes.size ? exactCodes : normalizedCodes;
  return { product: matches.size === 1 ? matches.values().next().value ?? null : null, ambiguous: matches.size > 1 };
}
