import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Bot, Send } from 'lucide-react';
import { publicErrorMessage } from '@/lib/publicError';

export default function DemoChat() {
  const navigate = useNavigate();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [message, setMessage] = useState('Что сейчас находится на демонстрационном складе?');
  const [reply, setReply] = useState('');
  const [loading, setLoading] = useState(false);
  useEffect(() => { fetch('/api/demo/config').then((response) => response.json()).then((data) => setEnabled(Boolean(data.agentEnabled))).catch(() => setEnabled(false)); }, []);
  const send = async () => { if (!message.trim() || !enabled) return; setLoading(true); setReply(''); try { const response = await fetch('/api/demo/ai/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message }) }); const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Demo AI request failed'); setReply(data.reply?.text || data.reply || publicErrorMessage('Demo AI returned an empty response')); } catch (error) { setReply(publicErrorMessage('Demo AI request failed', error)); } finally { setLoading(false); } };
  return <div className="min-h-screen bg-slate-100 p-4 sm:p-8"><main className="mx-auto max-w-3xl overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-xl"><header className="flex items-center gap-3 border-b p-5"><button onClick={() => navigate('/demo')} className="rounded-xl border p-2" aria-label="Назад"><ArrowLeft className="h-4 w-4" /></button><span className="rounded-xl bg-slate-950 p-2 text-white"><Bot className="h-5 w-5" /></span><div><h1 className="font-black">ИИ-агент демо-склада</h1><p className="text-xs text-slate-500">Доступ управляется администратором платформы</p></div></header><section className="min-h-80 p-6">{enabled === false ? <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm font-semibold text-amber-800">Агент сейчас выключен администратором.</div> : reply ? <div className="whitespace-pre-wrap rounded-2xl bg-slate-100 p-5 text-sm leading-6">{reply}</div> : <p className="text-sm text-slate-400">Задайте вопрос о возможностях и наполнении демо-склада.</p>}</section><footer className="flex gap-2 border-t p-4"><input value={message} onChange={(event) => setMessage(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && void send()} disabled={!enabled || loading} className="min-w-0 flex-1 rounded-xl border px-4 py-3 text-sm outline-none focus:border-sky-500" /><button onClick={() => void send()} disabled={!enabled || loading} className="flex items-center gap-2 rounded-xl bg-slate-950 px-5 text-sm font-bold text-white disabled:opacity-40"><Send className="h-4 w-4" />{loading ? 'Ждём…' : 'Отправить'}</button></footer></main></div>;
}
