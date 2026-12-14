import { Link, useLocation } from 'react-router-dom';
import homeLogo from '@/assets/home-logo.jpg';
import addressedStorageImage from '@/assets/seo-addressed-storage.webp';
import productSearchImage from '@/assets/seo-product-search.webp';
import warehousePlanImage from '@/assets/seo-warehouse-plan.webp';
import './WarehouseSolution.css';
import { solutionDetails } from './warehouseSolutionDetails';
import WarehouseAddressExample from './WarehouseAddressExample';

export const warehouseSolutions = [
  {
    path: '/solutions/addressed-storage', label: 'Адресное хранение', title: 'Адресное хранение на складе',
    intro: 'Свяжите товар с конкретным местом хранения. Помещение, стеллаж, ярус, палета или коробка — в одной системе с наглядной картой склада.',
    eyebrow: 'ПОРЯДОК В ХРАНЕНИИ', heading: 'Не просто остаток — понятное место',
    explanation: 'Адресное хранение — это организация склада, при которой место товара описано понятным адресом. Вместо поиска по памяти сотрудник получает ориентир: в каком помещении, на каком стеллаже и ярусе находится нужная позиция. Open Factory связывает складские объекты и товары с их расположением на карте.',
    steps: [
      ['Опишите структуру склада', 'Создайте помещение, разместите стеллажи и задайте ярусы. Используйте понятные названия, чтобы одинаково ориентироваться в системе и на самом складе.'],
      ['Разместите товары', 'Укажите место хранения товара: стеллаж, палету или коробку. Если объект стоит на полу, его расположение также можно отразить на карте.'],
      ['Находите и поддерживайте порядок', 'Ищите товар в системе и проверяйте его расположение. При перемещении обновляйте данные — иначе даже правильно размеченный склад перестанет соответствовать карте.'],
    ],
    exampleTitle: 'Как может выглядеть адрес товара', example: ['Помещение: Основной склад', 'Стеллаж: А-03', 'Ярус: 2', 'Палета: П-014', 'Товар: Крепёж М8'],
    pilot: 'Начните с одного участка: назовите стеллажи, перенесите их в план и внесите товары. Проверьте, может ли другой сотрудник найти позицию по данным системы без подсказки. Затем расширяйте адресную систему хранения на остальные зоны.',
    faqs: [
      ['С чего начать внедрение адресного хранения?', 'Согласуйте названия помещений и стеллажей, выберите небольшой участок и опишите фактические места хранения. Не нужно сразу переносить весь склад: сначала проверьте понятность адресов и порядок обновления данных.'],
      ['Адресное хранение и ячейки — это одно и то же?', 'Ячейка — один из уровней адреса. Адресная система может включать помещение, стеллаж, ярус и расположенный там объект. Важно, чтобы обозначения были однозначными для команды.'],
      ['Нужна ли автоматическая замена 1С или WMS?', 'Схему хранения можно обсуждать отдельно от замены учётной системы. Совместную работу и обмен данными нужно согласовать под ваши процессы; универсальная готовая интеграция со всеми версиями 1С и WMS не обещается.'],
    ],
  },
  {
    path: '/solutions/warehouse-product-search', label: 'Поиск товара', title: 'Поиск товара на складе',
    intro: 'Найдите нужную позицию по названию, ID или описанию и проверьте её место хранения. Карточка товара и расположение на карте помогают перейти от вопроса «где?» к конкретному объекту.',
    eyebrow: 'ОТ ЗАПРОСА К МЕСТУ', heading: 'Поиск, который связан со складом',
    explanation: 'Один список остатков не объясняет, куда идти за товаром. В Open Factory поиск связан с данными размещения: стеллажом, ярусом, палетой или коробкой. Это полезно при подборе позиции, проверке хранения и передаче работы между сотрудниками.',
    steps: [
      ['Введите название, ID или описание', 'Используйте поисковую строку склада. Понятные названия и описания помогают отличать похожие позиции; поиск не заменяет качество заполнения карточек.'],
      ['Проверьте найденный объект', 'Сопоставьте название и идентификатор, откройте карточку. Проверьте связь товара с палетой, коробкой или стеллажом, если она задана.'],
      ['Посмотрите место хранения', 'Используйте карту для ориентации в помещении. QR-маркировка объектов помогает открыть связанную карточку при работе непосредственно на складе.'],
    ],
    exampleTitle: 'Пример поиска и результата', example: ['Запрос: Крепёж М8', 'Результат: карточка товара', 'Место: стеллаж А-03', 'Размещение: ярус 2, палета П-014'],
    pilot: 'Выберите несколько часто разыскиваемых позиций. Заполните названия и описания, укажите фактическое расположение и попросите сотрудника найти их через систему. Отдельно проверьте, как обновляется карточка после перемещения.',
    faqs: [
      ['По каким данным можно искать товар?', 'В складском поиске используются название, внутренний ID и описание товара. Для коробок и других объектов доступность полей зависит от типа объекта.'],
      ['Можно ли искать товар по QR-коду?', 'QR-код связан с карточкой объекта. Его сканирование помогает открыть данные объекта; заранее нужна соответствующая маркировка и корректная связь с карточкой.'],
      ['Система сама определяет положение любого товара?', 'Нет. Расположение определяется внесёнными данными размещения. Автоматическое отслеживание требует отдельного оборудования и согласованного сценария — обычная карточка не является датчиком.'],
    ],
  },
  {
    path: '/solutions/3d-warehouse-plan', label: 'План склада', title: 'Создайте план склада онлайн в 2D и 3D',
    intro: 'Перенесите помещение, стены и стеллажи в наглядный план. Проверьте размеры и расположение объектов, а затем используйте карту для работы с товарами и местами хранения.',
    eyebrow: 'СКЛАД В МАСШТАБЕ', heading: 'От пустого помещения к рабочей карте',
    explanation: 'План помещения склада помогает обсуждать расстановку стеллажей, места хранения и проходы на одной схеме. В Open Factory можно редактировать объекты и смотреть склад в 2D и 3D. Это рабочая карта для управления, а не строительный чертёж.',
    steps: [
      ['Задайте помещение', 'Начните с фактических размеров пола. Добавьте стены и обозначьте структуру помещения, сверяя план с измерениями на месте.'],
      ['Расставьте стеллажи и объекты', 'Укажите размеры стеллажей, разместите палеты и коробки. При перемещении используйте помощь расстановки и проверяйте расстояния между объектами.'],
      ['Проверьте план в 2D и 3D', 'Посмотрите схему сверху и объёмное представление. Свяжите места хранения с товарами, чтобы план помогал не только обсуждать планировку, но и находить позиции.'],
    ],
    exampleTitle: 'Что переносить на план', example: ['Размеры помещения', 'Стены и границы', 'Стеллажи и ярусы', 'Палеты и коробки', 'Расположение товаров'],
    pilot: 'Перенесите один ряд стеллажей и сравните расстояния на карте с реальными измерениями. Проверьте названия объектов и возможность найти товар. Расширяйте план после проверки этого участка.',
    faqs: [
      ['В какой программе нарисовать план склада?', 'Если нужна схема, связанная с товарами и хранением, можно использовать Open Factory: создать помещение, расставить складские объекты и работать с картой. Для проектной документации понадобится специализированный инструмент и специалист.'],
      ['Можно ли создать план склада онлайн с размерами?', 'Да, в редакторе задаются размеры помещения и складских объектов. Точность исходной схемы зависит от ваших измерений и внесённых параметров.'],
      ['Это готовый план эвакуации или строительный проект?', 'Нет. Рабочая карта не заменяет проектную документацию, проверку пожарных норм, допустимой нагрузки и ширины проходов. Эти требования необходимо проверять отдельно.'],
    ],
  },
];

