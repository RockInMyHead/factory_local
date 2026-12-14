import homeLogo from '@/assets/home-logo.jpg';
import './WarehouseChatPanel.css';
import { useEffect, useMemo, useRef, useState } from 'react';

import {
  Bot,
  FileText,
  Loader2,
  Mic,
  Paperclip,
  Send,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { useToast } from '@/components/ui/use-toast';
import { useAuthStore } from '@/store/authStore';
import { publicErrorMessage } from '@/lib/publicError';

type AiRole = 'user' | 'assistant';

type AiAttachment = {
  name: string;
  type: string;
  size: number;
  kind: 'document' | 'audio' | 'file';
  base64?: string;
};

type AiMessage = {
  id?: number;
  role: AiRole;
  content: string;
  attachments?: AiAttachment[];
  createdAt?: string;
};

type PendingAttachment = AiAttachment & {
  id: string;
};

function formatBytes(size: number) {
  if (!size) return '0 Б';
  if (size < 1024) return `${size} Б`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} КБ`;
  return `${(size / 1024 / 1024).toFixed(1)} МБ`;
}

function fileToBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
    reader.onerror = () => reject(reader.error || new Error('Не удалось прочитать файл'));
    reader.readAsDataURL(file);
  });
}

function getAttachmentKind(file: File): AiAttachment['kind'] {
  if (file.type.startsWith('audio/')) return 'audio';
  if (
    file.type === 'application/pdf' ||
    file.type.includes('word') ||
    /\.(pdf|docx?|rtf)$/i.test(file.name)
  ) {
    return 'document';
  }
  return 'file';
}

const WarehouseChatPanel = ({ open, onClose }: { open: boolean; onClose: () => void }) => {
  const { toast } = useToast();
  const token = useAuthStore((s) => s.token);

  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [pendingFiles, setPendingFiles] = useState<PendingAttachment[]>([]);
  const [loading, setLoading] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [recording, setRecording] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const canSend = useMemo(
    () => Boolean(draft.trim() || pendingFiles.length > 0) && !loading,
    [draft, loading, pendingFiles.length],
  );

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, loading]);

  useEffect(() => {
    if (!open) {
      setHistoryLoading(false);
      return;
    }
    if (!token) return;

    const controller = new AbortController();
    let timedOut = false;
    const timeout = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 12_000);
    setHistoryLoading(true);

    (async () => {
      try {
        const res = await fetch('/api/ai/chat/history', {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Не удалось загрузить историю');
        setMessages(Array.isArray(data.messages) ? data.messages : []);
      } catch (error) {
        if (controller.signal.aborted && !timedOut) return;
        toast({
          title: 'Произошла ошибка',
          description: publicErrorMessage('AI chat history request failed', error),
          variant: 'destructive',
        });
      } finally {
        window.clearTimeout(timeout);
        setHistoryLoading(false);
      }
    })();

    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [toast, token, open]);

  useEffect(() => {
    if (!open) return;
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [open, onClose]);

  useEffect(() => {
    if (!open && recorderRef.current?.state === 'recording') { recorderRef.current.stop(); setRecording(false); }
    return () => { if (recorderRef.current?.state === 'recording') recorderRef.current.stop(); };
  }, [open]);

  async function addFiles(files: FileList | null) {
    if (!files?.length) return;
    const next: PendingAttachment[] = [];
    for (const file of Array.from(files).slice(0, 6)) {
      if (file.size > 10 * 1024 * 1024) { toast({ title: 'Файл больше 10 МБ', variant: 'destructive' }); continue; }
      const kind = getAttachmentKind(file);
      if (kind === 'file') {
        toast({
          title: 'Файл не добавлен',
          description: 'Сейчас поддержаны PDF, DOC, DOCX и аудио.',
          variant: 'destructive',
        });
        continue;
      }
      const base64 = await fileToBase64(file);
      next.push({
        id: `${Date.now()}-${file.name}-${Math.random().toString(16).slice(2)}`,
        name: file.name,
        type: file.type,
        size: file.size,
        kind,
        base64,
      });
    }
    setPendingFiles((current) => [...current, ...next].slice(0, 6));
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  async function startRecording() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        const blob = new Blob(chunksRef.current, { type: 'audio/webm' });
        const file = new File([blob], `voice-${new Date().toISOString().replace(/[:.]/g, '-')}.webm`, {
          type: 'audio/webm',
        });
        const base64 = await fileToBase64(file);
        setPendingFiles((current) => [
          ...current,
          {
            id: `${Date.now()}-voice`,
            name: file.name,
            type: file.type,
            size: file.size,
            kind: 'audio',
            base64,
          },
        ]);
      };
      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch {
      toast({
        title: 'Микрофон недоступен',
        description: 'Разрешите доступ к микрофону в браузере.',
        variant: 'destructive',
      });
    }
  }

  function stopRecording() {
    recorderRef.current?.stop();
    recorderRef.current = null;
    setRecording(false);
  }

  async function sendMessage() {
    if (!canSend || !token) return;
    const localFiles = pendingFiles;
    const localText = draft.trim();
    setDraft('');
    setPendingFiles([]);
    setLoading(true);
    setMessages((current) => [
      ...current,
      {
        role: 'user',
        content: localText || 'Вложение без текста',
        attachments: localFiles.map(({ base64, id, ...file }) => file),
        createdAt: new Date().toISOString(),
      },
    ]);

    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          content: localText,
          attachments: localFiles.map(({ id, ...file }) => file),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'ИИ не ответил');
      if (Array.isArray(data.messages)) {
        setMessages(data.messages);
      } else {
        setMessages((current) => [...current, { role: 'assistant', content: data.reply || '', createdAt: new Date().toISOString() }]);
      }
    } catch (error) {
      setDraft(localText);
      setPendingFiles(localFiles);
      toast({
        title: 'Произошла ошибка',
        description: publicErrorMessage('AI chat request failed', error),
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  }

  async function clearHistory() {
    if (!token || !window.confirm('Очистить историю чата с ИИ?')) return;
    const res = await fetch('/api/ai/chat/history', {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) setMessages([]);
  }

  if (!open) return null;
  return (
    <aside className="warehouse-chat-panel" role="dialog" aria-modal="false" aria-label="Помощник склада" onKeyDown={(event) => { if (event.key === 'Escape') onClose(); }}>
      <header className="warehouse-chat-panel__header"><div className="warehouse-chat-panel__brand"><img src={homeLogo} alt="" /><div><strong>Помощник склада</strong><span>Open Factory</span></div></div><div className="warehouse-chat-panel__actions"><button type="button" onClick={clearHistory} disabled={loading} aria-label="Очистить историю"><Trash2 className="h-4 w-4" /></button><button type="button" onClick={onClose} aria-label="Закрыть чат"><X className="h-5 w-5" /></button></div></header>
        <section className="flex min-h-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="warehouse-chat-panel__messages">
              {historyLoading ? (
                <div className="flex h-full items-center justify-center text-sm font-bold text-slate-500">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Загружаю историю
                </div>
              ) : messages.length === 0 ? (
                <div className="mx-auto flex h-full max-w-md flex-col items-center justify-center text-center">
                  <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-sky-50 text-sky-700">
                    <Bot className="h-8 w-8" />
                  </div>
                  <h2 className="mt-4 text-xl font-black">Спросите что-нибудь по складу</h2>
                  <p className="mt-2 text-sm leading-6 text-slate-500">
                    История сохранится. Можно приложить PDF/DOCX или записать голосовое сообщение.
                  </p>
                </div>
              ) : (
                <div className="warehouse-chat-panel__thread">
                  {messages.map((message, index) => (
                    <article
                      key={message.id || `${message.role}-${index}`}
                      className={`warehouse-chat-panel__message warehouse-chat-panel__message--${message.role}`}
                    >
                      <span className="warehouse-chat-panel__author">{message.role === 'user' ? 'Вы' : 'Open Factory'}</span>
                      <div className="warehouse-chat-panel__bubble">
                        <div className="warehouse-chat-panel__text">{message.content}</div>
                        {message.attachments && message.attachments.length > 0 && (
                          <div className="mt-3 flex flex-wrap gap-2">
                            {message.attachments.map((file) => (
                              <span
                                key={`${file.name}-${file.size}`}
                                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold ${
                                  message.role === 'user' ? 'bg-white/10 text-white' : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                <FileText className="h-3.5 w-3.5" />
                                {file.name}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </article>
                  ))}
                  {loading && (
                    <div className="flex justify-start">
                      <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold text-slate-500 shadow-sm">
                        <Loader2 className="mr-2 inline h-4 w-4 animate-spin" />
                        ИИ думает
                      </div>
                    </div>
                  )}
                  <div ref={bottomRef} />
                </div>
              )}
            </div>

            <div className="warehouse-chat-panel__composer">
              {pendingFiles.length > 0 && (
                <div className="mb-3 flex flex-wrap gap-2">
                  {pendingFiles.map((file) => (
                    <span key={file.id} className="inline-flex items-center gap-2 rounded-full bg-sky-50 px-3 py-1.5 text-xs font-bold text-sky-800">
                      <FileText className="h-3.5 w-3.5" />
                      {file.name}
                      <span className="text-sky-500">{formatBytes(file.size)}</span>
                      <button
                        type="button"
                        onClick={() => setPendingFiles((current) => current.filter((item) => item.id !== file.id))}
                        className="rounded-full p-0.5 hover:bg-sky-100"
                        aria-label="Убрать файл"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
              <div className="warehouse-chat-panel__input">
                <input
                  ref={fileInputRef}
                  type="file"
                  className="hidden"
                  multiple
                  accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                  onChange={(event) => addFiles(event.target.files)}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="warehouse-chat-panel__attach" title="Прикрепить документ"
                  aria-label="Добавить файл"
                >
                  <Paperclip className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  onClick={recording ? stopRecording : startRecording}
                  className={`warehouse-chat-panel__record ${recording ? 'is-recording' : ''}`}
                  title={recording ? 'Остановить запись' : 'Голосовое сообщение'}
                  aria-label={recording ? 'Остановить запись' : 'Записать голос'}
                >
                  {recording ? <Square className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
                </button>
                <textarea
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault();
                      sendMessage();
                    }
                  }}
                  placeholder="Спросите о складе…"
                  className="warehouse-chat-panel__draft" aria-label="Сообщение помощнику"
                  rows={2}
                />
                <button
                  type="button"
                  onClick={sendMessage}
                  disabled={!canSend}
                  className="warehouse-chat-panel__send" title="Отправить сообщение"
                  aria-label="Отправить"
                >
                  {loading ? <Loader2 className="h-5 w-5 animate-spin" /> : <Send className="h-5 w-5" />}
                </button>
              </div>
              <p className="warehouse-chat-panel__hint">Enter — отправить · Shift + Enter — новая строка</p>
            </div>
          </div>
        </section>
    </aside>
  );
};

export default WarehouseChatPanel;
