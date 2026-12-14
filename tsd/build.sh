#!/bin/sh
set -eu
cd "$(dirname "$0")"
tools="$ANDROID_HOME/build-tools/35.0.0"
platform="$ANDROID_HOME/platforms/android-35/android.jar"
out=${1:-../outputs/OpenFactory-TSD.apk}
mkdir -p "$(dirname "$out")" build/res/raw build/res/drawable build/res/values
cp .local/server.pem build/res/raw/
cp ../src/assets/home-logo.jpg build/res/drawable/logo.jpg
printf '<resources><string name="api">https://%s:3443/</string></resources>' "$(cat .local/ip)" >build/res/values/server.xml
"$tools/aapt2" compile --dir build/res -o build/generated.zip
"$tools/aapt2" compile --dir res -o build/static.zip
"$tools/aapt2" link -I "$platform" --manifest AndroidManifest.xml --java build -o build/app.apk build/generated.zip build/static.zip
classes=$(mktemp -d build/classes.XXXXXX)
javac -encoding UTF-8 --release 8 -classpath "$platform" -d "$classes" build/ru/openfactory/terminal/R.java Terminal.java Journal.java
"$tools/d8" --min-api 24 --lib "$platform" --output build "$classes"/ru/openfactory/terminal/*.class
(cd build && zip -q app.apk classes.dex)
"$tools/zipalign" -f 4 build/app.apk build/aligned.apk
umask 077
if [ ! -f .local/release.jks ]; then
  openssl rand -hex 32 >.local/pass
  keytool -genkeypair -alias sklad -keyalg RSA -keysize 3072 -validity 10000 -keystore .local/release.jks -storepass:file .local/pass -dname "CN=Open Factory Local"
fi
"$tools/apksigner" sign --ks .local/release.jks --ks-pass file:.local/pass --out "$out" build/aligned.apk
"$tools/apksigner" verify --verbose "$out"
