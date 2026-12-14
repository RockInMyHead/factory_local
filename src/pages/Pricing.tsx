import { WarehouseHeader } from '@/components/warehouse/WarehouseHeader';
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import {
  plans,
  productApi,
  refreshProduct,
  trackProduct,
  useProductStore,
} from "@/lib/product";
import { useAuthStore } from "@/store/authStore";
import { toast } from "sonner";
import "@/components/product/product.css";
import { ArrowUpRight, Check } from "lucide-react";
import "./PricingCards.css";
import trialImage from '@/assets/pricing-trial.webp';
import integrationImage from '@/assets/pricing-integration.webp';
import customImage from '@/assets/pricing-custom.webp';
import { SiteHeader, SiteFooter } from "@/components/home/SiteChrome";
import "./PricingPage.css";
export function PlanCards({ publicPage = false }: { publicPage?: boolean }) {
  return (
    <div className="pricing-cards">
      <div className="pricing-cards__grid">
        <section className="pricing-cards__card pricing-cards__trial">
          <img className="pricing-cards__image" src={trialImage} alt="Небольшой склад со стеллажом и товарами" width={960} height={640} loading="lazy" />
          <p className="pricing-cards__eyebrow">ПОЗНАКОМЬТЕСЬ СО СКЛАДОМ</p>
          <h3>Бесплатно</h3>
          <p className="pricing-cards__price">0 ₽ <span>/ 14 дней</span></p>
          <p className="pricing-cards__caption">Без банковской карты</p>
          <ul>
            <li><Check size={16} aria-hidden="true" />Склад, карта, стеллажи и товары</li>
            <li><Check size={16} aria-hidden="true" />Поиск, QR и мобильное приложение</li>
            <li><Check size={16} aria-hidden="true" />Импорт до {plans.trialImportLimit} товаров суммарно</li>
          </ul>
          <p className="pricing-cards__note">Роли сотрудников доступны в платных тарифах.</p>
          <Link className="pricing-cards__button pricing-cards__button--light" to="/login?tab=register">Попробовать бесплатно <ArrowUpRight size={17} aria-hidden="true" /></Link>
        </section>
        {plans.plans.map((plan, index) => (
          <section className={`pricing-cards__card ${index === 0 ? 'pricing-cards__featured' : ''}`} key={plan.id}>
            <img className="pricing-cards__image" src={index === 0 ? integrationImage : customImage} alt={index === 0 ? "Склад и цифровой учёт товаров" : "Склад и производственное рабочее место"} width={960} height={640} loading="lazy" />
            <p className="pricing-cards__eyebrow">{index === 0 ? 'СКЛАД И ВАШ УЧЁТ' : 'ПОД ВАШИ ПРОЦЕССЫ'}</p>
            <h3>{plan.name}</h3>
            <p className="pricing-cards__price">{plan.price.toLocaleString("ru-RU")} ₽ <span>/ мес</span></p>
            <ul>{plan.benefits.map((benefit) => <li key={benefit}><Check size={16} aria-hidden="true" />{benefit}</li>)}</ul>
            <div className="pricing-cards__actions">
              <Link className="pricing-cards__button" to={publicPage ? "/login?tab=register" : `?request=invoice&plan=${plan.id}`}>{publicPage ? "Зарегистрироваться для получения счёта" : "Получить счёт"} <ArrowUpRight size={17} aria-hidden="true" /></Link>
              <Link className="pricing-cards__request" to={publicPage ? "/#proposal" : `?request=plan&plan=${plan.id}`}>Оставить заявку</Link>
            </div>
          </section>
        ))}
      </div>
      <div className="pricing-cards__terms">
        <div className="pricing-cards__term pricing-cards__term--pilot">
          <h3>Начните с пилота</h3>
          <p className="pricing-cards__term-price"><strong>{plans.pilotPrice.toLocaleString("ru-RU")} ₽</strong> за месяц</p>
          <p>Подключение 1С включено. Стоимость пилота засчитывается в подписку.</p>
        </div>
        <div className="pricing-cards__term">
          <h3>Оборудование для трекеров</h3>
          <p className="pricing-cards__term-price"><strong>{plans.equipmentPrice.toLocaleString("ru-RU")} ₽</strong> за штуку</p>
          <p>Метка или анкер оплачиваются отдельно. {plans.vatNote}.</p>
        </div>
      </div>
    </div>
  );
}
export default function Pricing({
  publicPage = false,
}: {
  publicPage?: boolean;
}) {
  const user = useAuthStore((s) => s.user),
    status = useProductStore((s) => s.status);
  const [params] = useSearchParams(),
    [sending, setSending] = useState(false);
  const request = params.get("request"),
    plan = params.get("plan") || "standard";
  useEffect(() => {
    if (!publicPage) {
      trackProduct("pricing_viewed");
      void refreshProduct().catch(() => {});
    }
  }, [publicPage]);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form=e.currentTarget;
    const values = Object.fromEntries(new FormData(e.currentTarget));
    setSending(true);
    try {
      await productApi("product/requests", "POST", {
        ...values,
        type: request,
      });
      toast.success("Спасибо! Мы свяжемся с вами");
      form.reset();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSending(false);
    }
  }
  return (
    <div className="pricing-site">{publicPage ? <SiteHeader /> : <WarehouseHeader />}<main className="pricing-page">
      {publicPage && <Link to="/">← На главную</Link>}
      <header className="pricing-page__heading">
        {publicPage && <p>OPEN FACTORY / ТАРИФЫ</p>}
        <h1>Выберите формат<br /><span>работы со складом</span></h1>
        <p>Начните бесплатно. Подключите интеграцию, когда будете готовы.</p>
      </header>
      {!publicPage && (
        <div className="pricing-page__status" role="status">
          <p>
            {status?.readonly
              ? "Только просмотр"
              : status?.plan
                ? `Тариф: ${plans.plans.find((p) => p.id === status.plan)?.name}`
                : status?.managed
                  ? `Пробный период: осталось ${status.daysLeft} дней`
                  : "Текущий доступ сохранён"}
          </p>
          {status?.trialEndsAt && (
            <p>
              Пробный период до{" "}
              {new Date(status.trialEndsAt).toLocaleDateString("ru-RU")}
            </p>
          )}
          {status?.paidUntil && status.plan && (
            <p>
              Оплачено до{" "}
              {new Date(status.paidUntil).toLocaleDateString("ru-RU")}
            </p>
          )}
          {status?.importRemaining !== null && status?.managed && (
            <p>Доступно для импорта: {status.importRemaining} товаров</p>
          )}
        </div>
      )}
      <PlanCards publicPage={publicPage} />
      <section className="pricing-page__comparison"><h2>Сравните возможности</h2><div className="pricing-page__table-scroll" tabIndex={0} role="region" aria-label="Сравнение тарифов"><table>
        <thead>
          <tr>
            <th>Возможность</th>
            <th>Пробный период</th>
            <th>30 000 ₽/мес</th>
            <th>60 000 ₽/мес</th>
          </tr>
        </thead>
        <tbody>
          {[
            [
              "Склад, карта, зоны, стеллажи, товары, поиск, QR, мобильное приложение",
              "✓",
              "✓",
              "✓",
            ],
            ["Импорт Excel/CSV", "До 100 товаров", "✓", "✓"],
            ["Подключение 1С, трекеры, CRM, роли сотрудников", "—", "✓", "✓"],
            ["Поддержка", "—", "✓", "По телефону, приоритетная"],
            ["Индивидуальная доработка", "—", "—", "✓"],
          ].map((row) => (
            <tr key={row[0]}>
              {row.map((v, i) => (
                <td key={i}>{v}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table></div></section>
      {!publicPage && request && (
        <section id="request" className="pricing-page__request">
          <h2>
            {request === "invoice"
              ? "Реквизиты"
              : request === "1c"
                ? "Подключить 1С"
                : "Оставить заявку"}
          </h2>
          {request === "1c" && (
            <p>
              Товары в 1С? Подключите 1С, и номенклатура с остатками подтянутся
              сами. Сейчас читаем номенклатуру и остатки, двусторонний обмен в
              разработке
            </p>
          )}
          <form onSubmit={submit}>
            <label>
              {request === "invoice" ? "Название организации" : "Имя"}
              <input name="name" required maxLength={150} />
            </label>
            <label>
              Email{request === "invoice" ? " для документов" : ""}
              <input
                type="email"
                name="email"
                defaultValue={user?.login?.includes("@") ? user.login : ""}
                required
              />
            </label>
            <label>
              Телефон
              <input name="phone" type="tel" required={request === "1c"} />
            </label>
            {request === "invoice" && (
              <>
                <label>
                  ИНН
                  <input name="inn" required pattern="[0-9]{10}([0-9]{2})?" />
                </label>
                <label>
                  КПП
                  <input name="kpp" pattern="[0-9]{9}" />
                </label>
              </>
            )}
            {request === "1c" && (
              <>
                <label>
                  Конфигурация 1С
                  <select name="configuration">
                    {["1С:ERP", "1С:УТ", "1С:КА", "Другая", "Не знаю"].map(
                      (c) => (
                        <option key={c}>{c}</option>
                      ),
                    )}
                  </select>
                </label>
                <label>
                  Количество SKU (примерно)
                  <input name="sku" type="number" min={0} />
                </label>
              </>
            )}
            <label>
              Тариф
              <select name="plan" defaultValue={plan}>
                {plans.plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} — {p.price.toLocaleString("ru-RU")} ₽/мес
                  </option>
                ))}
              </select>
            </label>
            <label>
              Комментарий
              <textarea name="comment" maxLength={2000} />
            </label>
            <Button disabled={sending}>
              {sending
                ? "Отправляем…"
                : request === "invoice"
                  ? "Запросить счёт"
                  : "Оставить заявку"}
            </Button>
          </form>
        </section>
      )}
    </main><SiteFooter /></div>
  );
}
