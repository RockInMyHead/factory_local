import { useMemo, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { useAuthStore } from '@/store/authStore';
import { Bot, Send, X } from 'lucide-react';
import { toast } from 'sonner';
import { publicErrorMessage } from '@/lib/publicError';

type ChatMsg = { role: 'user' | 'assistant'; content: string };

const inputClass =
  'w-full min-h-[72px] rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-normal text-slate-900 outline-none placeholder:text-slate-400 focus-visible:border-sky-500 focus-visible:ring-1 focus-visible:ring-sky-500';

function stripMarkdown(text: string) {
  return text
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s*[-*]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .trim();
}

export const AiChatModal = ({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) => {
  const token = useAuthStore((s) => s.token);
  const [messages, setMessages] = useState<ChatMsg[]>([
    {
      role: 'assistant',
      content:
        'Я ИИ‑директор склада. Спросите: где находится товар, сколько штук, нагрузка на ярус/стеллаж.',
    },
  ]);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(false);

  const canSend = useMemo(() => !!token && !loading && draft.trim().length > 0, [token, loading, draft]);

  const send = async (textOverride?: string) => {
    if (!token) {
      toast.error('Нужна сессия');
      return;
    }
    const text = (textOverride ?? draft).trim();
    if (!text) return;
    setDraft('');
    const next = [...messages, { role: 'user', content: text } as const];
    setMessages(next);
    setLoading(true);
    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ messages: next }),
      });
      const data = (await res.json().catch(() => ({}))) as { reply?: string; error?: string };
      if (!res.ok) throw new Error(data.error || 'Ошибка ИИ');
      setMessages([...next, { role: 'assistant', content: stripMarkdown(data.reply || '(пустой ответ)') }]);
    } catch (e) {
      toast.error(publicErrorMessage('AI modal request failed', e));
      setMessages(next);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={
          'max-h-[90vh] overflow-y-auto border border-white/70 bg-[linear-gradient(180deg,rgba(255,255,255,0.98)_0%,rgba(248,251,255,0.95)_100%)] p-5 pt-12 text-slate-900 shadow-[0_24px_80px_rgba(15,23,42,0.12)] sm:max-w-2xl sm:rounded-[2rem] backdrop-blur-md ' +
          '[&>button.absolute]:text-slate-500 [&>button.absolute]:opacity-90 [&>button.absolute]:transition-colors ' +
          '[&>button.absolute]:hover:bg-slate-100 [&>button.absolute]:hover:text-slate-900'
        }
      >
        <DialogHeader className="space-y-3 border-b border-slate-200 pb-4 text-left">
          <DialogTitle className="text-xl font-black leading-tight tracking-tight text-slate-950 md:text-2xl">
            <span className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-sky-100 bg-sky-50">
                <Bot className="h-5 w-5 text-sky-700" strokeWidth={1.75} />
              </span>
              <span className="block">
                ИИ-директор склада
                <span className="mt-1 block text-sm font-medium leading-relaxed text-slate-500 normal-case tracking-normal">
                  Товар, количество, место хранения, нагрузка.
                </span>
              </span>
            </span>
          </DialogTitle>
          <DialogDescription className="sr-only">
            ИИ видит состояние склада из БД: товары, местоположение, количества, нагрузку по весам.
          </DialogDescription>
        </DialogHeader>

        <div className="mt-4 max-h-[52vh] space-y-3 overflow-y-auto rounded-[1.5rem] border border-slate-200 bg-slate-50 p-3 sm:p-4">
          {messages.map((m, idx) => (
            <div
              key={idx}
              className={
                m.role === 'user'
                  ? 'ml-auto w-fit max-w-[92%] rounded-[1.15rem] border border-slate-950/90 bg-slate-950 px-4 py-3 text-sm text-white'
                  : 'mr-auto w-fit max-w-[92%] rounded-[1.15rem] border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700'
              }
            >
              <p className="whitespace-pre-wrap leading-relaxed">{m.content}</p>
            </div>
          ))}
          {loading && (
            <div className="mr-auto w-fit max-w-[92%] rounded-[1.15rem] border border-slate-200 bg-white px-4 py-3 text-sm text-slate-500">
              <span className="inline-block animate-pulse">Думаю…</span>
            </div>
          )}
        </div>

        <div className="space-y-3 pt-4">
          <Textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Спросите о товаре, количестве, месте хранения или нагрузке…"
            className={inputClass}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') void send();
            }}
          />
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-slate-500">
              Ctrl / ⌘ + Enter
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => onOpenChange(false)}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full border border-slate-200 bg-white px-4 text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
              >
                <X className="h-4 w-4 shrink-0" strokeWidth={2} />
                Закрыть
              </button>
              <button
                type="button"
                disabled={!canSend}
                onClick={() => void send()}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full border-0 px-5 text-[11px] font-medium text-white transition-opacity disabled:opacity-40"
                style={{ backgroundColor: '#0f172a' }}
              >
                <Send className="h-4 w-4 shrink-0" strokeWidth={2} />
                {loading ? 'Думаю...' : 'Отправить'}
              </button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};
