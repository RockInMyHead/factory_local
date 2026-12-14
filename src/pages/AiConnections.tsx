import { WarehouseHeader } from '@/components/warehouse/WarehouseHeader';
import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Bot, Check, Copy, KeyRound, ShieldCheck, Unplug } from 'lucide-react';
import { useAuthStore } from '@/store/authStore';
import homeLogo from '@/assets/home-logo.jpg';
import './AiConnections.css';

type Connection = { id: string; name: string; scopes: string; created_at: number; expires_at: number; last_used_at: number | null; revoked: number };
type Call = { tool: string; status: string; created_at: number };
type Data = { endpoint: string; movementAccess: boolean; connections: Connection[]; calls: Call[] };
type Consent = { ticket: string; clientName: string; callbackOrigin: string; scopes: string[] };

export default function AiConnections() {
  const token = useAuthStore(s => s.token);
  const user = useAuthStore(s => s.user);
  const location = useLocation();
  const [data, setData] = useState<Data | null>(null);
  const [consent, setConsent] = useState<Consent | null>(null);
  const [name, setName] = useState('OpenClaw');
  const [movement, setMovement] = useState(false);
  const [secret, setSecret] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [client, setClient] = useState('ChatGPT');
  async function api(path: string, method = 'GET', body?: unknown) {
    const response = await fetch(`/api/ai-connections${path}`, { method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    if (!response.ok) throw new Error(response.status === 403 ? 'Недостаточно прав для подключения склада.' : 'Не удалось выполнить запрос. Проверьте доступ и попробуйте снова.');
    return response.status === 204 ? null : response.json();
  }
  async function load() { setData(await api('')); }
  useEffect(() => {
    let active = true;
    setError('');
    void api('').then(d => { if (active) setData(d); }).catch(e => { if (active) setError(e.message); });
    const query = new URLSearchParams(location.search);
    if (query.has('client_id')) {
      void api('/consent-preview','POST',Object.fromEntries(query)).then(c => { if (active) setConsent(c); })
        .catch(() => { if (active) setError('Запрос подключения недействителен или запрашивает недоступные права. Начните подключение заново в агенте.'); });
    }
    return () => { active = false; };
    // Credentials/query changes restart the consent preview; no secrets enter localStorage.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, location.search]);
  async function createKey() {
    setBusy(true); setError(''); setSecret('');
    try { const result = await api('/keys','POST',{name,scopes:movement ? 'warehouse:read movements:read' : 'warehouse:read'}); setSecret(result.token); await load(); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  async function revoke(id: string) {
    setBusy(true); setError('');
    try { await api(`/${encodeURIComponent(id)}`,'DELETE'); setSecret(''); await load(); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  async function decide(allow: boolean) {
    setBusy(true); setError('');
    try { const result = await api('/consent','POST',{ticket:consent?.ticket,allow}); window.location.assign(result.redirect); }
    catch (e) { setError((e as Error).message); setBusy(false); }
  }
  async function copy(value: string) {
    try { await navigator.clipboard.writeText(value); setCopied(true); window.setTimeout(() => setCopied(false),2000); }
    catch { setError('Не удалось скопировать. Выделите значение вручную.'); }
  }
  const panel = 'ai-panel';
  const button = 'ai-button';
  return <main className="ai-page">
      <WarehouseHeader />
    <div className="ai-content space-y-6">
      <section className={`${panel} ai-intro`}><span className="ai-eyebrow">ВАШ СКЛАД × ВАШ AI</span><div className="flex items-center gap-3"><Bot className="text-blue-600" size={32}/><h1>AI-подключения</h1></div>
        <p className="ai-intro__headline">Данные склада.<br/><span>В диалоге с вашим агентом.</span></p>
        <p className="mt-3 text-slate-600">Подключите ChatGPT, Claude, OpenClaw или Hermes к данным своей компании. Первая версия — только чтение: агент не может перемещать, удалять или изменять товары.</p>
        <p className="mt-3 flex items-center gap-2 text-sm text-blue-800"><ShieldCheck size={18}/>Компания: {user?.companyName || 'У аккаунта нет собственного склада'}</p>
        <p className="mt-2 text-sm text-slate-500">При подключении вы разрешаете выбранному внешнему сервису получать данные склада. Названия товаров и сведения об остатках могут передаваться провайдеру вашего агента.</p>
      </section>
      {error && <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-700">{error}</p>}
      {consent && <section className={`${panel} border-2 border-blue-400`} aria-label="Разрешение доступа">
        <h2 className="text-xl font-bold">Разрешить доступ приложению «{consent.clientName}»?</h2>
        <p className="mt-2 text-sm text-slate-600">Название указано самим приложением. Адрес возврата: <strong>{consent.callbackOrigin}</strong>. Убедитесь, что вы начали подключение в своём агенте.</p>
        <ul className="my-4 list-inside list-disc text-sm"><li>Поиск, остатки, содержимое коробок и размещение объектов вашей компании</li>{consent.scopes.includes('movements:read') && <li>История перемещений товаров</li>}</ul>
        <p className="mb-4 text-sm text-slate-500">Доступ действует до 90 дней. Его можно отозвать здесь в любой момент.</p>
        <div className="flex gap-3"><button className={button} disabled={busy} onClick={() => void decide(true)}>Разрешить чтение</button><button className="rounded-xl border px-4 py-3" disabled={busy} onClick={() => void decide(false)}>Отказать</button></div>
      </section>}
      {data && <div className="ai-panels">
        <section className={panel}><h2 className="text-xl font-bold">Подключение агента</h2>
          <div className="my-4 flex flex-wrap gap-2" role="group" aria-label="Выбор агента">{['ChatGPT','Claude','OpenClaw','Hermes'].map(c => <button key={c} aria-pressed={client===c} onClick={() => setClient(c)} className={`rounded-xl px-4 py-2 text-sm ${client===c?'bg-blue-600 text-white':'bg-slate-100'}`}>{c}</button>)}</div>
          <label className="text-sm font-medium" htmlFor="mcp-endpoint">Адрес MCP-сервера</label>
          <div className="mt-2 flex gap-2"><input id="mcp-endpoint" readOnly value={data.endpoint} className="min-w-0 flex-1 rounded-xl border bg-slate-50 p-3 text-sm"/><button aria-label="Скопировать адрес MCP" onClick={() => void copy(data.endpoint)} className="rounded-xl border p-3">{copied?<Check size={18}/>:<Copy size={18}/>}</button></div>
          {client==='ChatGPT' && <p className="mt-4 text-sm text-slate-600">В ChatGPT откройте настройки приложений, включите режим разработчика, если он требуется вашему аккаунту, и создайте пользовательское MCP-подключение. Укажите этот HTTPS-адрес, выберите OAuth и автоматическую регистрацию клиента (DCR). Войдите в Open Factory и подтвердите чтение. Доступность зависит от аккаунта и настроек рабочего пространства.</p>}
          {client==='Claude' && <p className="mt-4 text-sm text-slate-600">В Claude откройте Connectors → Add custom connector, укажите адрес и выберите OAuth с автоматической регистрацией клиента. Войдите в Open Factory и подтвердите чтение. Для рабочего пространства может потребоваться разрешение администратора.</p>}
          {client==='OpenClaw' && <><p className="mt-4 text-sm text-slate-600">Добавьте сервер в Settings → MCP с транспортом Streamable HTTP. Используйте OAuth либо ключ с заголовком Authorization: Bearer … через защищённые настройки секретов.</p><pre className="mt-3 overflow-x-auto rounded-xl bg-slate-900 p-4 text-xs text-white">{`openclaw mcp add open-factory --url ${data.endpoint} --transport streamable-http\nopenclaw mcp login open-factory\nopenclaw mcp doctor open-factory --probe`}</pre></>}
          {client==='Hermes' && <><p className="mt-4 text-sm text-slate-600">В конфигурации Hermes добавьте HTTP MCP-сервер. Сохраните ключ в защищённой локальной конфигурации, не в публичном репозитории.</p><pre className="mt-3 overflow-x-auto rounded-xl bg-slate-900 p-4 text-xs text-white">{`mcp_servers:\n  open_factory:\n    url: "${data.endpoint}"\n    headers:\n      Authorization: "Bearer <ВАШ_КЛЮЧ>"`}</pre></>}
          <p className="mt-4 text-xs text-slate-500">Облачным ChatGPT и Claude нужен опубликованный HTTPS-сервер. Localhost предназначен для разработки и локальных агентов.</p>
        </section>
        <section className={panel}><h2 className="flex items-center gap-2 text-xl font-bold"><KeyRound size={22}/>Ключ для локального агента</h2>
          <p className="mt-2 text-sm text-slate-600">Действует 30 дней. Пароль аккаунта агенту не нужен. Ключ показывается только после создания.</p>
          <form className="mt-4 flex flex-wrap items-end gap-3" onSubmit={e => { e.preventDefault(); void createKey(); }}>
            <label className="flex-1 text-sm">Название подключения<input required maxLength={120} value={name} onChange={e => setName(e.target.value)} className="mt-1 block w-full rounded-xl border p-3"/></label>
            <button className={button} disabled={busy||!user?.companyId} type="submit">Создать ключ</button>
            <label className="flex w-full items-center gap-2 text-sm"><input type="checkbox" checked={movement} disabled={!data.movementAccess} onChange={e => setMovement(e.target.checked)}/>Разрешить чтение истории перемещений{!data.movementAccess && ' (недоступно вашей роли)'}</label>
          </form>
          {secret && <div className="mt-4 rounded-xl bg-amber-50 p-4"><p className="mb-2 text-sm font-semibold">Сохраните ключ сейчас. Не отправляйте его в чат с моделью.</p><input aria-label="Новый MCP ключ" readOnly value={secret} className="w-full rounded-lg border p-2 font-mono text-xs"/><button onClick={() => void copy(secret)} className="mt-2 text-sm text-blue-700">Скопировать ключ</button><button onClick={() => setSecret('')} className="ml-4 text-sm">Скрыть</button></div>}
        </section>
        <section className={panel}><h2 className="text-xl font-bold">Подключения и доступ</h2>{!data.connections.length && <p className="mt-3 text-sm text-slate-500">Подключений пока нет.</p>}
          {data.connections.map(c => <div key={c.id} className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 p-4"><div><p className="font-semibold">{c.name}</p><p className="text-xs text-slate-500">{c.scopes} · {c.revoked?'Отозван':c.expires_at<Date.now()?'Истёк':`До ${new Date(c.expires_at).toLocaleDateString('ru-RU')}`}</p><p className="mt-1 text-xs text-slate-500">Последнее обращение: {c.last_used_at?new Date(c.last_used_at).toLocaleString('ru-RU'):'ещё не было'}</p></div>{!c.revoked&&<button className="flex items-center gap-2 rounded-xl border bg-white p-3 text-sm text-red-700" disabled={busy} onClick={() => void revoke(c.id)}><Unplug size={16}/>Отозвать</button>}</div>)}
        </section>
        <section className={panel}><h2 className="text-xl font-bold">Последние обращения</h2><button onClick={() => void load().catch(e => setError(e.message))} className="mt-2 text-sm text-blue-700">Обновить</button>{data.calls.map((c,i) => <div key={i} className="mt-2 flex flex-wrap justify-between gap-2 border-b py-2 text-sm"><span>{c.tool} · {c.status==='ok'?'Выполнено':'Ошибка'}</span><time>{new Date(c.created_at).toLocaleString('ru-RU')}</time></div>)}{!data.calls.length&&<p className="mt-3 text-sm text-slate-500">Агенты ещё не обращались к складу.</p>}</section>
      </div>}
    </div>
  </main>;
}
