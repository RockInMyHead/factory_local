import { activeTiers } from '@/store/shelfLevels';
import { useEffect, useState } from "react";
import {
  buildShelfItemTargetId,
  getShelfLevelSlotCount,
  useWarehouseStore,
} from "@/store/warehouseStore";
import { useCanEditWarehouse } from "@/store/authStore";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { ArrowRight, MapPin, PackagePlus, X } from "lucide-react";

const primaryAction =
  "min-h-11 rounded-xl border-0 bg-[#397fc8] px-5 font-['Inter'] text-sm font-extrabold text-white shadow-[0_9px_22px_rgba(57,127,200,0.24)] transition-all duration-200 hover:-translate-y-0.5 hover:bg-[#286db5] hover:shadow-[0_12px_28px_rgba(57,127,200,0.3)] focus-visible:ring-[#397fc8] active:translate-y-0";
const placementSelect =
  "mt-1.5 h-11 w-full appearance-auto rounded-xl border border-[#d5e2f2] bg-[#f7faff] px-3 font-['Inter'] text-sm font-semibold text-[#263e66] outline-none transition focus:border-[#397fc8] focus:ring-2 focus:ring-[#397fc8]/15";
export function CellPlacement() {
  const shelves = useWarehouseStore((s) => s.shelves),
    selected = useWarehouseStore((s) => s.selectedItemId),
    type = useWarehouseStore((s) => s.selectedObjectType),
    canEdit = useCanEditWarehouse();
  const [shelfId, setShelfId] = useState(""),
    [requestedLevel, setLevel] = useState(0),
    [slot, setSlot] = useState(0),
    [moving, setMoving] = useState(false);
  useEffect(() => {
    setMoving(false);
  }, [selected]);
  const s = shelves.find((s) => s.id === (shelfId || shelves[0]?.id));
  const levels = s ? activeTiers(s) : [];
  const level = levels.includes(requestedLevel) ? requestedLevel : levels[0] ?? 0;
  const match =
    type === "shelfSlot"
      ? /^shelf-slot:(.+):(\d+):(\d+)$/.exec(selected || "")
      : null;
  if (!canEdit) return null;
  if (match)
    return (
      <Button className={primaryAction}
        onClick={() =>
          useWarehouseStore
            .getState()
            .openAddItemDialog(
              buildShelfItemTargetId(
                match[1],
                Number(match[2]),
                Number(match[3]),
              ),
            )
        }
      >
        <PackagePlus className="h-4 w-4" aria-hidden="true" />
        Добавить товар сюда
      </Button>
    );
  if ((type !== "item" && type !== "box") || !selected) return null;
  const isBox = type === "box";
  return (
    <div className="my-3">
      <Button className={moving ? "min-h-11 rounded-xl border-[#d5e2f2] bg-white px-5 font-['Inter'] text-sm font-bold text-[#356fae] hover:bg-[#edf4fd]" : primaryAction} variant={moving ? "outline" : "default"} onClick={() => setMoving(!moving)}>
        {moving ? <X className="h-4 w-4" aria-hidden="true" /> : <MapPin className="h-4 w-4" aria-hidden="true" />}
        {moving ? "Скрыть выбор ячейки" : "Переместить в ячейку"}
      </Button>
      {moving && s && (
        <div className="my-3 grid gap-3 rounded-2xl border border-[#dce7f5] bg-[#f7faff] p-3 shadow-[0_10px_24px_rgba(38,79,130,0.06)]">
          <label className="font-['Inter'] text-xs font-bold text-[#405979]">
            Стеллаж
            <select
              className={placementSelect}
              value={s.id}
              onChange={(e) => {
                setShelfId(e.target.value);
                setLevel(0);
                setSlot(0);
              }}
            >
              {shelves.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="font-['Inter'] text-xs font-bold text-[#405979]">
            Ярус
            <select
              aria-label="Ярус назначения"
              className={placementSelect}
              value={level}
              onChange={(e) => {
                setLevel(Number(e.target.value));
                setSlot(0);
              }}
            >
              {levels.map(i => (
                <option key={i} value={i}>
                  {i + 1}
                </option>
              ))}
            </select>
          </label>
          <label className="font-['Inter'] text-xs font-bold text-[#405979]">
            Слот
            <select
              aria-label="Слот назначения"
              className={placementSelect}
              value={slot}
              onChange={(e) => setSlot(Number(e.target.value))}
            >
              {Array.from(
                { length: getShelfLevelSlotCount(s, level) },
                (_, i) => (
                  <option key={i} value={i}>
                    {i + 1}
                  </option>
                ),
              )}
            </select>
          </label>
          <Button className={`${primaryAction} mt-1 w-full`}
            onClick={() => {
              const store = useWarehouseStore.getState();
              const moved = isBox
                ? store.moveBoxToShelf(selected, s.id, level, slot)
                : store.moveItemToShelf(selected, s.id, level, slot);
              if (moved) {
                setMoving(false);
                toast.success(isBox ? "Коробка перемещена" : "Товар перемещён");
              } else toast.error("Недостаточно места в выбранной ячейке");
            }}
          >
            Переместить
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      )}
    </div>
  );
}
