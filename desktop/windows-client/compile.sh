#!/bin/bash
set -eu
cd "$(dirname "$0")"
sdk="$1"
out="$2"
mkdir -p "$out"
cp "$sdk"/lib/net462/Microsoft.Web.WebView2.{Core,WinForms}.dll "$out"/
cp "$sdk"/runtimes/win-x64/native/WebView2Loader.dll "$out"/
cp "$sdk"/LICENSE.txt "$sdk"/NOTICE.txt "$out"/
x86_64-w64-mingw32-windres --preprocessor=cat -i Warehouse.rc -O res -o "$out/../Warehouse.res"
mono --interp /usr/lib/mono/4.5/mcs.exe -codepage:utf8 -optimize+ -platform:x64 -target:winexe \
  -out:"$out/WarehouseClient.exe" -win32res:"$out/../Warehouse.res" -resource:../../src/assets/home-logo.jpg,logo.jpg \
  -r:System.Drawing -r:System.Windows.Forms -r:System.Net.Http -r:System.Web.Extensions \
  -r:"$out/Microsoft.Web.WebView2.Core.dll" -r:"$out/Microsoft.Web.WebView2.WinForms.dll" Client.cs Server.cs
