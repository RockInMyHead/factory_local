#!/bin/bash
set -euo pipefail
work=$(cd "${1:?Specify directory with WebView2.nupkg and MicrosoftEdgeWebview2Setup.exe}" && pwd)
cd "$(dirname "$0")"
(
  cd "$work"
  sha256sum --check <<'SHA256'
ce932a5fc2e49a050839434eec3d31f8ff0b7cb8e2ffcc79cb541b256f4b1f2b  WebView2.nupkg
aa0d34bc63ae42c4f6164c2ee6ecfdf573004a2d073234ef23394a8d8ada2577  MicrosoftEdgeWebview2Setup.exe
SHA256
  unzip -qo WebView2.nupkg 'lib/net462/*' 'runtimes/win-x64/native/*' LICENSE.txt NOTICE.txt -d sdk
)
bash test.sh
bash compile.sh "$work/sdk" "$work/out"
makensis -V2 "-DWORK=$work" Setup.nsi
cd "$work"
installer="OpenFactory-Client-Setup-1.0.1-x64.exe"
verify=$(mktemp -d)
trap 'rm -rf -- "$verify"' EXIT
7z x -y "-o$verify" "$installer" >/dev/null
for file in out/*; do cmp "$file" "$verify/$(basename "$file")"; done
cmp MicrosoftEdgeWebview2Setup.exe "$verify/\$PLUGINSDIR/MicrosoftEdgeWebview2Setup.exe"
sha256sum "$installer" | tee "${installer%.exe}.sha256"
