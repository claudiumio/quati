#!/usr/bin/env bash
# Instala o .deb, abre o app numa conta sem configuração, mede a memória e tira uma tela.
#   conferir-linux.sh PASTA_DOS_PACOTES PASTA_DAS_TELAS
set -euo pipefail
pacotes=$1 telas=$2
mkdir -p "$telas"
sudo apt-get install -y -q "$PWD/$(ls "$pacotes"/*.deb)" xvfb xdotool imagemagick mesa-vulkan-drivers libxkbcommon-x11-0 > /dev/null
quati --version && quati-desktop --version
casa=$(mktemp -d) && mkdir -m 700 "$casa/rt"
Xvfb :77 -screen 0 1280x800x24 > /dev/null 2>&1 & x=$!
sleep 1
env -i HOME="$casa" USER="$USER" XDG_RUNTIME_DIR="$casa/rt" PATH=/usr/bin:/bin DISPLAY=:77 LANG=pt_BR.UTF-8 quati-desktop --size 1280x800 --language br > "$telas/app.log" 2>&1 & pid=$!
sleep 20
kill -0 "$pid" || { echo "o app fechou sozinho" >&2; tail -50 "$telas/app.log" >&2; exit 1; }
DISPLAY=:77 import -window root "$telas/linux.png"
ps -eo pid,rss,args | awk '/quati/&&!/awk|conferir/{printf "%d MB  %s\n",$2/1024,substr($0,index($0,$3),110)}' | tee "$telas/memoria.txt"
kill "$pid" "$x"; pkill -f 'serve --service' || true
