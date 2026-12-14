import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Cookie } from 'lucide-react';
import { getCookieConsent, OPEN_COOKIE_CONSENT_EVENT, setCookieConsent, type CookieConsentValue } from '@/lib/cookieConsent';

export function CookieConsent() {
  const [visible, setVisible] = useState(() => getCookieConsent() === null);

  useEffect(() => {
    const open = () => setVisible(true);
    window.addEventListener(OPEN_COOKIE_CONSENT_EVENT, open);
    return () => window.removeEventListener(OPEN_COOKIE_CONSENT_EVENT, open);
  }, []);

  const choose = (value: CookieConsentValue) => {
    setCookieConsent(value);
    setVisible(false);
  };

  if (!visible) return null;

  return (
    <div
      className="fixed inset-x-4 bottom-4 z-[90] mx-auto max-w-[960px] rounded-2xl border border-[#cad7e9] bg-white/95 p-5 text-[#263e66] shadow-[0_18px_65px_rgba(30,55,95,0.2)] backdrop-blur-xl sm:bottom-6 sm:p-6"
      role="dialog"
      aria-label="Согласие на использование cookie"
      aria-modal="false"
    >
      <div className="flex flex-col gap-5 md:flex-row md:items-center md:justify-between md:gap-8">
        <div className="flex min-w-0 flex-1 items-start gap-4">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#e5eefb] text-[#3677bd]"><Cookie size={21} aria-hidden="true" /></span>
          <div>
            <p className="mb-1 text-base font-bold">Мы используем cookie</p>
            <p className="text-sm leading-relaxed text-[#61728d]">
              Необходимые cookie помогают работе сайта. С вашего согласия собственная аналитика и Яндекс Метрика учитывают посещения. Подробнее — в{' '}
            <Link
              to="/cookies"
              className="font-semibold text-[#326fb2] underline decoration-[#a9c7e9] underline-offset-4 hover:text-[#234e88]"
            >
              политике cookie
            </Link>
            .
            </p>
          </div>
        </div>
        <div className="flex shrink-0 gap-2 sm:justify-end">
          <button
            type="button"
            onClick={() => choose('rejected')}
            className="min-h-11 flex-1 rounded-lg border border-[#cad7e9] bg-white px-4 text-sm font-semibold text-[#425b7e] transition-colors hover:bg-[#eff5fd] sm:flex-none"
          >
            Отказаться
          </button>
          <button
            type="button"
            onClick={() => choose('accepted')}
            className="min-h-11 flex-1 rounded-lg bg-[#397fc8] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#276bb2] sm:flex-none"
          >
            Принять
          </button>
        </div>
      </div>
    </div>
  );
}
