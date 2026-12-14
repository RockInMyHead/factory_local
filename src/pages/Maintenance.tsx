import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Wrench } from 'lucide-react';
import hero from '@/assets/home-hero-warehouse.webp';

export default function Maintenance({ onRetry }: { onRetry: () => Promise<void> }) {
  const [checking, setChecking] = useState(false);
  return (
    <main className="min-h-screen bg-[#e3ecfa] text-[#243b61]">
      <header className="mx-auto flex max-w-[1440px] items-center justify-between px-6 py-7 md:px-12">
        <Link to="/" className="text-lg font-black tracking-[-0.04em]">OPEN <span className="text-[#3779c4]">FACTORY</span></Link>
        <span className="rounded-full border border-[#adc4e4] bg-white/60 px-4 py-2 text-xs font-bold uppercase tracking-[0.14em]">Сервисное обновление</span>
      </header>
      <div className="mx-auto grid min-h-[calc(100vh-105px)] max-w-[1440px] items-center gap-10 px-6 pb-12 md:grid-cols-2 md:px-12">
        <section className="max-w-xl">
          <div className="mb-7 inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-[#2f70bd] text-white shadow-[0_16px_35px_rgba(39,101,179,.2)]"><Wrench size={26} /></div>
          <p className="mb-4 text-xs font-extrabold uppercase tracking-[0.28em] text-[#3977bd]">Технические работы</p>
          <h1 className="text-[clamp(2.8rem,6vw,5.8rem)] font-black leading-[.99] tracking-[-.065em]">Делаем склад<br /><span className="text-[#3779c4]">ещё лучше.</span></h1>
          <p className="mt-7 max-w-lg text-lg leading-relaxed text-[#526886]">Сейчас обновляем систему. Скоро всё снова заработает — ваши данные и объекты склада в безопасности.</p>
          <div className="mt-9 flex flex-wrap gap-3">
            <button type="button" disabled={checking} onClick={async () => { setChecking(true); try { await onRetry(); } finally { setChecking(false); } }} className="inline-flex min-h-12 items-center gap-3 rounded-xl bg-[#286fc0] px-6 font-bold text-white transition hover:bg-[#205da7] disabled:opacity-60">{checking ? 'Проверяем…' : 'Проверить доступ'} <ArrowRight size={18} /></button>
            <Link to="/login" className="inline-flex min-h-12 items-center rounded-xl border border-[#aac1df] bg-white/75 px-6 font-bold text-[#2a5e9a] transition hover:bg-white">Вход для тестировщиков</Link>
          </div>
        </section>
        <div className="overflow-hidden rounded-[2.25rem] border border-white/70 bg-[#c9d8eb] shadow-[0_30px_80px_rgba(37,72,118,.16)]"><img src={hero} alt="Склад Open Factory" className="aspect-[4/3] h-full w-full object-cover" /></div>
      </div>
    </main>
  );
}
