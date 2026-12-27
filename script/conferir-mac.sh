#!/usr/bin/env bash
# Instala o app de Mac pelo .dmg, abre numa conta sem configuração, mede a memória, tira telas e desinstala.
#   conferir-mac.sh QUATI.dmg PASTA_DAS_TELAS
set -euo pipefail
dmg=$1 telas=$2 app="/Applications/Quati Code.app"
mkdir -p "$telas"
[ ! -e "$app" ] || { echo "já existe um $app" >&2; exit 1; }
tela() { screencapture -x "$telas/$1.png" || echo "sem tela: o runner não deixou capturar"; }

volume=$(hdiutil attach -nobrowse "$dmg" | sed -n 's,.*\(/Volumes/.*\),\1,p')
ls -la "$volume"
[ "$(readlink "$volume/Applications")" = /Applications ] || { echo "falta o atalho para Aplicativos" >&2; exit 1; }
open "$volume" && sleep 8 && tela mac-dmg
cp -R "$volume/Quati Code.app" /Applications/
hdiutil detach -quiet "$volume" || hdiutil detach -force "$volume"

codesign --verify --deep --strict --verbose=2 "$app"
spctl --assess --verbose=2 "$app" || echo "o macOS avisa na primeira abertura: o app não tem a assinatura da Apple"
exe="$app/Contents/MacOS/$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$app/Contents/Info.plist")"
"$exe" --version
"$app/Contents/Resources/quati-cli" --version
casa=$(mktemp -d)
env -i HOME="$casa" USER="$USER" PATH=/usr/bin:/bin:/usr/sbin:/sbin TMPDIR="$TMPDIR" LANG=pt_BR.UTF-8 "$exe" --language br > "$telas/app.log" 2>&1 &
pid=$!
sleep 25
kill -0 "$pid" || { echo "o app fechou sozinho" >&2; tail -50 "$telas/app.log" >&2; exit 1; }
tela mac
{
  echo "sistema: $(sw_vers -productVersion) $(uname -m), $(sysctl -n hw.memsize | awk '{print $1/1073741824 " GB"}')"
  ps -axo pid,rss,command | awk '/Quati Code.app|quati-cli|quati serve|\/cli\//&&!/awk/{printf "%d MB  %s\n",$2/1024,substr($0,index($0,$3),110)}'
  footprint "$pid" 2>/dev/null | grep -m1 -i footprint || true
} | tee "$telas/memoria.txt"
pgrep -fl 'quati[^ /]* serve --service' || { echo "o servidor não subiu" >&2; tail -50 "$telas/app.log" >&2; exit 1; }
kill "$pid"; sleep 5
echo "depois de fechar:"; pgrep -fl 'quati[^ /]* serve --service' || echo "nenhum servidor"
rm -rf "$app"
pkill -f 'quati[^ /]* serve --service' || true
