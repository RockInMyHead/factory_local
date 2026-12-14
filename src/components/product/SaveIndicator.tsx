import { useEffect, useState } from "react";
import { useWarehouseSaveStatus } from "@/store/warehouseSaveStatus";
export function SaveIndicator() {
  const status = useWarehouseSaveStatus();
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 60000);
    return () => clearInterval(id);
  }, []);
  const minutes = status.savedAt
    ? Math.floor((Date.now() - status.savedAt) / 60000)
    : 0;
  return (
    <span
      role="status"
      className={`product-save ${status.state === "error" ? "error" : ""}`}
    >
      {status.state === "saving" ? (
        "Сохраняем…"
      ) : status.state === "error" ? (
        <button onClick={() => status.retry?.()}>
          Не удалось сохранить. Повторить
        </button>
      ) : status.state === "saved" ? (
        `Сохранено · ${minutes ? `${minutes} мин назад` : "только что"}`
      ) : status.state === "loading" ? (
        "Загружаем склад…"
      ) : (
        ""
      )}
    </span>
  );
}
