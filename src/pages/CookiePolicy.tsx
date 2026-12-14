import { LegalDocumentLayout } from '@/components/editorial/LegalDocumentLayout';

const CookiePolicy = () => (
  <LegalDocumentLayout navTag="COOKIES" title="Политика cookie">
    <section>
      <h2 className="text-base font-bold uppercase tracking-[0.08em] text-slate-950">
        1. Общие положения
      </h2>
      <p className="mt-3 text-slate-600">
        Сервис Smart Space / «Умный склад» использует технологии хранения данных в браузере
        (cookie и localStorage), чтобы обеспечить вход в систему, сохранение состояния склада и
        удобство работы с приложением.
      </p>
    </section>
    <section>
      <h2 className="text-base font-bold uppercase tracking-[0.08em] text-slate-950">
        2. Что мы сохраняем
      </h2>
      <ul className="mt-3 list-inside list-disc space-y-2 text-slate-600">
        <li>
          <span className="font-semibold text-slate-900">Токен авторизации</span> — для
          распознавания сессии после входа.
        </li>
        <li>
          <span className="font-semibold text-slate-900">Настройки и данные приложения</span> —
          в том числе состояние сцены склада при синхронизации с сервером.
        </li>
        <li>
          <span className="font-semibold text-slate-900">Выбор по cookie-баннеру</span> — факт
          принятия или отказа от необязательных категорий.
        </li>
        <li>
          <span className="font-semibold text-slate-900">Собственная аналитика</span> — после согласия
          в браузере сохраняется случайный идентификатор для подсчёта просмотров главной и уникальных
          браузеров. На сервере хранится его защищённый хеш и дневные показатели за 90 дней,
          без IP-адресов, содержимого форм и записей экрана. При отказе сбор прекращается,
          идентификатор удаляется из браузера. Также Яндекс Метрика
          (счётчик 113338544) может собирать сведения о посещённых страницах и действиях на сайте,
          включая записи Вебвизора. Она запускается только после нажатия «Принять».
        </li>
      </ul>
    </section>
    <section>
      <h2 className="text-base font-bold uppercase tracking-[0.08em] text-slate-950">
        3. Согласие и отказ
      </h2>
      <p className="mt-3 text-slate-600">
        Кнопка «Принять» разрешает аналитические технологии. При отказе собственная аналитика не отправляет события и Яндекс Метрика не загружается;
        базовые функции сайта могут использовать необходимое техническое хранение.
      </p>
    </section>
    <section>
      <h2 className="text-base font-bold uppercase tracking-[0.08em] text-slate-950">
        4. Как изменить решение
      </h2>
      <p className="mt-3 text-slate-600">
        Изменить выбор можно через «Настройки cookie» внизу главной страницы. Также вы можете
        очистить данные сайта в настройках браузера.
      </p>
    </section>
  </LegalDocumentLayout>
);

export default CookiePolicy;
