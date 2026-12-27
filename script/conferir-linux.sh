#!/usr/bin/env bash
# Instala o .deb, abre o app numa conta sem configuração, mede a memória, tira uma tela e desinstala. Depois abre o
# .AppImage e o .tar.gz, que não se instalam.
#   conferir-linux.sh PASTA_DOS_PACOTES PASTA_DAS_TELAS
set -euo pipefail
pacotes=$(realpath "$1")
mkdir -p "$2" && telas=$(realpath "$2")
sudo apt-get install -y -q "$(ls "$pacotes"/*.deb)" xvfb xdotool imagemagick mesa-vulkan-drivers libxkbcommon-x11-0 > /dev/null
Xvfb :77 -screen 0 1280x800x24 > /dev/null 2>&1 & x=$!
trap 'kill $x; pkill -f "quati[^ /]* serve --service" || true' EXIT
sleep 1

abrir() { # NOME COMANDO...
  local nome=$1 casa pid; shift
  echo "== $nome"
  casa=$(mktemp -d) && mkdir -m 700 "$casa/rt"
  env -i HOME="$casa" USER="$USER" XDG_RUNTIME_DIR="$casa/rt" PATH=/usr/bin:/bin DISPLAY=:77 LANG=pt_BR.UTF-8 "$@" --size 1280x800 --language br > "$telas/$nome.log" 2>&1 & pid=$!
  sleep 20
  kill -0 "$pid" || { echo "o app fechou sozinho" >&2; tail -50 "$telas/$nome.log" >&2; exit 1; }
  DISPLAY=:77 import -window root "$telas/$nome.png"
  ps -eo pid,rss,args | awk '/quati/&&!/awk|conferir/{printf "%d MB  %s\n",$2/1024,substr($0,index($0,$3),110)}' | tee "$telas/$nome-memoria.txt"
  pgrep -f 'quati[^ /]* serve --service' > /dev/null || { echo "o servidor não subiu" >&2; tail -50 "$telas/$nome.log" >&2; exit 1; }
  kill "$pid"; sleep 2; pkill -f 'quati[^ /]* serve --service' || true
}

quati --version && quati-desktop --version
desktop-file-validate /usr/share/applications/io.github.claudiumio.quati.desktop
abrir linux quati-desktop
arquivos=$(dpkg -L quati-code | grep -i quati)
sudo apt-get purge -y -q quati-code > /dev/null
for a in $arquivos; do [ ! -e "$a" ] || { echo "sobrou depois de desinstalar: $a" >&2; exit 1; }; done
echo "o .deb saiu sem deixar arquivos"

imagem=$(ls "$pacotes"/*.AppImage)
chmod +x "$imagem"
abrir linux-appimage "$imagem"
solto=$(mktemp -d)
tar -C "$solto" --strip-components=1 -xzf "$(ls "$pacotes"/*.tar.gz)"
abrir linux-tar "$solto/bin/quati-desktop"
