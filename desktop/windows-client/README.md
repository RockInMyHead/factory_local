# Умный склад для Windows x64

Клиент открывает интерфейс действующего сервера в отдельном окне WinForms с WebView2.
Приложение, PostgreSQL, учётные записи и складские данные обслуживает Linux.
На рабочем месте нужен доступ по сети только к адресу склада.

## Установка на рабочем месте

1. Запустите `OpenFactory-Client-Setup-1.0.1-x64.exe` под учётной записью сотрудника.
   Потребуются .NET Framework 4.6.2 или новее и WebView2 Runtime x64.
   Если WebView2 отсутствует, установщик предложит загрузить его. Для закрытой сети заранее
   установите [Evergreen Standalone Installer x64](https://developer.microsoft.com/en-us/microsoft-edge/webview2/#download-section).
2. Откройте «Умный склад — клиент» на рабочем столе и нажмите «Подключиться».
   Введите адрес вашего Linux-сервера, например `sklad.local:3417`. При первом запуске можно заранее задать адрес через переменную Windows `SCLAD_SERVER_URL`.
3. Войдите под своей учётной записью склада. При смене IP нажмите «Сменить сервер» внизу окна.

Клиент проверяет `GET /api/health` с таймаутом 6 секунд. Ответ должен содержать
`{"ok":true,"service":"smartspace-api","localWarehouse":true}`. Для старых локальных серверов без признака `localWarehouse` поддерживается `terminalApi: 2`. Затем клиент открывает `/app`.
После загрузки адрес сохраняется в `%LOCALAPPDATA%\OpenFactory\WarehouseClient\server.txt`.
При следующем запуске клиент подключается автоматически. Без связи с сервером работа недоступна.

Для обновления интерфейса перезапустите клиент после обновления сервера.
Выход из учётной записи выполняется в меню склада. Удаление программы сохраняет профиль
WebView2 и адрес в папке клиента. Перед передачей компьютера другому сотруднику выйдите из склада.

## Сборка в Debian 12

Используйте пакеты `mono-mcs libmono-system-windows-forms4.0-cil libmono-system-net-http4.0-cil
libmono-system-web-extensions4.0-cil libmono-system-runtime-serialization4.0-cil
libmono-system-configuration4.0-cil libmono-system-xml-linq4.0-cil binutils-mingw-w64-x86-64
nsis unzip p7zip-full diffutils`.

Поместите в отдельный каталог два файла.

- [WebView2.nupkg](https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.4402.50/microsoft.web.webview2.1.0.4402.50.nupkg) версии 1.0.4402.50.
- [MicrosoftEdgeWebview2Setup.exe](https://go.microsoft.com/fwlink/p/?LinkId=2124703) для установки среды при её отсутствии.

Из корня проекта выполните `bash desktop/windows-client/build.sh /path/to/work`, указав этот каталог.
Скрипт проверит SHA-256 обоих файлов, выполнит тесты подключения, соберёт приложение, распакует
установщик для побайтовой проверки содержимого и запишет файлы `.exe` и `.sha256` в каталог сборки.
Microsoft периодически обновляет загрузчик. Перед изменением его SHA-256 в `build.sh` проверьте
подпись Microsoft на новом файле.
