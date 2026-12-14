import { useLocation } from 'react-router-dom';
import { useEffect } from 'react';
import { PageShell } from '@/components/editorial/PageShell';

const NotFound = () => {
  const location = useLocation();

  useEffect(() => {
    console.error("404 Error: User attempted to access non-existent route:", location.pathname);
  }, [location.pathname]);

  return (
    <PageShell tag="404" title="Страница не найдена" intro="Запрошенный адрес отсутствует или был перемещён." backTo="/">
      <a
        href="/"
        className="inline-flex min-h-12 items-center justify-center rounded-full bg-slate-950 px-5 text-sm font-bold text-white transition hover:bg-slate-800"
      >
        На главную
      </a>
    </PageShell>
  );
};

export default NotFound;
