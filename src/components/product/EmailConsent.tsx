import { useEffect, useState } from "react";
import { productApi } from "@/lib/product";
import { toast } from "sonner";
export function EmailConsent() {
  const [enabled, setEnabled] = useState(false),
    [ready, setReady] = useState(false);
  useEffect(() => {
    void productApi("product/consent")
      .then((s) => {
        setEnabled(s.enabled);
        setReady(true);
      })
      .catch(() => {});
  }, []);
  return (
    <label className="my-4 flex items-center gap-3 text-sm">
      <input
        type="checkbox"
        disabled={!ready}
        checked={enabled}
        onChange={async (e) => {
          const value = e.target.checked;
          try {
            await productApi("product/consent", "PUT", { enabled: value });
            setEnabled(value);
          } catch {
            toast.error("Не удалось сохранить согласие");
          }
        }}
      />
      Письма с подсказками по настройке
    </label>
  );
}
