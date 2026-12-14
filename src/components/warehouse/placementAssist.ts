import { create } from 'zustand';

const STORAGE_KEY = 'warehouse-placement-assist-enabled';

function readEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(STORAGE_KEY) !== 'false';
  } catch {
    return true;
  }
}

interface PlacementAssistState {
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
}

export const usePlacementAssist = create<PlacementAssistState>((set) => ({
  enabled: readEnabled(),
  setEnabled: (enabled) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, String(enabled));
    } catch {
      // The switch still works when browser storage is unavailable.
    }
    set({ enabled });
  },
}));
