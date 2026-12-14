import { useEffect, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Building2, Play, Pause, ChevronRight, LayoutGrid, Bot, Send, Loader2, TrendingUp, ClipboardList } from 'lucide-react';
import { useVirtualCompanyStore, ROLE_LABELS, ROLE_COLORS, type VWorker, type VRole } from '@/store/virtualCompanyStore';
import { useAuthStore } from '@/store/authStore';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';

const STATUS_DOT: Record<string, string> = {
  idle: '#64748b',
  working: '#16a34a',
  moving: '#d97706',
};

const STATUS_TEXT: Record<string, string> = { idle: 'Свободен', working: 'Анализирует', moving: 'В пути' };
const ORG_ORDER: VRole[] = ['ceo', 'manager', 'forklift', 'picker', 'packer', 'loader'];

interface AgentTask { id: number; agent_id: string; title: string; description: string; status: 'pending' | 'in_progress' | 'completed' | 'failed'; progress: number; updated_at: number }
interface ChatMessage { id: number; role: 'user' | 'assistant'; content: string; timestamp: number }

function WorkerRow({ w, onSelect }: { w: VWorker; onSelect: () => void }) {
  return (
    <button type="button" onClick={onSelect} className="group flex w-full items-center gap-3 rounded-2xl border border-slate-200 bg-white px-3 py-2.5 text-left transition-colors hover:bg-slate-50">
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-[10px] font-bold" style={{ color: w.color }}>{w.avatar}</div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[11px] font-black uppercase tracking-[0.06em] text-slate-950">{w.name}</p>
        <p className="truncate text-[10px] text-slate-500">{ROLE_LABELS[w.role]}{w.currentTask ? ` — ${w.currentTask.title}` : ''}</p>
      </div>
      <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: STATUS_DOT[w.status] || '#64748b' }} title={STATUS_TEXT[w.status]} />
      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
    </button>
  );
}

