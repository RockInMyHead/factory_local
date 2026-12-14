import { useState } from 'react';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Apple, Monitor, Copy, Check, Download, Loader2, KeyRound, RefreshCw } from 'lucide-react';

type DownloadModalProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export default function DownloadModal({ open, onOpenChange }: DownloadModalProps) {
  const [activationKey, setActivationKey] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const generateKey = async () => {
    setGenerating(true);
    setError(null);
    setActivationKey(null);
    setCopied(false);
    try {
      const res = await fetch('/api/desktop/generate-key', { method: 'POST' });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`HTTP ${res.status}: ${text.slice(0, 100)}`);
      }
      const data = await res.json();
      if (!data.key) {
        throw new Error('Пустой ответ сервера');
      }
      setActivationKey(data.key);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[DownloadModal] generateKey error:', msg);
      setError(msg);
    }
    setGenerating(false);
  };

  const copyKey = () => {
    if (!activationKey) return;
    navigator.clipboard.writeText(activationKey).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleOpenChange = (open: boolean) => {
    onOpenChange(open);
    if (open) {
      generateKey();
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        className="max-w-md rounded-[28px] border border-white/20 bg-[#101828] p-0 text-white shadow-[0_32px_80px_rgba(0,0,0,0.5)] sm:max-w-lg"
      >
        <div className="p-6 pb-4 sm:p-8 sm:pb-5">
          <DialogTitle className="m-0 text-center">
            <div className="mb-4 inline-flex items-center gap-2 rounded-full bg-white/10 px-4 py-2 text-[11px] font-bold uppercase tracking-[0.2em] text-white/70">
              <Download size={13} />
              Скачать
            </div>
            <h2 className="text-2xl font-black tracking-[-0.03em] text-white sm:text-3xl">
              Умный склад
            </h2>
            <p className="mt-2 text-sm leading-6 text-white/50">
              Десктоп-приложение для управления складом
            </p>
          </DialogTitle>
        </div>

        {/* Ключ активации */}
        <div className="mx-6 mb-2 rounded-2xl border border-white/10 bg-white/[0.04] p-5 sm:mx-8">
          <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-white/40">
            <KeyRound size={13} />
            Ключ активации
          </div>

          {generating ? (
            <div className="mt-3 flex items-center gap-3">
              <Loader2 size={16} className="animate-spin text-white/40" />
              <span className="text-sm text-white/40">Генерация ключа...</span>
            </div>
          ) : activationKey ? (
            <div className="mt-3">
              <div className="flex items-center gap-2">
                <code className="flex-1 rounded-xl border border-white/10 bg-white/[0.06] px-4 py-3 text-center font-mono text-lg font-bold tracking-[0.15em] text-white">
                  {activationKey}
                </code>
                <button
                  type="button"
                  onClick={copyKey}
                  className="flex h-[50px] w-[50px] shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.06] transition hover:bg-white/[0.12]"
                >
                  {copied ? <Check size={18} className="text-emerald-400" /> : <Copy size={18} className="text-white/60" />}
                </button>
              </div>
              <p className="mt-2 text-xs leading-5 text-white/40">
                {copied ? (
                  <span className="text-emerald-400">✓ Скопирован</span>
                ) : (
                  'Введите этот ключ при первом запуске приложения'
                )}
              </p>
            </div>
          ) : (
            <div className="mt-3">
              <p className="text-sm text-white/40">
                {error ? (
                  <span className="text-amber-400">Ошибка: {error}</span>
                ) : (
                  'Не удалось сгенерировать ключ. Попробуйте позже.'
                )}
              </p>
              <button
                type="button"
                onClick={generateKey}
                className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/[0.06] px-4 py-2 text-xs font-bold text-white/70 transition hover:bg-white/[0.12]"
              >
                <RefreshCw size={13} />
                Повторить
              </button>
            </div>
          )}
        </div>

        {/* Варианты скачивания */}
        <div className="grid gap-2.5 px-6 pb-6 sm:grid-cols-2 sm:px-8 sm:pb-8">
          <a
            href="/downloads/smartspace/windows/Умный склад-Setup-1.0.0-x64.exe"
            className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.04] p-4 transition hover:bg-white/[0.1]"
            target="_blank"
            rel="noopener noreferrer"
          >
            <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-white/[0.08]">
              <Monitor size={20} className="text-white/80" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-white">Windows</p>
              <p className="mt-0.5 text-xs text-white/40">Установщик · 92 MB</p>
            </div>
          </a>

          <a
            href="/downloads/smartspace/macos/Open-Factory-Smart-Warehouse-mac-arm64.dmg"
            className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.04] p-4 transition hover:bg-white/[0.1]"
            target="_blank"
            rel="noopener noreferrer"
          >
            <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-white/[0.08]">
              <Apple size={20} className="text-white/80" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-white">macOS (Apple Silicon)</p>
              <p className="mt-0.5 text-xs text-white/40">DMG</p>
            </div>
          </a>

          <a
            href="/downloads/smartspace/macos/Open-Factory-Smart-Warehouse-mac-x64.dmg"
            className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.04] p-4 transition hover:bg-white/[0.1]"
            target="_blank"
            rel="noopener noreferrer"
          >
            <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-white/[0.08]">
              <Apple size={20} className="text-white/80" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-white">macOS (Intel)</p>
              <p className="mt-0.5 text-xs text-white/40">DMG</p>
            </div>
          </a>

          <div className="flex items-center gap-3 rounded-2xl border border-dashed border-white/8 bg-white/[0.02] p-4">
            <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-white/[0.04]">
              <Download size={20} className="text-white/20" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-white/30">Linux</p>
              <p className="mt-0.5 text-xs text-white/20">Скоро</p>
            </div>
          </div>
        </div>

        <p className="px-6 pb-5 text-center text-[11px] leading-5 text-white/30 sm:px-8">
          После установки введите ключ активации в приложении. <br />
          Один ключ активирует приложение на одном устройстве.
        </p>
      </DialogContent>
    </Dialog>
  );
}