export default function WarehouseSolution() {
  const { pathname } = useLocation();
  const page = warehouseSolutions.find(value => value.path === pathname.replace(/\/$/, ''));
  if (!page) return <main><h1>Страница не найдена</h1><Link to="/">На главную</Link></main>;
  const details = solutionDetails[page.path as keyof typeof solutionDetails];
  const relatedGuide = page.path === '/solutions/addressed-storage'
    ? { path: '/guides/addressed-storage-start', title: 'Как внедрить адресное хранение', text: 'Выбор первого участка, схема адресов, маркировка и проверка размещения — с примером и чек-листом для команды.' }
    : page.path === '/solutions/warehouse-product-search'
      ? { path: '/guides/find-product-address-qr', title: 'Как находить товар по адресу и QR-коду', text: 'Пошаговый сценарий поиска и проверки товара по актуальным данным размещения.' }
      : { path: '/guides/warehouse-plan', title: 'Как составить план склада и расставить стеллажи', text: 'Что измерить и проверить перед тем, как перенести первый участок в рабочую карту.' };
  const illustration = page.path === '/solutions/addressed-storage'
    ? { src: addressedStorageImage, alt: 'Иллюстрация адресного хранения: стеллажи с коробками и выделенное место хранения' }
    : page.path === '/solutions/warehouse-product-search'
      ? { src: productSearchImage, alt: 'Иллюстрация поиска товара: метка расположения над коробкой на стеллаже' }
      : { src: warehousePlanImage, alt: 'Иллюстрация 3D-плана склада: ряды стеллажей, проходы и размерные линии' };
  return <div className="warehouse-solution">
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify({
      '@context': 'https://schema.org', '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Главная', item: 'https://open-factory.ru/' },
        { '@type': 'ListItem', position: 2, name: page.label, item: `https://open-factory.ru${page.path}` },
      ],
    }).replace(/</g, '\\u003c') }}/>
    <header className="warehouse-solution__header"><Link to="/" className="warehouse-solution__brand"><img src={homeLogo} alt=""/><span>OPEN FACTORY<small>Умный склад</small></span></Link><nav aria-label="Возможности склада">{warehouseSolutions.map(value => <Link key={value.path} to={value.path} aria-current={page.path === value.path ? 'page' : undefined}>{value.label}</Link>)}</nav><Link className="warehouse-solution__button" to="/login">Начать</Link></header>
    <main>
      <nav className="warehouse-solution__explanation" aria-label="Практические материалы"><Link to="/guides/warehouse-plan">План и расстановка стеллажей</Link> · <Link to="/guides/warehouse-labeling">Маркировка мест и объектов</Link> · <Link to="/guides/find-product-address-qr">Поиск по адресу и QR</Link> · <Link to="/guides/warehouse-map-or-wms">Карта или WMS</Link> · <Link to="/guides/pallet-accounting">Учёт палет</Link> · <Link to="/guides/warehouse-movement-log">Перемещение товаров</Link></nav>
