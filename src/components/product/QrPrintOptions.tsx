import { BrandIcon } from '@/components/product/BrandIcon';
import type { PrintObjectData, PrintTemplate } from '@/lib/printTemplates';
import { downloadQrLabel, printQrSvg, printQrSvgUsb, printQrTemplateFallback } from "@/lib/qrExport";
import { useAuthStore } from "@/store/authStore";
import { Download, FileText, Settings2 } from 'lucide-react';

const secondaryAction =
  "group inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[#d5e2f2] bg-white px-3.5 py-2.5 font-['Inter'] text-[12px] font-bold text-[#356fae] shadow-[0_5px_16px_rgba(38,79,130,0.06)] transition-all duration-200 hover:-translate-y-0.5 hover:border-[#b9cfe8] hover:bg-[#edf4fd] hover:text-[#245f9f] hover:shadow-[0_9px_20px_rgba(38,79,130,0.12)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#397fc8] focus-visible:ring-offset-2 active:translate-y-0";
export function QrPrintOptions({
  container,
  title,
  value,
  printData,
  template,
}: {
  container: React.RefObject<HTMLDivElement>;
  title: string;
  value: string;
  printData?: PrintObjectData | null;
  template?: PrintTemplate;
}) {
  const token = useAuthStore((s) => s.token);
  return (
    <div className="my-3 grid grid-cols-2 gap-2 sm:grid-cols-2">
      <button
        type="button"
        className={secondaryAction}
        onClick={() => {
          if (printData) void printQrTemplateFallback(container.current, title, value, printData, template);
          else printQrSvg(container.current, title, value);
        }}
      >
        <BrandIcon name="printer" className="h-4 w-4 stroke-[1.8]" />
        Печать через браузер
      </button>
      <button
        type="button"
        className={secondaryAction}
        onClick={() => void downloadQrLabel(container.current, title, value, "pdf", printData, template)}
      >
        <FileText className="h-4 w-4 stroke-[1.8]" aria-hidden="true" />
        Скачать PDF
      </button>
      <button
        type="button"
        className={secondaryAction}
        onClick={() =>
          void downloadQrLabel(container.current, title, value, "png", printData, template)
        }
      >
        <Download className="h-4 w-4 stroke-[1.8]" aria-hidden="true" />
        Скачать PNG
      </button>
      <button
        type="button"
        className={`${secondaryAction} col-span-2 bg-[#edf4fd] sm:col-span-1`}
        onClick={() =>
          void printQrSvgUsb(container.current, title, value, token, printData ?? undefined, template)
        }
      >
        <BrandIcon name="printer" className="h-4 w-4 stroke-[1.8]" />
        Термопринтер по USB
      </button>
      <button
        type="button"
        className={`${secondaryAction} col-span-2 sm:col-span-1`}
        onClick={() =>
          window.dispatchEvent(new Event("product-printer-settings"))
        }
      >
        <Settings2 className="h-4 w-4 stroke-[1.8]" aria-hidden="true" />
        Настройки печати
      </button>
    </div>
  );
}
