#!/bin/sh
set -eu
cd "$(dirname "$0")"
umask 077
mkdir -p .local
ip=127.0.0.1
if [ ! -f .local/server.pem ] || [ "$(cat .local/ip)" != "$ip" ]; then
  openssl req -x509 -nodes -newkey rsa:2048 -days 825 -keyout .local/server.key -out .local/server.pem \
    -subj "/CN=Open Factory TSD" -addext "subjectAltName=IP:$ip" -addext "basicConstraints=critical,CA:TRUE"
  echo "$ip" > .local/ip
fi
