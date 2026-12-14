# Open Factory · Локальный склад

Локальный сервер, интерфейс склада с 2D- и 3D-планами, оболочка Electron, мониторинг UWB и Android-клиент для ТСД.

Для стенда ESP32-C3 доступны [мониторинг четырёх якорей на плане склада](tools/uwb-bench/README.md) и [отдельное приложение «Контур» для Windows](tools/uwb-room/README.md). Оба клиента показывают окружности дальностей и положение метки. Конфигурация оборудования хранится локально.

## Первый запуск на macOS или Linux

Понадобятся Node.js с npm, Docker Compose v2 и OpenSSL. Из корня проекта установите зависимости и соберите интерфейс.

```sh
npm ci
npm ci --prefix server
npm ci --prefix desktop
VITE_SCLAD_TSD=true VITE_SCLAD_LIVE_RANGES=true npm run build
```

Для новой установки один раз создайте файл с локальными секретами. Если база уже существует, используйте её исходные параметры подключения.

```sh
(
  set -euC
  umask 077
  for key in SCLAD_POSTGRES_PASSWORD JWT_SECRET SCLAD_LOCAL_ADMIN_PASSWORD
  do
    printf '%s=%s\n' "$key" "$(openssl rand -hex 32)"
  done > .env.local
)
```

## Запуск

```sh
sh scripts/start-local.sh
```

Скрипт поднимает PostgreSQL 17 на 127.0.0.1 порту 5433 и запускает сервер. Схема создаётся автоматически. Откройте [склад](http://127.0.0.1:3101) или выполните в другом терминале `npm --prefix desktop run start:web`. Логин администратора — `admin`, начальный пароль хранится в `SCLAD_LOCAL_ADMIN_PASSWORD` в файле `.env.local`. Данные склада остаются в томе Docker. Храните файл настроек и резервные копии отдельно от Git.

## Дополнительные настройки

Добавьте нужные переменные в `.env.local` и перезапустите сервер.

- Для UWB задайте `SCLAD_UWB_TAG_URL` с полным адресом API метки, включая путь `/api/ranges`.
- Для [ТСД](tsd/README.md) выполните `sh tsd/setup.sh` с OpenSSL 3 и укажите `TSD_INTERFACE` с именем сетевого интерфейса склада. При необходимости задайте путь `TSD_OPENSSL`.
- Для внешнего поиска задайте `SEARCH_API_URL` и `SEARCH_API_KEY`. Для уведомлений укажите `ALERT_EMAIL`.
