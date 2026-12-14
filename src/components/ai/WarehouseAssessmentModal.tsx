import { useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useAuthStore } from '@/store/authStore';
import { Activity, AlertTriangle, Bot, CheckCircle2, Gauge, RefreshCw, ShieldAlert, Target, X } from 'lucide-react';
import { toast } from 'sonner';
import { publicErrorMessage } from '@/lib/publicError';

type AssessmentResponse = {
  assessment?: string;
  error?: string;
  summary?: {
    shelves: number;
    pallets: number;
    items: number;
  };
  health?: {
    zones?: { total: number; storage: number; passages: number };
    placement?: { groundItems: number; palletItems: number; boxedItems: number; shelfItems?: number; placedItems?: number; emptyPallets: number };
    dataQuality?: { itemsWithoutWeight: number; unidentifiedItems: number };
    damage?: { damagedPallets: number; damagedBoxes: number };
  };
};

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

const metricCard =
  'rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-[0_10px_24px_rgba(15,23,42,0.04)]';

function extractScore(text: string): number | null {
  const match = text.match(/(?:Оценка\s*:?\s*)?(\d{1,3})\s*(?:из|\/)\s*100/i) || text.match(/(?:Оценка\s*:?\s*)(\d{1,3})/i);
  if (!match) return null;
  const score = Number(match[1]);
  if (!Number.isFinite(score)) return null;
  return Math.max(0, Math.min(100, score));
}

function splitSentences(text: string): string[] {
  return stripMarkdown(text)
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+|;\s+|\n+/)
    .map((s) => s.trim().replace(/^[-–—]\s*/, ''))
    .filter((s) => s.length > 12);
}

function buildRecommendations(data: AssessmentResponse | null): string[] {
  const health = data?.health;
  const fromText = splitSentences(data?.assessment || '')
    .filter((s) => !/^Оценка/i.test(s))
    .filter((s) => /(зон|вес|id|идентиф|размещ|палет|короб|данн|проход|сотруд|марки|qr|аудит|заполн)/i.test(s));

  const fallback: string[] = [];
  if ((health?.dataQuality?.unidentifiedItems || 0) > 0) {
    fallback.push('Заполнить ID или названия товаров и закрепить QR-коды за всеми неидентифицированными позициями.');
  }
  if ((health?.dataQuality?.itemsWithoutWeight || 0) > 0) {
    fallback.push('Добавить вес товарам без веса, чтобы система могла считать нагрузку на палеты и ярусы.');
  }
  if ((health?.zones?.storage || 0) === 0 || (health?.zones?.passages || 0) === 0) {
    fallback.push('Разметить зоны хранения и проходы, чтобы маршруты и размещение работали предсказуемо.');
  }
  if ((health?.placement?.emptyPallets || 0) > 0) {
    fallback.push('Убрать или переиспользовать пустые палеты, чтобы освободить полезный объём склада.');
  }
  if ((health?.damage?.damagedPallets || 0) + (health?.damage?.damagedBoxes || 0) > 0) {
    fallback.push('Проверить повреждённые палеты и коробки, затем заменить их или вывести из оборота.');
  }

  const unique = [...fromText, ...fallback].filter(
    (item, index, arr) => arr.findIndex((x) => x.toLowerCase() === item.toLowerCase()) === index,
  );
  return unique.slice(0, 3);
}

function scoreTone(score: number | null) {
  if (score === null) return { label: 'Нет оценки', color: '#64748b', bg: '#f8fafc' };
  if (score < 40) return { label: 'Критично', color: '#dc2626', bg: '#fef2f2' };
  if (score < 70) return { label: 'Нужно улучшить', color: '#d97706', bg: '#fffbeb' };
  return { label: 'Стабильно', color: '#16a34a', bg: '#f0fdf4' };
}

