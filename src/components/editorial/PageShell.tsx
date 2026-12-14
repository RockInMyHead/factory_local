import { WarehouseHeader } from '@/components/warehouse/WarehouseHeader';
import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';

type PageShellProps = {
  tag: string;
  title: string;
  intro?: string;
  backTo?: string;
  size?: 'normal' | 'wide' | 'full';
  surface?: boolean;
  children: ReactNode;
};

export function PageShell({ tag, title, intro, backTo = '/', size = 'normal', surface = true, children }: PageShellProps) {
  const { pathname } = useLocation();
  const systemPage = ['/audit', '/movements', '/ai-connections'].includes(pathname);
  const mainWidth = size === 'full' ? 'w-full max-w-[1920px]' : size === 'wide' ? 'max-w-[1540px]' : 'max-w-3xl';
  const titleSize = size === 'normal' ? 'text-3xl md:text-5xl' : 'text-3xl md:text-4xl';
  const headerWidth = size === 'full' ? 'max-w-[1920px]' : 'max-w-7xl';

  return (
    <div className="min-h-screen bg-[radial-gradient(circle_at_top_left,_rgba(29,78,216,0.12),_transparent_35%),linear-gradient(180deg,#f7f9fc_0%,#edf2f8_100%)] text-slate-900">
      <div className="pointer-events-none fixed inset-0 -z-10 bg-[linear-gradient(rgba(15,23,42,0.05)_1px,transparent_1px),linear-gradient(90deg,rgba(15,23,42,0.05)_1px,transparent_1px)] bg-[size:36px_36px] [mask-image:linear-gradient(180deg,rgba(0,0,0,0.7),transparent_85%)]" />
      {systemPage ? <WarehouseHeader /> : (<header className={`mx-auto flex w-full ${headerWidth} items-center gap-4 px-5 py-6 md:px-10`}>
        <Link
          to={backTo}
          className="rounded-full border border-slate-200 bg-white/80 px-4 py-2 text-sm font-bold text-slate-700 shadow-[0_10px_32px_rgba(15,23,42,0.05)] backdrop-blur-md transition hover:text-slate-950"
        >
          ← Назад
        </Link>
        <div className="h-px min-w-0 flex-1 bg-slate-200" aria-hidden />
        <span className="text-[10px] font-bold uppercase tracking-[0.32em] text-slate-500">{tag}</span>
      </header>)}
      <main className={`mx-auto ${mainWidth} px-5 pb-16 pt-4 md:px-10 md:pb-24`}>
        {surface ? (
          <div className="rounded-[2rem] border border-white/70 bg-white/78 p-6 shadow-[0_18px_40px_rgba(15,23,42,0.06)] backdrop-blur-md md:p-10">
            <p className="mb-4 text-[10px] font-bold uppercase tracking-[0.32em] text-slate-500">
              {tag}
            </p>
            <h1 className={`max-w-2xl font-black leading-[0.95] tracking-[-0.04em] text-slate-950 ${titleSize}`}>
              {title}
            </h1>
            {intro ? <p className="mt-4 max-w-2xl text-base leading-7 text-slate-600">{intro}</p> : null}
            <div className="mt-8">{children}</div>
          </div>
        ) : (
          <>
            <div className="mb-6 flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.32em] text-slate-500">{tag}</p>
                <h1 className={`mt-2 font-black leading-none tracking-[-0.04em] text-slate-950 ${titleSize}`}>
                  {title}
                </h1>
                {intro ? <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-600">{intro}</p> : null}
              </div>
            </div>
            {children}
          </>
        )}
      </main>
    </div>
  );
}