export const VirtualCompanyPanel = ({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) => {
  const workers = useVirtualCompanyStore((s) => s.workers);
  const simulationRunning = useVirtualCompanyStore((s) => s.simulationRunning);
  const startSimulation = useVirtualCompanyStore((s) => s.startSimulation);
  const stopSimulation = useVirtualCompanyStore((s) => s.stopSimulation);
  const selectWorker = useVirtualCompanyStore((s) => s.selectWorker);
  const token = useAuthStore((s) => s.token);
  const [panelTab, setPanelTab] = useState<'staff' | 'agents'>('staff');
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [agentTasks, setAgentTasks] = useState<AgentTask[]>([]);
  const [inputMessage, setInputMessage] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [now, setNow] = useState(Date.now());
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id); }, []);
  const busyCount = workers.filter((w) => w.status !== 'idle').length;
  const taskCount = workers.filter((w) => w.currentTask).length;
  const grouped = ORG_ORDER.map((role) => ({ role, members: workers.filter((w) => w.role === role) })).filter((g) => g.members.length > 0);
  const authHeaders = (t: string | null): HeadersInit | undefined => t ? { Authorization: `Bearer ${t}` } : undefined;

  useEffect(() => {
    if (panelTab !== 'agents' || !open || !token) return;
    let cancelled = false;
    const fetchTasks = async () => {
      try {
        const res = await fetch('/api/agents', { headers: authHeaders(token) });
        const text = await res.text();
        if (cancelled || !res.ok) return;
        const data = JSON.parse(text) as { tasks?: AgentTask[] };
        if (Array.isArray(data.tasks)) setAgentTasks(data.tasks);
      } catch {
        if (!cancelled) setAgentTasks([]);
      }
    };
    fetchTasks(); const iv = setInterval(fetchTasks, 5000); return () => { cancelled = true; clearInterval(iv); };
  }, [panelTab, open, token]);

  useEffect(() => {
    if (!selectedAgentId || !open || !token) return;
    let cancelled = false;
    const fetchChat = async () => {
      try {
        const res = await fetch(`/api/agents/${encodeURIComponent(selectedAgentId)}/chat`, { headers: authHeaders(token) });
        const text = await res.text();
        if (cancelled || !res.ok) return;
        const data = JSON.parse(text) as { messages?: ChatMessage[] };
        if (Array.isArray(data.messages)) setChatMessages(data.messages);
      } catch {
        if (!cancelled) setChatMessages([]);
      }
    };
    fetchChat(); const iv = setInterval(fetchChat, 5000); return () => { cancelled = true; clearInterval(iv); };
  }, [selectedAgentId, open, token]);

  useEffect(() => { if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight; }, [chatMessages]);

  const handleSendMessage = async () => {
    if (!inputMessage.trim() || !selectedAgentId || isSending || !token) return;
    const msg = inputMessage; setInputMessage(''); setIsSending(true);
    const tempId = Date.now();
    setChatMessages((prev) => [...prev, { id: tempId, role: 'user', content: msg, timestamp: tempId }]);
    try {
      const res = await fetch(`/api/agents/${encodeURIComponent(selectedAgentId)}/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders(token) }, body: JSON.stringify({ content: msg }) });
      const text = await res.text();
      if (!res.ok) return;
      const data = JSON.parse(text) as { reply?: string };
      if (data.reply) setChatMessages((prev) => [...prev, { id: Date.now(), role: 'assistant', content: data.reply, timestamp: Date.now() }]);
    } catch {
      setChatMessages((prev) => [
        ...prev,
        { id: Date.now(), role: 'assistant', content: 'Не удалось получить ответ агента.', timestamp: Date.now() },
      ]);
    } finally { setIsSending(false); }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto border border-white/70 bg-white p-6 pt-12 text-slate-900 shadow-[0_24px_80px_rgba(15,23,42,0.12)] sm:max-w-2xl sm:rounded-[2rem] backdrop-blur-md [&>button.absolute]:text-slate-500 [&>button.absolute]:hover:bg-slate-100">
        <div className="mb-1 flex items-center gap-3"><div className="h-px w-4 bg-sky-500" aria-hidden /><span className="text-[10px] font-medium uppercase tracking-[0.32em] text-slate-500 md:text-[11px]">Виртуальная компания</span></div>
        <DialogHeader className="space-y-3 border-b border-slate-200 pb-5 text-left">
          <DialogTitle className="text-xl font-black uppercase leading-tight tracking-tight text-slate-950 md:text-2xl"><span className="flex items-center gap-3"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl border border-slate-200 bg-slate-50"><Building2 className="h-5 w-5 text-sky-700" strokeWidth={1.75} /></span> SD—Corp</span></DialogTitle>
          <DialogDescription className="text-sm leading-relaxed text-slate-600">{panelTab === 'agents' ? 'Автономные ИИ-агенты управляют складом и продажами в реальном времени.' : 'Управление персоналом и мониторинг текущей активности на складе.'}</DialogDescription>
        </DialogHeader>

        <div className="flex gap-1 rounded-2xl border border-slate-200 bg-slate-50 p-1">
          <button type="button" onClick={() => setPanelTab('staff')} className={cn('flex flex-1 items-center justify-center gap-1.5 rounded-2xl px-2 py-2 text-[10px] font-black uppercase tracking-[0.12em] transition-colors', panelTab === 'staff' ? 'bg-slate-950 text-white' : 'text-slate-500 hover:text-slate-950')}><LayoutGrid className="h-3.5 w-3.5" /> Штат</button>
          <button type="button" onClick={() => setPanelTab('agents')} className={cn('flex flex-1 items-center justify-center gap-1.5 rounded-2xl px-2 py-2 text-[10px] font-black uppercase tracking-[0.12em] transition-colors', panelTab === 'agents' ? 'bg-slate-950 text-white' : 'text-slate-500 hover:text-slate-950')}><Bot className="h-3.5 w-3.5" strokeWidth={2} /> ИИ-Агенты</button>
        </div>

        {panelTab === 'agents' ? (
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            <div className="space-y-3">
              <h3 className="text-xs font-black uppercase tracking-wider text-sky-700">Активные агенты</h3>
              <div className="grid grid-cols-1 gap-2">
                {[
                  { id: 'ceo', name: 'СЕО (Директор)', icon: ClipboardList, desc: 'Анализ и стратегия' },
                  { id: 'sales', name: 'Продажник', icon: TrendingUp, desc: 'Google RAG и продажи' },
                  { id: 'openclaw', name: 'OpenClaw', icon: Bot, desc: 'Универсальный ассистент' },
                ].map((a) => (
                  <button key={a.id} onClick={() => { setSelectedAgentId(a.id); setChatMessages([]); setAgentTasks([]); }} className={cn('flex items-center gap-3 rounded-2xl border p-3 text-left transition-all', selectedAgentId === a.id ? 'border-sky-300 bg-sky-50' : 'border-slate-200 bg-white hover:border-slate-300')}>
                    <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-950 text-white"><a.icon className="h-4 w-4" /></div>
                    <div><p className="text-[11px] font-black uppercase tracking-tight text-slate-950">{a.name}</p><p className="text-[10px] text-slate-500">{a.desc}</p></div>
                  </button>
                ))}
              </div>
            </div>
            <div className="flex flex-col gap-4">
              {selectedAgentId ? (
                <>
                  {agentTasks.filter((t) => t.status === 'in_progress' || t.status === 'pending').slice(0, 1).map((t) => { const elapsed = now - t.updated_at; const mins = Math.floor(elapsed / 60000); const secs = Math.floor((elapsed % 60000) / 1000); return (<div key={t.id} className="rounded-2xl border border-sky-200 bg-sky-50 p-3"><div className="mb-1 flex items-center justify-between gap-2"><span className="text-[11px] font-black uppercase text-slate-950">{t.title}</span><span className="text-[9px] font-mono tabular-nums text-sky-700">{String(mins).padStart(2, '0')}:{String(secs).padStart(2, '0')}</span></div><p className="text-[10px] leading-relaxed text-slate-500">{t.description}</p><div className="mt-2 h-1 w-full bg-slate-200"><div className="h-full bg-sky-500 transition-all" style={{ width: `${t.progress || 50}%` }} /></div></div>); })}
                  {agentTasks.filter((t) => t.status === 'completed' || t.status === 'failed').length > 0 && (
                    <div className="space-y-2">
                      <h3 className="text-[10px] font-black uppercase tracking-wider text-slate-500">Выполненные задачи</h3>
                      <div className="space-y-1.5">{agentTasks.filter((t) => t.status === 'completed' || t.status === 'failed').map((t) => (<div key={t.id} className="rounded-2xl border border-slate-200 bg-white px-2.5 py-2"><div className="flex items-center justify-between gap-2"><span className="text-[10px] font-medium text-slate-600">{t.title}</span><span className={cn('rounded px-1.5 py-0.5 text-[8px] font-bold uppercase', t.status === 'completed' ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700')}>{t.status === 'completed' ? 'Готово' : 'Ошибка'}</span></div><p className="mt-0.5 text-[9px] text-slate-500">{t.description}</p></div>))}</div>
                    </div>
                  )}
                  {agentTasks.length === 0 && (
                    <div className="flex flex-col items-center justify-center space-y-2 py-8 text-slate-400"><Bot className="h-6 w-6 opacity-20" /><p className="text-[10px] uppercase tracking-widest">Нет задач. Напишите агенту.</p></div>
                  )}
                  <div className="flex flex-col rounded-2xl border border-slate-200 bg-white">
                    <div className="border-b border-slate-200 p-3"><h3 className="text-[10px] font-black uppercase tracking-wider text-slate-900">Чат с агентом</h3></div>
                    <ScrollArea className="min-h-[200px] max-h-[260px] p-4" ref={scrollRef}>
                      <div className="space-y-3">
                        {chatMessages.length > 0 ? chatMessages.map((m) => (<div key={m.id} className={cn('flex max-w-[85%] flex-col', m.role === 'user' ? 'ml-auto items-end' : 'items-start')}><div className={cn('rounded-2xl p-2.5 text-[11px] leading-relaxed', m.role === 'user' ? 'bg-slate-950 text-white' : 'bg-slate-100 text-slate-700')}>{m.content}</div><span className="mt-1 text-[8px] text-slate-400">{new Date(m.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span></div>)) : <p className="py-6 text-center text-[10px] text-slate-400">Нет сообщений. Напишите задачу агенту.</p>}
                      </div>
                    </ScrollArea>
                    <div className="flex gap-2 border-t border-slate-200 p-3">
                      <Input placeholder="Ваша задача..." value={inputMessage} onChange={(e) => setInputMessage(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && handleSendMessage()} disabled={isSending} className="h-9 rounded-2xl border-slate-200 bg-white text-[11px] text-slate-900 placeholder:text-slate-400" />
                      <Button size="icon" onClick={handleSendMessage} disabled={isSending || !inputMessage.trim()} className="h-9 w-9 rounded-2xl bg-slate-950 text-white hover:bg-slate-800">{isSending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}</Button>
                    </div>
                  </div>
                </>
              ) : (
                <div className="flex min-h-[400px] flex-col items-center justify-center space-y-3 text-slate-400"><Bot className="h-12 w-12 opacity-10" /><p className="text-[11px] uppercase tracking-widest">Выберите агента</p><p className="text-[9px] text-slate-500">чтобы увидеть задачи и чат</p></div>
              )}
            </div>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-2xl border border-white/70 bg-white/80 p-3 text-center"><p className="text-[10px] uppercase tracking-[0.18em] text-slate-500">Штат</p><p className="mt-1 text-lg font-black text-slate-950">{workers.length}</p></div>
              <div className="rounded-2xl border border-white/70 bg-white/80 p-3 text-center"><p className="text-[10px] uppercase tracking-[0.18em] text-slate-500">Заняты</p><p className="mt-1 text-lg font-black text-amber-500">{busyCount}</p></div>
              <div className="rounded-2xl border border-white/70 bg-white/80 p-3 text-center"><p className="text-[10px] uppercase tracking-[0.18em] text-slate-500">Задач</p><p className="mt-1 text-lg font-black text-sky-700">{taskCount}</p></div>
            </div>
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-4">
              <span className="text-[11px] font-medium uppercase tracking-[0.14em] text-slate-500">Симуляция</span>
              <button type="button" onClick={simulationRunning ? stopSimulation : startSimulation} className="inline-flex min-h-[38px] items-center gap-2 rounded-full border-0 px-4 text-[11px] font-black uppercase tracking-[0.15em] text-white transition-opacity" style={{ backgroundColor: '#0f172a' }}>
                {simulationRunning ? <><Pause className="h-3.5 w-3.5" /> Пауза</> : <><Play className="h-3.5 w-3.5" /> Запустить</>}
              </button>
            </div>
            <div className="space-y-4">
              {grouped.map((g) => (
                <div key={g.role}>
                  <div className="mb-1.5 flex items-center gap-2">
                    <div className="h-px w-3" style={{ backgroundColor: ROLE_COLORS[g.role] }} />
                    <span className="text-[10px] font-medium uppercase tracking-[0.22em]" style={{ color: ROLE_COLORS[g.role] }}>{ROLE_LABELS[g.role]} ({g.members.length})</span>
                  </div>
                  <div className="space-y-0.5">{g.members.map((w) => (<WorkerRow key={w.id} w={w} onSelect={() => { selectWorker(w.id); onOpenChange(false); }} />))}</div>
                </div>
              ))}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
};