export const WarehouseAssessmentModal = ({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) => {
  const token = useAuthStore((s) => s.token);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<AssessmentResponse | null>(null);

  const runAssessment = async () => {
    if (!token) {
      toast.error('Нужна сессия');
      return;
    }
    setLoading(true);
    try {
      const res = await fetch('/api/ai/warehouse-assessment', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
      });
      const payload = (await res.json().catch(() => ({}))) as AssessmentResponse;
      if (!res.ok) throw new Error(payload.error || 'Не удалось оценить склад');
      setData({ ...payload, assessment: stripMarkdown(payload.assessment || '') });
    } catch (error) {
      toast.error(publicErrorMessage('Warehouse assessment request failed', error));
    } finally {
      setLoading(false);
    }
  };

  const summary = data?.summary;
  const health = data?.health;
  const score = extractScore(data?.assessment || '');
  const tone = scoreTone(score);
  const recommendations = buildRecommendations(data);
  const itemTotal = Math.max(1, summary?.items || 0);
  const missingWeight = health?.dataQuality?.itemsWithoutWeight || 0;
  const missingIds = health?.dataQuality?.unidentifiedItems || 0;
  const dataCompleteness = summary ? Math.max(0, Math.round(100 - ((missingWeight + missingIds) / (itemTotal * 2)) * 100)) : null;
  const zoneReadiness = health?.zones ? Math.min(100, (health.zones.storage > 0 ? 50 : 0) + (health.zones.passages > 0 ? 50 : 0)) : null;
  const placedItems = health?.placement?.placedItems ?? ((health?.placement?.palletItems || 0) + (health?.placement?.boxedItems || 0) + (health?.placement?.shelfItems || 0) + (health?.placement?.groundItems || 0));
  const placementLoad = summary
    ? Math.min(100, Math.round(placedItems / itemTotal * 100))
    : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={
          'max-h-[90vh] overflow-y-auto border border-white/70 bg-[linear-gradient(180deg,rgba(255,255,255,0.98)_0%,rgba(248,251,255,0.95)_100%)] p-5 pt-12 text-slate-900 shadow-[0_24px_80px_rgba(15,23,42,0.12)] sm:max-w-3xl sm:rounded-[2rem] backdrop-blur-md ' +
          '[&>button.absolute]:text-slate-500 [&>button.absolute]:opacity-90 [&>button.absolute]:transition-colors ' +
          '[&>button.absolute]:hover:bg-slate-100 [&>button.absolute]:hover:text-slate-900'
        }
      >
        <DialogHeader className="space-y-3 border-b border-slate-200 pb-4 text-left">
          <DialogTitle className="text-xl font-black leading-tight tracking-tight text-slate-950 md:text-2xl">
            <span className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-amber-100 bg-amber-50">
                <ShieldAlert className="h-5 w-5 text-amber-700" strokeWidth={1.75} />
              </span>
              <span className="block">
                Оценка склада
                <span className="mt-1 block text-sm font-medium leading-relaxed text-slate-500 normal-case tracking-normal">
                  LLM анализирует размещение, зоны, нагрузку, качество данных и действия сотрудников.
                </span>
              </span>
            </span>
          </DialogTitle>
          <DialogDescription className="sr-only">
            Автоматический аудит склада и рекомендации по улучшению.
          </DialogDescription>
        </DialogHeader>

        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <div className={metricCard}>
            <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-slate-500">Объекты</p>
            <p className="mt-2 text-sm font-bold text-slate-950">
              {summary ? `${summary.shelves} стел., ${summary.pallets} пал., ${summary.items} тов.` : 'Нет оценки'}
            </p>
          </div>
          <div className={metricCard}>
            <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-slate-500">Зоны</p>
            <p className="mt-2 text-sm font-bold text-slate-950">
              {health?.zones ? `${health.zones.storage} хран., ${health.zones.passages} проход.` : 'Нет оценки'}
            </p>
          </div>
          <div className={metricCard}>
            <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-slate-500">Данные</p>
            <p className="mt-2 text-sm font-bold text-slate-950">
              {health?.dataQuality
                ? `${health.dataQuality.itemsWithoutWeight} без веса, ${health.dataQuality.unidentifiedItems} без ID`
                : 'Нет оценки'}
            </p>
          </div>
        </div>

        <div className="mt-4 rounded-[1.5rem] border border-slate-200 bg-slate-50 p-4">
          {loading ? (
            <div className="flex min-h-48 items-center justify-center gap-3 text-sm font-semibold text-slate-500">
              <Bot className="h-5 w-5 animate-pulse text-sky-700" strokeWidth={1.75} />
              ИИ оценивает состояние склада…
            </div>
          ) : data?.assessment ? (
            <div className="space-y-4">
              <div className="grid gap-3 md:grid-cols-[0.8fr_1.2fr]">
                <div className="rounded-2xl border border-white bg-white p-4 shadow-[0_12px_30px_rgba(15,23,42,0.05)]">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-slate-500">Индекс склада</p>
                      <p className="mt-2 text-4xl font-black text-slate-950">{score ?? '—'}</p>
                    </div>
                    <div className="flex h-16 w-16 items-center justify-center rounded-full" style={{ backgroundColor: tone.bg, color: tone.color }}>
                      <Gauge className="h-8 w-8" strokeWidth={1.8} />
                    </div>
                  </div>
                  <div className="mt-4 h-3 overflow-hidden rounded-full bg-slate-100">
                    <div className="h-full rounded-full" style={{ width: `${score ?? 0}%`, backgroundColor: tone.color }} />
                  </div>
                  <p className="mt-3 text-sm font-bold" style={{ color: tone.color }}>{tone.label}</p>
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  {[
                    {
                      icon: Target,
                      label: 'Размещение',
                      value: placementLoad,
                      detail: `${health?.placement?.shelfItems || 0} на стеллажах, ${health?.placement?.palletItems || 0} на палетах, ${health?.placement?.boxedItems || 0} в коробках, ${health?.placement?.groundItems || 0} на полу`,
                    },
                    { icon: Activity, label: 'Зоны', value: zoneReadiness, detail: `${health?.zones?.storage || 0} хран., ${health?.zones?.passages || 0} проход.` },
                    { icon: AlertTriangle, label: 'Данные', value: dataCompleteness, detail: `${missingWeight} без веса, ${missingIds} без ID` },
                  ].map(({ icon: Icon, label, value, detail }) => (
                    <div key={label} className="rounded-2xl border border-white bg-white p-4 shadow-[0_12px_30px_rgba(15,23,42,0.05)]">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">{label}</p>
                        <Icon className="h-4 w-4 text-sky-700" strokeWidth={1.8} />
                      </div>
                      <p className="mt-3 text-2xl font-black text-slate-950">{value ?? '—'}%</p>
                      <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100">
                        <div className="h-full rounded-full bg-sky-700" style={{ width: `${value ?? 0}%` }} />
                      </div>
                      <p className="mt-3 text-xs leading-5 text-slate-500">{detail}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-2xl border border-white bg-white p-4 shadow-[0_12px_30px_rgba(15,23,42,0.05)]">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-5 w-5 text-emerald-600" strokeWidth={1.8} />
                  <p className="text-sm font-black text-slate-950">3 предложения по улучшению</p>
                </div>
                <div className="mt-3 grid gap-2">
                  {recommendations.map((item, index) => (
                    <div key={item} className="grid grid-cols-[2rem_1fr] gap-3 rounded-xl bg-slate-50 px-3 py-3">
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-950 text-xs font-black text-white">{index + 1}</span>
                      <p className="text-sm leading-6 text-slate-700">{item}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="flex min-h-48 flex-col items-center justify-center text-center">
              <Activity className="h-8 w-8 text-sky-700" strokeWidth={1.5} />
              <p className="mt-3 max-w-md text-sm leading-7 text-slate-600">
                Запустите аудит. ИИ проверит заполненность, зоны, весовые данные, повреждения и предложит улучшения.
              </p>
            </div>
          )}
        </div>

        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:justify-end">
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
            disabled={loading}
            onClick={() => void runAssessment()}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full border-0 px-5 text-[11px] font-medium text-white transition-opacity disabled:opacity-40"
            style={{ backgroundColor: '#0f172a' }}
          >
            <RefreshCw className={`h-4 w-4 shrink-0 ${loading ? 'animate-spin' : ''}`} strokeWidth={2} />
            {data ? 'Обновить оценку' : 'Оценить склад'}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
};
