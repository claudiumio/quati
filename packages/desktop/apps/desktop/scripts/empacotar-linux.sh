#!/usr/bin/env bash
# Monta o .deb e o .tar.gz do Quati Code para Linux.
#   empacotar-linux.sh APP SERVIDOR SAIDA VERSAO
# APP é o target/<perfil>/quati-desktop, compilado com QUATI_RUNE_EMBED_I18N=1. SERVIDOR é o binário `quati`.
set -euo pipefail
app=$(realpath "$1") servidor=$(realpath "$2") versao=$4
mkdir -p "$3" && saida=$(realpath "$3")
aqui=$(cd "$(dirname "$0")" && pwd) raiz=$(cd "$(dirname "$0")/../../.." && pwd)
id=io.github.claudiumio.quati
case $(uname -m) in x86_64) arq=amd64 nome=x64 ;; aarch64) arq=arm64 nome=arm64 ;; *) echo "sem suporte: $(uname -m)" >&2; exit 1 ;; esac
obra=$(mktemp -d) && trap 'rm -rf "$obra"' EXIT
usr=$obra/usr
install -Dm755 "$app" "$usr/bin/quati-desktop"
strip --strip-unneeded "$usr/bin/quati-desktop"
"$usr/bin/quati-desktop" --version
# O servidor fica sem strip: o Bun guarda o programa no fim do arquivo.
install -Dm755 "$servidor" "$usr/share/quati/quati-cli"
echo "$versao" > "$usr/share/quati/quati-cli.version"
ln -s ../share/quati/quati-cli "$usr/bin/quati"
for t in 16 22 24 32 48 64 128 256; do
  install -Dm644 "$aqui/../assets/icon-prod/linux/$t.png" "$usr/share/icons/hicolor/${t}x$t/apps/quati.png"
done
install -Dm644 "$aqui/../assets/icon-prod/art-512.png" "$usr/share/icons/hicolor/512x512/apps/quati.png"
install -Dm644 "$raiz/LICENSE" "$usr/share/doc/quati/LICENSE"
install -Dm644 "$raiz/THIRD_PARTY_NOTICES.md" "$usr/share/doc/quati/THIRD_PARTY_NOTICES.md"
[ -f "$raiz/AVISOS-SERVIDOR.txt" ] && install -Dm644 "$raiz/AVISOS-SERVIDOR.txt" "$usr/share/doc/quati/AVISOS-SERVIDOR.txt"
mkdir -p "$usr/share/applications"
cat > "$usr/share/applications/$id.desktop" <<FIM
[Desktop Entry]
Type=Application
Name=Quati Code
Comment=Agente de código brasileiro e de código aberto
Exec=quati-desktop %u
Icon=quati
StartupWMClass=$id
Categories=Development;
Terminal=false
MimeType=x-scheme-handler/quati;
FIM
tar -C "$obra" --owner=0 --group=0 --transform "s,^usr,quati-code-$versao," -czf "$saida/quati-code-$versao-linux-$nome.tar.gz" usr
mkdir "$obra/DEBIAN"
cat > "$obra/DEBIAN/control" <<FIM
Package: quati-code
Version: ${versao//-/\~}
Architecture: $arq
Maintainer: Claudio <275856367+claudiumio@users.noreply.github.com>
Depends: libc6, libgcc-s1, libasound2t64 | libasound2, libfontconfig1, libxkbcommon0, libwayland-client0, libx11-6, libdbus-1-3
Recommends: git
Section: devel
Homepage: https://github.com/claudiumio/quati
Description: Quati Code, agente de código brasileiro e de código aberto
 Lê o seu projeto, faz as mudanças, roda os comandos que você permitir e
 mostra tudo o que fez.
FIM
dpkg-deb -Zxz -z6 --root-owner-group --build "$obra" "$saida/quati-code-$versao-linux-$nome.deb"
ls -la "$saida"
