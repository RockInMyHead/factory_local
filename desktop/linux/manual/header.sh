#!/bin/sh
set -eu
umask 077
: "${SCLAD_UPDATE_USER:?Укажите владельца процесса склада}" "${SCLAD_UPDATE_DB:?Укажите имя действующей базы склада}"
[ "$(id -u)" != 0 ] && [ "$(id -un)" = "$SCLAD_UPDATE_USER" ] || { echo 'Запустите от владельца процесса без sudo.'; exit 1; }
for cmd in pg_dump pg_restore dpkg-deb nohup openssl sha256sum flock; do
  command -v "$cmd" >/dev/null || { echo "Не найдена программа $cmd"; exit 1; }
done
base="$HOME/OpenFactory-updates"
mkdir -p "$base"
exec 9>"$base/update.lock"
flock -n 9 || { echo 'Уже выполняется обновление'; exit 1; }
dir=$(mktemp -d "$base/1.0.14-$(date +%Y%m%d-%H%M%S)-XXXXXX")
echo "Распаковка в $dir"
tail -n +__START__ "$0" > "$dir/warehouse.deb"
cd "$dir"
echo '__HASH__  warehouse.deb' | sha256sum -c -
dpkg-deb -x warehouse.deb .
cat > update.cjs <<'END_NODE'
__NODE__
END_NODE
exec ./opt/openfactory/resources/node update.cjs
