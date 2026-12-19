import type { Shelf } from './warehouseStore';
import { create } from "zustand";
export const useWarehouseSaveStatus = create<{
  state: "idle" | "loading" | "saving" | "saved" | "error";
  dirty: boolean;
  savedLayout?: {companyId: number; shelves: readonly Shelf[]};
  savedAt: number | null;
  retry: (() => void) | null;
}>(() => ({ state: "idle", dirty: false, savedAt: null, retry: null }));
