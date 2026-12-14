import { create } from "zustand";
export const useWarehouseSaveStatus = create<{
  state: "idle" | "loading" | "saving" | "saved" | "error";
  dirty: boolean;
  savedAt: number | null;
  retry: (() => void) | null;
}>(() => ({ state: "idle", dirty: false, savedAt: null, retry: null }));
