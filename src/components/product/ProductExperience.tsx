import { localWarehouse } from '@/lib/localWarehouse';
import { BrandIcon } from '@/components/product/BrandIcon';
import integrationDialogImage from '@/assets/integration-dialog.webp';
import { CreditCard, FileSpreadsheet, MousePointer2, Pencil } from 'lucide-react';
import { SaveIndicator } from "./SaveIndicator";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { companyHasFeature, useAuthStore, useCanEditWarehouse } from "@/store/authStore";
import { useWarehouseStore, getShelfLevelSlotCount } from "@/store/warehouseStore";
import {
  onboardingPatch,
  refreshProduct,
  showUpsell,
  trackProduct,
  useProductStore,
} from "@/lib/product";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import "./product.css";
const steps = [
  ["zone_created", "Нарисуйте зону"],
  ["rack_created", "Поставьте стеллаж"],
  ["item_added", "Добавьте товар"],
  ["search_used", "Найдите товар через поиск"],
  ["qr_opened", "Откройте QR-код стеллажа или товара"],
];
const RACK_GUIDE_DURATION = 950;

export function ProductExperience({ hasPaidPlan, viewMode, hideStatusBar = false }: { hideStatusBar?: boolean; hasPaidPlan: boolean; viewMode: '2d' | '3d' }) {
  const statusBarRef = useRef<HTMLDivElement>(null);
  const rackGuideTimer = useRef<number | null>(null);
  const [rackGuide, setRackGuide] = useState<{ target: DOMRect; startX: number; startY: number } | null>(null);
  const selectedTool = useWarehouseStore((s) => s.selectedTool);
  const canEdit = useCanEditWarehouse();
  const featureShelves = useAuthStore((s) => companyHasFeature(s.user, "shelves"));

  useEffect(() => () => {
    if (rackGuideTimer.current !== null) window.clearTimeout(rackGuideTimer.current);
  }, []);
  const navigate = useNavigate();
  const featureOneC = useAuthStore((s) => companyHasFeature(s.user, "oneCIntegration"));
  useEffect(() => {
    const bar = statusBarRef.current;
    const shell = bar?.parentElement;
    if (!bar || !shell) return;
    const measure = () => {
      const end = bar.getBoundingClientRect().bottom - shell.getBoundingClientRect().top;
      shell.style.setProperty("--product-status-end", `${end}px`);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    window.addEventListener("resize", measure);
    measure();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      shell.style.removeProperty("--product-status-end");
    };
  }, [hasPaidPlan, hideStatusBar]);
  const user = useAuthStore((s) => s.user),
    token = useAuthStore((s) => s.token);
  const status = useProductStore((s) => s.status);
  const activeRoomId = useWarehouseStore(s=>s.activeRoomId);
  const shelves = useWarehouseStore((s) => s.shelves),
    rooms = useWarehouseStore((s) => s.rooms);
  const infoOpen = useWarehouseStore((s) => s.itemInfoOpen);
  const [feature, setFeature] = useState(""),
    [hideConfirm, setHideConfirm] = useState(false),
    [name, setName] = useState("Склад 1"),
    [rename, setRename] = useState(false),
    [skipped, setSkipped] = useState(false),
    [rackHintSkipped, setRackHintSkipped] = useState(false),
    [reminderHidden, setReminderHidden] = useState(false);
  useEffect(() => {
    if (!token) return;
    useProductStore.setState({ status: null, loaded: false });
    void refreshProduct().catch(() => {});
    const timer = window.setInterval(
      () => void refreshProduct().catch(() => {}),
      60000,
    );
    const listener = (e: Event) => {
      const f = (e as CustomEvent<string>).detail;
      if (
        f === "oneCIntegration" &&
        companyHasFeature(useAuthStore.getState().user, "oneCIntegration")
      ) {
        navigate("/app?onec=1");
        return;
      }
      if (localWarehouse) return;
      setFeature(f);
      trackProduct("upsell_shown", { feature: f });
    };
    const openOneCCatalog = () => navigate("/app?onec=1");
    const restore = () => {
      if (useAuthStore.getState().user?.product?.plan) return;
      void onboardingPatch({ hidden: false, collapsed: false }).catch(() =>
        toast.error("Не удалось вернуть подсказки"),
      );
    };
    const renameRoom=()=>{const state=useWarehouseStore.getState();const room=state.rooms.find(r=>r.id===state.activeRoomId)??state.rooms[0];setName(room?.name??'Склад 1');setRename(true);};
    window.addEventListener('product-rename-warehouse',renameRoom);
    const saved = () => void refreshProduct().catch(() => {});
    window.addEventListener("warehouse-saved", saved);
    window.addEventListener("product-upsell", listener);
    window.addEventListener("product-onec-open", openOneCCatalog);
    window.addEventListener("product-onec-catalog", openOneCCatalog);
    window.addEventListener("product-onboarding", restore);
    return () => {
      clearInterval(timer);
      window.removeEventListener('product-rename-warehouse',renameRoom);
      window.removeEventListener("warehouse-saved", saved);
      window.removeEventListener("product-upsell", listener);
      window.removeEventListener("product-onec-open", openOneCCatalog);
      window.removeEventListener("product-onec-catalog", openOneCCatalog);
      window.removeEventListener("product-onboarding", restore);
    };
  }, [navigate, token]);
  useEffect(() => {
    if (
      hasPaidPlan ||
      !status?.managed ||
      status.onboarding.namePromptDone ||
      rooms[0]?.name === "Склад 1"
    )
      return;
    void onboardingPatch({ namePromptDone: true }).catch(() => {});
  }, [hasPaidPlan, status?.managed, status?.onboarding.namePromptDone, rooms]);
  useEffect(() => {
    if (
      hasPaidPlan ||
      !status?.managed ||
      ![1, 3].includes(status.daysLeft ?? 0)
    )
      return;
    const key = `trial-reminder-${user?.companyId}-${status.trialEndsAt}-${status.daysLeft}`;
    if (!sessionStorage.getItem(key)) {
      sessionStorage.setItem(key, "1");
      trackProduct("trial_reminder_sent", {
        days_left: status.daysLeft,
        channel: "in_app",
      });
    }
  }, [hasPaidPlan, status?.daysLeft, status?.managed, status?.trialEndsAt, user?.companyId]);
  useEffect(() => {
    if (hasPaidPlan || status?.onboarding.steps.length !== 5 || status.onboarding.collapsed)
      return;
    const id = setTimeout(
      () => void onboardingPatch({ collapsed: true }).catch(() => {}),
      8000,
    );
    return () => clearTimeout(id);
  }, [hasPaidPlan, status?.onboarding.steps.length, status?.onboarding.collapsed]);
  if (!user || user.role === "admin") return null;
  const o = status?.onboarding,
    count = o?.steps.length ?? 0;
  const naming =
    !hasPaidPlan && !!status?.managed && !o?.namePromptDone && rooms[0]?.name === "Склад 1";
  const patch = (body: Record<string, boolean>) =>
    void onboardingPatch(body).catch(() =>
      toast.error("Не удалось сохранить подсказки"),
    );
  const saveName = () => {
    if (status?.readonly) {
      showUpsell("readonly");
      return;
    }
    const room = rename ? rooms.find(r=>r.id===activeRoomId)??rooms[0] : rooms[0];
    if (!room || !name.trim()) return;
    useWarehouseStore.setState({
      rooms: rooms.map((r) =>
        r.id === room.id ? { ...r, name: name.trim().slice(0, 120) } : r,
      ),
    });
    patch({ namePromptDone: true });
    setRename(false);
    setSkipped(false);
  };
  const run = (event: string) => {
    const s = useWarehouseStore.getState();
    if (status?.readonly) {
      showUpsell("readonly");
      return;
    }
    if (event === "zone_created") s.setTool("zone");
    if (event === "rack_created") s.setTool("shelf");
    if (event === "item_added") {
      if (!s.shelves[0]) toast.info("Сначала поставьте стеллаж");
      else {
        const shelf=s.shelves[0];let target=[0,0];let found=false;
        for(let level=0;level<shelf.beamTiers&&!found;level++)if(!shelf.removedLevels?.includes(level))for(let slot=0;slot<getShelfLevelSlotCount(shelf,level);slot++) {
          const occupied=s.items.some(i=>i.shelfId===shelf.id&&(i.shelfLevel??0)===level&&(i.shelfSlot??0)===slot)||s.pallets.some(p=>p.shelfId===shelf.id&&p.shelfLevel===level&&p.position===slot)||s.boxes.some(b=>b.shelfId===shelf.id&&b.shelfLevel===level&&b.position===slot);
          if(!occupied){target=[level,slot];found=true;break;}
        }
        if (!found) return toast.info("Нет свободных ячеек на стеллаже");
        s.openAddItemDialog(`shelf:${encodeURIComponent(shelf.id)}:${target[0]}:${target[1]}`);
      }
    }
    if (event === "search_used") {
      const input = Array.from(document.querySelectorAll<HTMLInputElement>('input[aria-label="Поиск товаров и коробок"]'))
        .find(element => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden');
      if (input) {
        input.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        input.focus({ preventScroll: true });
        input.select();
        input.animate([{ boxShadow: '0 0 0 4px #397fc855' }, { boxShadow: '0 0 0 0px #397fc800' }], { duration: 1200 });
        toast.info(s.items.length ? 'Введите название товара в строке поиска сверху' : 'Сначала добавьте товар, затем найдите его по названию в поиске сверху');
      } else {
        toast.info('Откройте строку поиска в верхней панели склада');
      }
    }
    if (event === "qr_opened") {
      if (s.shelves[0]) s.selectItem(s.shelves[0].id, "shelf", true);
      else toast.info("Сначала поставьте стеллаж");
    }
  };
  const startRackGuide = (button: HTMLButtonElement) => {
    if (rackGuideTimer.current !== null) return;
    if (status?.readonly) {
      showUpsell("readonly");
      return;
    }
    const tool = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-warehouse-tool="shelf"]'))
      .find((element) => !element.disabled && element.getClientRects().length > 0);
    if (!tool || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      if (tool) tool.click();
      else run("rack_created");
      return;
    }

    tool.scrollIntoView({ block: "nearest", inline: "nearest" });
    const origin = button.getBoundingClientRect();
    setRackGuide({ target: tool.getBoundingClientRect(), startX: origin.left + origin.width / 2, startY: origin.top + origin.height / 2 });
    rackGuideTimer.current = window.setTimeout(() => {
      rackGuideTimer.current = null;
      setRackGuide(null);
      if (tool.isConnected) tool.click();
    }, RACK_GUIDE_DURATION);
  };

  return (
    <>
      {!localWarehouse && !hasPaidPlan && !hideStatusBar && (
        <div className="product-status" ref={statusBarRef}>
          <SaveIndicator />
          <nav className="product-status__actions" aria-label="Управление складом">
            <Link to="/app/pricing"><CreditCard size={17} aria-hidden="true" />Тариф</Link>
            <Link to="/app/import"><FileSpreadsheet size={17} aria-hidden="true" />Импорт товаров</Link>
            <button
              className="product-status__connect"
              onClick={() =>
                featureOneC ? navigate("/app?onec=1") : showUpsell("oneCIntegration")
              }
            >
              <BrandIcon name="integrations" size={20} />
              {featureOneC ? "Номенклатура 1С" : "Подключить 1С"}
            </button>
            <button onClick={() => window.dispatchEvent(new Event("product-rename-warehouse"))}>
              <Pencil size={17} aria-hidden="true" />Переименовать склад
            </button>
          </nav>
          {status?.managed && (
            <>
              <span>
                {status.readonly
                  ? "Только просмотр"
                  : status.daysLeft === 1
                    ? "Пробный период: последний день"
                    : `Пробный период: осталось ${status.daysLeft} ${(status.daysLeft ?? 0) >= 2 && (status.daysLeft ?? 0) <= 4 ? "дня" : "дней"}`}
              </span>
              <Link to="/app/pricing">Выбрать тариф</Link>
            </>
          )}
          {skipped && (
            <span>
              Это ваш склад, его можно переименовать{" "}
              <button onClick={() => setRename(true)}>Переименовать</button>
            </span>
          )}
          {status?.managed &&
            [1, 3].includes(status.daysLeft ?? 0) &&
            !reminderHidden && (
              <div className="product-reminder">
                Пробный период закончится через {status.daysLeft}{" "}
                {status.daysLeft === 1 ? "день" : "дня"}. Данные сохранятся.
                Выберите тариф, чтобы продолжить работу{" "}
                <Link to="/app/pricing">Выбрать тариф</Link>
                <button
                  aria-label="Закрыть напоминание"
                  onClick={() => setReminderHidden(true)}
                >
                  ×
                </button>
              </div>
            )}
        </div>
      )}
      {!localWarehouse && !hasPaidPlan && status?.managed && !naming && !o?.hidden && !infoOpen && (
        <aside className="product-onboarding" aria-label="Первые шаги">
          <div className="flex justify-between gap-3">
            <button onClick={() => patch({ collapsed: !o?.collapsed })}>
              <strong>Первые шаги · {count} из 5</strong>
            </button>
            <button
              aria-label="Скрыть первые шаги"
              onClick={() => setHideConfirm(true)}
            >
              ×
            </button>
          </div>
          {!o?.collapsed && (
            <>
              {steps.map(([event, label]) => (
                <button
                  className="product-step"
                  key={event}
                  onClick={() => run(event)}
                >
                  <span>{o?.steps.includes(event) ? "✓" : "○"}</span>
                  {label}
                </button>
              ))}
              {count === 5 && (
                <div>
                  Готово! Склад настроен. Дальше: загрузите товары списком или
                  подключите 1С
                  <div className="flex gap-2">
                    <Link to="/app/import">Загрузить из Excel</Link>
                    <button
                      onClick={() =>
                        featureOneC ? navigate("/app?onec=1") : showUpsell("oneCIntegration")
                      }
                    >
                      {featureOneC ? "Номенклатура 1С" : "Подключить 1С"}
                    </button>
                    <button onClick={() => patch({ collapsed: true })}>
                      Свернуть
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </aside>
      )}
      {!hasPaidPlan && viewMode === "3d" && status?.managed && featureShelves && (canEdit || status.readonly) && !shelves.length && !naming && !infoOpen && !rackHintSkipped && (
        selectedTool === "shelf" ? (
          <div className="product-empty product-empty--placement" role="status">
            <strong>Отлично, стеллаж выбран!</strong>
            <p>Нажмите на свободное место на полу склада, чтобы поставить стеллаж.</p>
          </div>
        ) : (
          <div className="product-empty">
            <strong>Начните со стеллажа</strong>
            <Button type="button" disabled={!!rackGuide} onClick={(event) => startRackGuide(event.currentTarget)}>
              <BrandIcon name="rack" className="rounded-sm bg-white" />
              Поставить стеллаж
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="h-7 self-center px-2 text-xs font-medium text-slate-600 hover:text-slate-900"
              onClick={() => setRackHintSkipped(true)}
            >
              Пропустить
            </Button>
          </div>
        )
      )}
      {rackGuide && viewMode === "3d" && createPortal(
        <div className="product-rack-guide" aria-hidden="true">
          <div className="product-rack-guide__spot" style={{
            left: rackGuide.target.left - 4,
            top: rackGuide.target.top - 4,
            width: rackGuide.target.width + 8,
            height: rackGuide.target.height + 8,
          }} />
          <span className="product-rack-guide__cursor" style={{
            left: rackGuide.target.left + rackGuide.target.width / 2,
            top: rackGuide.target.top + rackGuide.target.height / 2,
            "--cursor-start-x": `${rackGuide.startX - rackGuide.target.left - rackGuide.target.width / 2}px`,
            "--cursor-start-y": `${rackGuide.startY - rackGuide.target.top - rackGuide.target.height / 2}px`,
          } as CSSProperties}>
            <MousePointer2 size={26} fill="currentColor" />
          </span>
        </div>,
        document.body,
      )}
      <Dialog
        open={naming || rename}
        onOpenChange={(open) => {
          if (!open) {
            patch({ namePromptDone: true });
            setRename(false);
          }
        }}
      >
        <DialogContent className="warehouse-name-dialog">
          <DialogHeader>
            <DialogTitle className="warehouse-name-dialog__title">Дайте складу имя</DialogTitle>
            <DialogDescription>
              Например, «Основной склад» или «Склад на Тульской». Название можно изменить в любой момент.
            </DialogDescription>
          </DialogHeader>
          <label className="warehouse-name-dialog__field">
            Название склада
            <Input
              autoFocus
              placeholder="Например, Основной склад"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={120}
            />
          </label>
          <Button className="warehouse-name-dialog__save" onClick={saveName}>Сохранить название</Button>
          <Button
            className="warehouse-name-dialog__skip"
            variant="outline"
            onClick={() => {
              patch({ namePromptDone: true });
              setRename(false);
              setSkipped(true);
            }}
          >
            Пропустить
          </Button>
        </DialogContent>
      </Dialog>
      <Dialog open={!hasPaidPlan && hideConfirm} onOpenChange={setHideConfirm}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Скрыть подсказки? Их можно вернуть в меню «?»
            </DialogTitle>
          </DialogHeader>
          <Button
            onClick={() => {
              patch({ hidden: true });
              setHideConfirm(false);
            }}
          >
            Скрыть
          </Button>
          <Button variant="outline" onClick={() => setHideConfirm(false)}>
            Отмена
          </Button>
        </DialogContent>
      </Dialog>
      <UpsellDialog feature={feature} onClose={() => setFeature("")} />
    </>
  );
}
export function UpsellDialog({
  feature,
  onClose,
}: {
  feature: string;
  onClose: () => void;
}) {
  if (localWarehouse) return null;
  const alreadyHasOneC =
    feature === "oneCIntegration" &&
    companyHasFeature(useAuthStore.getState().user, "oneCIntegration");
  return (
    <Dialog
      open={!!feature && !alreadyHasOneC}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent viewportScroll className="product-upgrade">
        <img className="product-upgrade__image" src={integrationDialogImage} alt="Складские стеллажи и цифровая карта склада" width={960} height={640} />
        <DialogHeader>
          <DialogTitle className="product-upgrade__title">
            {feature === "readonly"
              ? "Только просмотр"
              : feature === "oneCIntegration"
                ? "Свяжем 1С с вашим складом"
                : "Возможности тарифа"}
          </DialogTitle>
          <DialogDescription className="product-upgrade__description">
            {feature === "readonly"
              ? "Пробный период закончился. Данные сохранены, выберите тариф, чтобы продолжить"
              : feature === "oneCIntegration"
                ? "Товары и остатки из вашей 1С — рядом с адресами хранения на карте склада."
                : "Доступно на тарифе 30 000 ₽/мес"}
          </DialogDescription>
        </DialogHeader>
        {feature === "oneCIntegration" && (
          <>
            <ol className="product-upgrade__steps">
              <li><span>1</span><div><strong>Обсудим вашу 1С</strong><p>Уточним конфигурацию, склад и нужные данные.</p></div></li>
              <li><span>2</span><div><strong>Подключим и проверим</strong><p>Настроим чтение товаров и остатков, сверим их с отчётом 1С.</p></div></li>
            </ol>
            <div className="product-upgrade__pilot"><strong>Пилот — 30 000 ₽ за месяц</strong><p>Подключение 1С включено. Стоимость пилота засчитывается в подписку. Далее — от 30 000 ₽/мес.</p></div>
            <p className="product-upgrade__note">На этом этапе данные из 1С только читаем. Передача изменений обратно — в разработке. Цены без НДС.</p>
          </>
        )}
        <Button className="product-upgrade__primary" asChild>
          <Link
            onClick={() =>
              trackProduct("upsell_clicked", {
                feature,
                action: feature === "readonly" ? "pay" : "request",
              })
            }
            to={`/app/pricing?request=${feature === "oneCIntegration" ? "1c" : feature === "readonly" ? "invoice" : "plan"}`}
          >
            {feature === "readonly" ? "Оплатить" : feature === "oneCIntegration" ? "Обсудить подключение" : "Оставить заявку"}
          </Link>
        </Button>
        {feature === "readonly" && (
          <Link to="/app/pricing?request=plan">Оставить заявку</Link>
        )}
        <Link className="product-upgrade__secondary"
          onClick={() =>
            trackProduct("upsell_clicked", { feature, action: "pricing" })
          }
          to="/app/pricing"
        >
          Посмотреть тарифы
        </Link>
      </DialogContent>
    </Dialog>
  );
}