<section className="warehouse-solution__hero"><div><nav aria-label="Хлебные крошки" className="warehouse-solution__breadcrumbs"><Link to="/">Главная</Link><span aria-hidden="true"> / </span><span>{page.label}</span></nav><p className="warehouse-solution__eyebrow">{page.eyebrow}</p><h1>{page.title}</h1><p className="warehouse-solution__intro">{page.intro}</p><div className="warehouse-solution__actions"><Link className="warehouse-solution__button" to="/demo">Посмотреть демо ↗</Link><a className="warehouse-solution__secondary" href="/#proposal">Обсудить мой склад</a></div></div><aside className="warehouse-solution__example" aria-label="Иллюстративный пример"><span className="warehouse-solution__eyebrow">ПРИМЕР, НЕ ДАННЫЕ ВАШЕГО СКЛАДА</span><h2>{page.exampleTitle}</h2><ol>{page.example.map((line, index) => <li key={line}><span>{String(index + 1).padStart(2, '0')}</span>{line}</li>)}</ol></aside></section>
      <figure className="warehouse-solution__visual"><img src={illustration.src} alt={illustration.alt} width={1200} height={800} loading="lazy" decoding="async"/><figcaption>Концептуальная иллюстрация · не скриншот интерфейса</figcaption></figure>
      <section className="warehouse-solution__explanation"><p className="warehouse-solution__eyebrow">КАК ЭТО РАБОТАЕТ</p><h2>{page.heading}</h2><p>{page.explanation}</p></section>
      <section className="warehouse-solution__evidence" aria-labelledby="solution-result">
        <div><p className="warehouse-solution__eyebrow">РЕЗУЛЬТАТ РАБОТЫ</p><h2 id="solution-result">Что получает ваша команда</h2><p>{details.outcome}</p></div>
        <figure><a href={`/media/warehouse/${details.media}-screen.webp`} target="_blank" rel="noopener noreferrer" aria-label="Открыть скриншот в полном размере"><img src={`/media/warehouse/${details.media}-screen.webp`} width={1280} height={720} loading="lazy" decoding="async" alt={details.imageAlt}/></a><figcaption>Реальный интерфейс Open Factory · демонстрационные данные · нажмите для увеличения</figcaption></figure>
      </section>
      <section className="warehouse-solution__demo" aria-labelledby="solution-video">
        <div><p className="warehouse-solution__eyebrow">12 СЕКУНД · ТРИ ШАГА</p><h2 id="solution-video">{details.mediaTitle}</h2><p>Пошаговый видеопоказ по кадрам реального демо. Без звука; последовательность действий — рядом и в субтитрах.</p><ol>{details.walkthrough.map(step => <li key={step}>{step}</li>)}</ol><Link className="warehouse-solution__secondary" to="/demo">Повторить в демо ↗</Link></div>
        <video key={details.media} controls playsInline preload="none" poster={`/media/warehouse/${details.media}-screen.webp`} width={1280} height={720} aria-labelledby="solution-video"><source src={`/media/warehouse/${details.media}-demo.mp4`} type="video/mp4"/><track kind="captions" src={`/media/warehouse/${details.media}-demo.vtt`} srcLang="ru" label="Русский" default/>Ваш браузер не поддерживает видео. <a href={`/media/warehouse/${details.media}-demo.mp4`}>Скачать демонстрацию</a></video>
      </section>
      <section className="warehouse-solution__capabilities" aria-label="Функции и ограничения">
        <article><p className="warehouse-solution__eyebrow">ВОЗМОЖНОСТИ</p><h2>Что поддерживается</h2><ul>{details.features.map(text => <li key={text}>{text}</li>)}</ul></article>
        <article><p className="warehouse-solution__eyebrow">ПЕРЕД ЗАПУСКОМ</p><h2>Что важно учесть</h2><ul>{details.limits.map(text => <li key={text}>{text}</li>)}</ul></article>
      </section>
      <section className="warehouse-solution__steps" aria-label="Порядок работы">{page.steps.map(([title, text], index) => <article key={title}><span className="warehouse-solution__step-number">0{index + 1}</span><h2>{title}</h2><p>{text}</p></article>)}</section>
      {page.path === '/solutions/addressed-storage' && <>
        <WarehouseAddressExample />
        <section className="warehouse-solution__buyer" aria-labelledby="addressed-program-choice"><p className="warehouse-solution__eyebrow">ПРОВЕРКА ПЕРЕД ПОКУПКОЙ</p><h2 id="addressed-program-choice">Как выбрать программу для адресного хранения</h2><p>Проверяйте не список обещаний, а работу на вашем небольшом участке. Эти вопросы можно пройти в демо вместе с сотрудником склада.</p><ol><li><strong>Адреса.</strong> Можно ли однозначно назвать помещение, стеллаж и ярус, чтобы два сотрудника понимали один адрес одинаково?</li><li><strong>Поиск.</strong> Найдите несколько похожих товаров и проверьте, видны ли их фактические места на карте.</li><li><strong>Перемещение.</strong> Перенесите тестовую палету и убедитесь, что её новое место отражается в данных после обновления.</li><li><strong>Маркировка.</strong> Проверьте QR-код вашим телефоном и уточните, какие этикетки и принтеры нужны для вашего сценария.</li><li><strong>Учётная система.</strong> Если нужен обмен с 1С или WMS, согласуйте состав данных и способ интеграции отдельно — не считайте его включённым по умолчанию.</li></ol><Link className="warehouse-solution__secondary" to="/demo">Проверить сценарий в демо ↗</Link></section>
      </>}
      <section className="warehouse-solution__choice" aria-labelledby="warehouse-choice"><p className="warehouse-solution__eyebrow">ВЫБЕРИТЕ ОТПРАВНУЮ ТОЧКУ</p><h2 id="warehouse-choice">Какая задача сейчас важнее?</h2><div><Link to="/solutions/3d-warehouse-plan"><strong>Нужна схема помещения</strong><span>Разметить помещение и расставить стеллажи →</span></Link><Link to="/solutions/addressed-storage"><strong>Нужны понятные адреса</strong><span>Связать места и товары →</span></Link><Link to="/solutions/warehouse-product-search"><strong>Нужно быстрее находить товар</strong><span>Проверить поиск и размещение →</span></Link></div><p>Если сравниваете карту с полноценной системой складского учёта, начните с <Link to="/guides/warehouse-map-or-wms">разбора различий между картой и WMS</Link>.</p></section>
      <section className="warehouse-solution__pilot"><div><p className="warehouse-solution__eyebrow">ПЕРВЫЙ УЧАСТОК</p><h2>Начните с понятного сценария</h2></div><p>{page.pilot}</p></section>
      <section className="warehouse-solution__launch"><p className="warehouse-solution__eyebrow">ПОДГОТОВКА ПИЛОТА</p><h2>От демо к вашему участку</h2><div className="warehouse-solution__launch-grid"><article><span>01</span><h3>Согласовать задачу</h3><p>Выберите участок, ответственного сотрудника и операцию для проверки. Зафиксируйте объём работ и критерий результата.</p></article><article><span>02</span><h3>Подготовить данные</h3><p>{details.data}</p></article><article><span>03</span><h3>Проверить оборудование</h3><p>{details.equipment}</p></article><article><span>04</span><h3>Принять результат</h3><p>{details.acceptance}</p></article></div></section>
      <section className="warehouse-solution__commercial"><div><p className="warehouse-solution__eyebrow">УСЛОВИЯ И СТОИМОСТЬ</p><h2>Предложение под согласованный объём</h2><p>Для обсуждения пилота оставьте заявку: укажите участок, количество объектов, команду и нужные операции. Срок, состав работ и стоимость подтверждаются в персональном предложении до начала.</p><a className="warehouse-solution__button" href="/#proposal">Получить условия пилота ↗</a></div><div><h3>Что уточняем для расчёта</h3><ul><li>Масштаб первого участка и объём начальных данных.</li><li>Нужные функции и количество сотрудников.</li><li>Помощь с настройкой, маркировкой и обучением.</li><li>Оборудование и интеграции, если они требуются.</li></ul><p>Фиксированная цена и бесплатный пилот здесь не заявлены. Работы, оборудование и обмен данными согласуются отдельно; сроки и измеримые результаты нельзя обещать до проверки вашего сценария.</p></div></section>
      <section className="warehouse-solution__explanation"><p className="warehouse-solution__eyebrow">ПРАКТИЧЕСКОЕ РУКОВОДСТВО</p><h2>{relatedGuide.title}</h2><p>{relatedGuide.text}</p><Link className="warehouse-solution__secondary" to={relatedGuide.path}>Прочитать пошаговую инструкцию ↗</Link></section>
      <section className="warehouse-solution__faq"><h2>Вопросы перед запуском</h2>{[...page.faqs, ...details.questions, ['Сколько стоит пилот?', 'Стоимость зависит от согласованного объёма работ. Отправьте заявку с описанием участка и задач: предложение должно содержать состав работ, сроки и цену до начала пилота.'], ['Можно ли сохранить текущую 1С или WMS?', 'На пилоте сначала проверяем ваш сценарий и нужные данные. Автоматический обмен с конкретной версией 1С или WMS не включается в обещания без отдельного согласования.']].map(([question, answer]) => <details key={question}><summary>{question}</summary><p>{answer}</p></details>)}</section>
      <section className="warehouse-solution__related"><h2>Другие задачи склада</h2><div>{warehouseSolutions.filter(value => value.path !== page.path).map(value => <Link key={value.path} to={value.path}><h3>{value.label} ↗</h3><p>{value.intro}</p></Link>)}</div></section>
      <section className="warehouse-solution__cta"><h2>Проверьте на своём сценарии</h2><p>Посмотрите демо или расскажите о вашем участке склада — обсудим, какие данные и настройки потребуются.</p><div className="warehouse-solution__actions"><Link className="warehouse-solution__button" to="/demo">Открыть демо</Link><a className="warehouse-solution__secondary" href="/#proposal">Оставить заявку</a></div></section>
    </main><footer className="warehouse-solution__footer"><Link to="/">OPEN FACTORY</Link><a href="https://t.me/openfactory" target="_blank" rel="noopener noreferrer">Telegram ↗</a><Link to="/solutions/employee-tracking">Трекеры сотрудников</Link><Link to="/legal/privacy">Конфиденциальность</Link><Link to="/legal/terms">Условия использования</Link></footer>
  </div>;
}
