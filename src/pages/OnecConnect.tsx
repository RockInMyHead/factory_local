import { WarehouseHeader } from '@/components/warehouse/WarehouseHeader';
import { SiteFooter } from '@/components/home/SiteChrome';
import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { companyHasFeature, useAuthStore } from '@/store/authStore';

export default function OnecConnect() {
  const user = useAuthStore((state) => state.user);
  const token = useAuthStore((state) => state.token);
  const location = useLocation();
  const code = location.hash.slice(1);
  const [automatic, setAutomatic] = useState(false);
  const [pending, setPending] = useState(false);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState('');
  const featureOneC = companyHasFeature(user, 'oneCIntegration');

  if (!user) return null;

  const validRequest = /^[a-f0-9]{32}$/.test(code) && Boolean(user.companyId);

  async function confirm() {
    setPending(true);
    setError('');
    try {
      const response = await fetch('/api/onec-pairing/confirm', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
        },
        body: JSON.stringify({ code, automatic }),
      });
      if (!response.ok) {
        const details = await response.json().catch(() => null);
        throw new Error(details?.error || 'Не удалось подтвердить подключение. Повторите попытку.');
      }
      setConnected(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Не удалось подтвердить подключение.');
    } finally {
      setPending(false);
    }
  }

  return (
    <div>
      <WarehouseHeader />
      <main className="grid min-h-[70vh] place-items-center bg-[#eef4fd] p-4 text-[#233d65]">
        <section className="w-full max-w-md space-y-5 rounded-2xl border border-white bg-white p-6 shadow-sm sm:p-8">
          <h1 className="text-2xl font-bold">Подключение 1С</h1>
          {connected ? (
            <p role="status">Подключение подтверждено. Вернитесь в 1С, чтобы расширение получило ключи.</p>
          ) : validRequest ? (
            <>
              <p>
                Склад <strong>{user.companyName || user.companyId}</strong>. Сверьте код с кодом в открытой форме 1С.
              </p>
              <p className="rounded-lg bg-[#eef4fd] px-4 py-3 font-mono text-lg tracking-widest">
                {code.slice(-8).toUpperCase()}
              </p>
              <p>
                Подтверждая подключение, вы разрешаете передавать в Open Factory названия, коды, артикулы и
                идентификаторы товаров. Когда вы пользуетесь чатом, вопрос и данные, нужные для ответа, могут
                передаваться поставщику модели.
              </p>
              <label className="flex items-start gap-3">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={automatic}
                  onChange={(event) => setAutomatic(event.target.checked)}
                  disabled={pending}
                />
                <span>Передать каталог сразу и обновлять каждые 15 минут, пока открыта форма 1С</span>
              </label>
              <button
                type="button"
                onClick={() => void confirm()}
                disabled={pending}
                className="w-full rounded-lg bg-[#3678bc] px-4 py-3 font-semibold text-white disabled:opacity-60"
              >
                {pending ? 'Подтверждаем…' : 'Подтвердить подключение'}
              </button>
            </>
          ) : featureOneC ? (
            <>
              <p role="status">
                Для склада <strong>{user.companyName || 'этого аккаунта'}</strong> доступ к 1С уже включён в админке.
              </p>
              <p>
                Чтобы передать каталог и остатки, откройте форму расширения в 1С — она пришлёт ссылку с кодом
                подтверждения. Пока расширение связано, номенклатура доступна на складе.
              </p>
              <Link
                to="/app?onec=1"
                className="block w-full rounded-lg bg-[#3678bc] px-4 py-3 text-center font-semibold text-white"
              >
                Открыть склад и номенклатуру 1С
              </Link>
            </>
          ) : (
            <p>Откройте ссылку из расширения 1С и войдите в аккаунт нужного склада.</p>
          )}
          {error && (
            <p role="alert" className="text-red-700">
              {error}
            </p>
          )}
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
