import { localWarehouse } from '@/lib/localWarehouse';
import { create } from "zustand";
import plans from "../../shared/plans.json";
import { companyHasFeature, useAuthStore } from "@/store/authStore";
export { plans };
export interface ProductStatus {
  managed: boolean;
  plan: string | null;
  paidUntil: number | null;
  trialEndsAt: number | null;
  daysLeft: number | null;
  readonly: boolean;
  blockedFeatures: string[];
  importRemaining: number | null;
  onboarding: {
    steps: string[];
    hidden: boolean;
    collapsed: boolean;
    namePromptDone: boolean;
  };
  activatedAt: number | null;
}
export const useProductStore = create<{
  status: ProductStatus | null;
  loaded: boolean;
  setStatus: (s: ProductStatus) => void;
}>((set) => ({
  status: null,
  loaded: false,
  setStatus: (status) => {
    set({ status, loaded: true });
    const { user } = useAuthStore.getState();
    if (user) useAuthStore.setState({ user: { ...user, product: status } });
  },
}));
export async function productApi(path: string, method = "GET", body?: unknown) {
  const token = useAuthStore.getState().token;
  const res = await fetch(`/api/${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Не удалось выполнить запрос");
  return data;
}
export async function refreshProduct() {
  const status = await productApi("product/status");
  useProductStore.getState().setStatus(status);
  return status as ProductStatus;
}
export async function onboardingPatch(body: Record<string, boolean>) {
  const status = await productApi("product/onboarding", "PATCH", body);
  useProductStore.getState().setStatus(status);
}
export function trackProduct(
  event: string,
  properties: Record<string, unknown> = {},
) {
  if (!useAuthStore.getState().token) return;
  void productApi("product/events", "POST", { event, properties })
    .then(() => refreshProduct())
    .catch(() => {});
}
export function showUpsell(feature: string) {
  const user = useAuthStore.getState().user;
  // Admin already enabled 1C for the company — never show the paid pilot modal.
  if (feature === "oneCIntegration" && companyHasFeature(user, "oneCIntegration")) {
    window.dispatchEvent(new CustomEvent("product-onec-catalog"));
    return;
  }
  if (localWarehouse) return;
  window.dispatchEvent(new CustomEvent("product-upsell", { detail: feature }));
}
export function paidFeature(feature: string) {
  if (!localWarehouse && useProductStore.getState().status?.blockedFeatures.includes(feature)) {
    showUpsell(feature);
    return true;
  }
  return false;
}
