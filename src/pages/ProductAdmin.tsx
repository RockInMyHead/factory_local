import { useEffect, useState } from "react";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { productApi, plans, type ProductStatus } from "@/lib/product";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { ChevronDown } from "lucide-react";
import "./ProductAdmin.css";
interface ProductAccount {
  id: number;
  name: string;
  plan: string | null;
  trial_ends_at: number | null;
  paid_until: number | null;
  is_internal: number;
  status: ProductStatus;
}
interface ProductReport {
  accounts: ProductAccount[];
  funnel: { step: string; accounts: number; medianMs: number | null }[];
  inactive: { id: number; name: string; lastStep: string }[];
}
const stepLabels: Record<string, string> = {
  signup_completed: "Завершили регистрацию",
  zone_created: "Создали зону",
  rack_created: "Добавили стеллаж",
  item_added: "Добавили товар",
  "search_used/qr_opened": "Воспользовались поиском или открыли QR-код",
  search_used: "Воспользовались поиском",
  qr_opened: "Открыли QR-код",
  activated: "Завершили активацию",
  request_submitted: "Оставили заявку",
  payment_completed: "Оплатили подписку",
};
const numberFormat = new Intl.NumberFormat("ru-RU");
const emptyPeriod = { from: "", to: "" };

function formatDuration(ms: number | null) {
  if (ms === null) return "—";
  if (ms < 60_000) return "Меньше минуты";
  const minutes = Math.floor(ms / 60_000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor(minutes / 60) % 24;
  if (days) return hours ? `${days} д. ${hours} ч.` : `${days} д.`;
  if (hours) return minutes % 60 ? `${hours} ч. ${minutes % 60} мин.` : `${hours} ч.`;
  return `${minutes} мин.`;
}

const toDateInput = (timestamp: number | null) =>
  timestamp === null ? "" : new Date(timestamp).toISOString().slice(0, 16);

function readDate(value: FormDataEntryValue, previous: number | null) {
  return value === toDateInput(previous) ? previous : value ? Date.parse(String(value) + "Z") : null;
}

export default function ProductAdmin() {
  const [data, setData] = useState<ProductReport | null>(null);
  const [draft, setDraft] = useState(emptyPeriod);
  const [period, setPeriod] = useState(emptyPeriod);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState<number | null>(null);
  const invalidPeriod = Boolean(draft.from && draft.to && draft.from > draft.to);
  const controlsBusy = loading || saving !== null;

  function applyPeriod(next: typeof emptyPeriod) {
    setLoading(true);
    setLoadError(false);
    setPeriod({ ...next });
  }

  useEffect(() => {
    let ignore = false;
    const { from, to } = period;
    const query = new URLSearchParams({ from, to: to ? `${to}T23:59:59.999Z` : "" });
    productApi(`admin/product-accounts?${query}`)
      .then((report: ProductReport) => { if (!ignore) setData(report); })
      .catch(() => { if (!ignore) setLoadError(true); })
      .finally(() => { if (!ignore) setLoading(false); });
    return () => { ignore = true; };
  }, [period]);

  async function save(account: ProductAccount, e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (controlsBusy) return;
    const form = new FormData(e.currentTarget);
    const plan = String(form.get("plan") || "") || null;
    const trialEndsAt = readDate(form.get("trialEndsAt") ?? "", account.trial_ends_at ?? null);
    const paidUntil = plan ? readDate(form.get("paidUntil") ?? "", account.paid_until ?? null) : null;
    const isInternal = form.get("isInternal") === "on";
    if (plan && (paidUntil === null || !Number.isFinite(paidUntil))) {
      toast.error("Укажите, до какого числа оплачена подписка");
      return;
    }
    setSaving(account.id);
    try {
      const status: ProductStatus = await productApi(`admin/product-accounts/${account.id}`, "PUT", {
        plan, trialEndsAt, paidUntil, isInternal,
      });
      setData(current => current && ({
        ...current,
        accounts: current.accounts.map(row => row.id === account.id ? {
          ...row, plan, trial_ends_at: trialEndsAt, paid_until: paidUntil, is_internal: Number(isInternal), status,
        } : row),
      }));
      toast.success(plan ? "Подписка сохранена" : "Доступ без платной подписки сохранён");
      if (isInternal !== Boolean(account.is_internal)) applyPeriod(period);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSaving(null);
    }
  }
  const query = search.trim().toLowerCase().replace(/^#/, "");
  const accounts = data?.accounts.filter((account) =>
    account.name.toLowerCase().includes(query) || String(account.id).includes(query)
  );
  const hasFunnelEvents = data?.funnel.some((row) => row.accounts > 0);

  return (
    <AdminLayout page="product">
      <div className="subscription-admin">
        <section className="subscription-admin__panel" aria-labelledby="subscription-funnel">
          <div className="subscription-admin__intro">
            <h2 id="subscription-funnel">Воронка активации</h2>
            <p>В отчёт входят компании, зарегистрированные не менее 7 дней назад. Внутренние аккаунты исключены.</p>
          </div>
          <form className="subscription-admin__filters" onSubmit={(event) => {
            event.preventDefault();
            if (!invalidPeriod && !controlsBusy) applyPeriod(draft);
          }}>
            <label>Регистрация с<input type="date" value={draft.from} onChange={(event) => setDraft({ ...draft, from: event.target.value })} /></label>
            <label>Регистрация по<input type="date" value={draft.to} onChange={(event) => setDraft({ ...draft, to: event.target.value })} /></label>
            <Button type="submit" disabled={controlsBusy || invalidPeriod}>Показать</Button>
            <Button variant="outline" type="button" disabled={controlsBusy || (!draft.from && !draft.to && !period.from && !period.to)} onClick={() => {
              setDraft(emptyPeriod);
              applyPeriod(emptyPeriod);
            }}>Сбросить даты</Button>
          </form>
          <p className="subscription-admin__note">Даты регистрации указаны по UTC. Пустые поля означают «за всё время».</p>
          {invalidPeriod && <p role="alert">Дата начала должна быть раньше даты окончания или совпадать с ней.</p>}
          {loading && <p role="status">Загружаем отчёт…</p>}
          {loadError && <div className="subscription-admin__state" role="alert">
            <p>Не удалось загрузить отчёт. Попробуйте ещё раз.</p>
            <Button type="button" variant="outline" onClick={() => applyPeriod(period)}>Повторить</Button>
          </div>}
          {!loading && !loadError && data && (hasFunnelEvents ? (
            <div className="subscription-admin__table">
              <table>
                <thead><tr><th scope="col">Действие</th><th scope="col">Компаний</th><th scope="col">Медианное время от регистрации</th></tr></thead>
                <tbody>{data.funnel.map((row) => (
                  <tr key={row.step}>
                    <th scope="row">{stepLabels[row.step] ?? "Другое действие"}</th>
                    <td>{numberFormat.format(row.accounts)}</td>
                    <td>{formatDuration(row.medianMs)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          ) : <p className="subscription-admin__state">За выбранный период пока нет событий воронки.</p>)}
          {!loading && !loadError && !!data?.inactive.length && (
            <details className="subscription-admin__inactive">
              <summary>Компании, которые ещё не активировались <span>{numberFormat.format(data.inactive.length)}</span><ChevronDown size={16} aria-hidden="true" /></summary>
              <ul>{data.inactive.map((account) => (
                <li key={account.id}><span>{account.name} · #{account.id}</span><span>Последний шаг · {stepLabels[account.lastStep] ?? "Другое действие"}</span></li>
              ))}</ul>
            </details>
          )}
        </section>

        {data && <section className="subscription-admin__panel" aria-labelledby="subscription-companies">
          <div className="subscription-admin__intro subscription-admin__companies">
            <div>
              <h2 id="subscription-companies">Подписки компаний</h2>
              <p>Найдите компанию по названию или номеру и откройте её настройки. Фильтр дат применяется только к отчёту.</p>
            </div>
            <label>Поиск компании<input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Название или номер" /></label>
          </div>
          {!accounts?.length && <p className="subscription-admin__state">{query ? "Компании по этому запросу не найдены." : "Компаний пока нет."}</p>}
          {accounts?.map((account) => {
            const statusLabel = account.status.readonly
              ? "Только просмотр"
              : account.status.plan
                ? plans.plans.find((plan) => plan.id === account.status.plan)?.name || "Оплачено"
                : account.trial_ends_at ? "Пробный период" : "Существующий доступ";
            return (
              <details className="subscription-admin__account" key={account.id}>
                <summary>
                  <span><strong>{account.name}</strong><small>#{account.id}{account.is_internal ? " · Внутренний аккаунт" : ""}</small></span>
                  <span className="subscription-admin__badge">{statusLabel}</span>
                  <ChevronDown size={18} aria-hidden="true" />
                </summary>
                <form key={JSON.stringify([account.plan, account.paid_until, account.trial_ends_at, account.is_internal])} onSubmit={(event) => void save(account, event)}>
                  <div className="subscription-admin__account-fields">
                    <div><label htmlFor={`subscription-plan-${account.id}`}>Тариф</label><select id={`subscription-plan-${account.id}`} name="plan" defaultValue={account.plan || ""}>
                      <option value="">Без платной подписки</option>
                      {plans.plans.map((plan) => <option key={plan.id} value={plan.id}>{plan.name}</option>)}
                    </select></div>
                    <label>Пробный период до (UTC)<input type="datetime-local" name="trialEndsAt" defaultValue={toDateInput(account.trial_ends_at ?? null)} /></label>
                    <label>Оплачено до (UTC)<input type="datetime-local" name="paidUntil" defaultValue={toDateInput(account.paid_until ?? null)} /></label>
                  </div>
                  <p className="subscription-admin__note">Пустая дата пробного периода сохраняет доступ существующей компании. Чтобы снять платный тариф, выберите «Без платной подписки» и сохраните.</p>
                  <div className="subscription-admin__account-actions">
                    <label><input type="checkbox" name="isInternal" defaultChecked={!!account.is_internal} /> Внутренний / тестовый аккаунт</label>
                    <Button type="submit" disabled={controlsBusy}>{saving === account.id ? "Сохраняем…" : "Сохранить подписку"}</Button>
                  </div>
                </form>
              </details>
            );
          })}
        </section>}
      </div>
    </AdminLayout>
  );
}
