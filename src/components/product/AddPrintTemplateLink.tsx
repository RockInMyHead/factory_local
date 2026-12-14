import { PlusCircle } from 'lucide-react';
import { Link } from 'react-router-dom';

export function AddPrintTemplateLink() {
  return (
    <Link
      to="/constructor"
      className="inline-flex min-h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-[#bfd5f0] bg-[#f8fbff] px-2 py-1 text-center text-xs font-semibold leading-tight text-blue-700 transition hover:border-blue-300 hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
    >
      <PlusCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      Добавить шаблон
    </Link>
  );
}
