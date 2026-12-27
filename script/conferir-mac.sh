#!/usr/bin/env bash
# Abre o app de Mac numa conta sem configuração, espera, mede a memória e tira uma tela.
#   conferir-mac.sh "Quati Code.app" PASTA_DAS_TELAS
set -euo pipefail
app=$1 telas=$2
mkdir -p "$telas"
exe="$app/Contents/MacOS/$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$app/Contents/Info.plist")"
"$exe" --version
casa=$(mktemp -d)
env -i HOME="$casa" USER="$USER" PATH=/usr/bin:/bin:/usr/sbin:/sbin TMPDIR="$TMPDIR" LANG=pt_BR.UTF-8 "$exe" --language br > "$telas/app.log" 2>&1 &
pid=$!
sleep 25
kill -0 "$pid" || { echo "o app fechou sozinho" >&2; tail -50 "$telas/app.log" >&2; exit 1; }
screencapture -x "$telas/mac.png" || echo "sem tela: o runner não deixou capturar"
{
  echo "sistema: $(sw_vers -productVersion), $(sysctl -n hw.memsize | awk '{print $1/1073741824 " GB"}')"
  ps -axo pid,rss,command | awk '/Quati Code.app|quati-cli|quati serve|\/cli\//&&!/awk/{printf "%d MB  %s\n",$2/1024,substr($0,index($0,$3),110)}'
  footprint "$pid" 2>/dev/null | grep -m1 -i footprint || true
} | tee "$telas/memoria.txt"
kill "$pid"; sleep 2; pkill -f 'serve --service' || true
