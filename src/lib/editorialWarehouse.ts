import { cn } from '@/lib/utils';

/** Склад /app в стиле лендинга и светлого редакционного интерфейса */
export const EW = {
  shell:
    'relative h-[100dvh] w-screen overflow-hidden bg-[radial-gradient(circle_at_top_left,_rgba(29,78,216,0.12),_transparent_35%),linear-gradient(180deg,#f7f9fc_0%,#edf2f8_100%)] text-slate-900',
  brandBar:
    'flex items-center gap-2 rounded-2xl border border-white/70 bg-white/80 backdrop-blur-md px-3 py-2 shadow-[0_10px_32px_rgba(15,23,42,0.05)]',
  brandTitle:
    "font-['Inter'] text-[11px] font-extrabold uppercase tracking-[0.14em] text-slate-950 sm:text-xs",
  actionsBar:
    'hidden min-w-0 max-w-full flex-wrap items-center justify-end gap-1 rounded-2xl border border-white/70 bg-white/80 backdrop-blur-md px-1.5 py-1 shadow-[0_10px_32px_rgba(15,23,42,0.05)] sm:flex',
  iconBrand: 'h-5 w-5 text-sky-700',
  iconRole: 'h-4 w-4 shrink-0 text-slate-500',
  textUser: "max-w-[8rem] truncate font-['Inter'] text-[11px] text-slate-800",
  btn: "inline-flex h-8 items-center gap-1 rounded-2xl border border-transparent px-2 font-['Inter'] text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-950",
  btnActive: 'bg-slate-950 text-white',
  btnMuted: 'text-slate-400 hover:bg-slate-100 hover:text-slate-600',
  menuTrigger:
    'inline-flex h-9 w-9 items-center justify-center rounded-2xl border border-white/70 bg-white/80 text-slate-700 backdrop-blur-md hover:bg-slate-50 shadow-[0_10px_32px_rgba(15,23,42,0.05)]',
  dropdown:
    "w-56 border border-slate-200 bg-white/95 font-['Inter'] text-[11px] text-slate-900 shadow-[0_18px_40px_rgba(15,23,42,0.08)] backdrop-blur-md",
  dropdownLabel: "flex items-center gap-2 font-['Inter'] text-[11px] text-slate-500",
  dropdownItem: "font-['Inter'] text-[11px] text-slate-700 focus:bg-slate-100 focus:text-slate-950",
  dropdownDestructive:
    "font-['Inter'] text-[11px] text-rose-600 focus:bg-rose-50 focus:text-rose-700",
  hint: "pointer-events-none fixed bottom-24 left-1/2 z-[15] max-w-[min(92vw,28rem)] -translate-x-1/2 rounded-2xl border border-white/70 bg-white/90 px-4 py-2 text-center font-['Inter'] text-[11px] text-slate-600 shadow-[0_18px_40px_rgba(15,23,42,0.08)] backdrop-blur-md sm:bottom-28",
  hintAccent: 'font-semibold text-sky-700',
  panel:
    'rounded-2xl border border-white/70 bg-white/80 backdrop-blur-md shadow-[0_18px_40px_rgba(15,23,42,0.06)]',
  toolbarWrap:
    'rounded-[10px] border border-[#dce2e8] bg-white shadow-[0_4px_16px_rgba(38,51,68,0.04)]',
  toolInactive: "text-slate-600 hover:bg-[#f2f5f8] hover:text-[#35475b]",
  toolActive: 'bg-[#eaf2ff] text-[#2563b9]',
  help: "pointer-events-none absolute bottom-4 left-1/2 z-[12] max-w-xl -translate-x-1/2 rounded-2xl border border-white/70 bg-white/90 px-4 py-2 backdrop-blur-md shadow-[0_18px_40px_rgba(15,23,42,0.08)]",
  helpText: "text-center font-['Inter'] text-[11px] text-slate-600",
} as const;

/** Те же токены, что Home.tsx (BG / ACCENT / BORDER / DIVIDER) — для Canvas и мешей */
export const EW_SCENE = {
  canvasBg: '#edf2f8',
  floor: '#dfe7f3',
  gridCell: '#7f8fa6',
  gridSection: '#3b82f6',
  hemisphereSky: '#f8fafc',
  hemisphereGround: '#dfe7f3',
  lightKey: '#ffffff',
  lightFill: '#2563eb',
  lightRim: '#60a5fa',
  routeLine: '#2563eb',
  routeWarn: '#f59e0b',
  workerLeg: '#475569',
} as const;

export function ewBarBtn(active?: boolean, muted?: boolean) {
  return cn(EW.btn, active && EW.btnActive, muted && EW.btnMuted);
}
