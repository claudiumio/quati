#!/usr/bin/env bash
# Monta o .deb, o .tar.gz e, em x64, o .AppImage do Quati Code para Linux.
#   empacotar-linux.sh APP SERVIDOR SAIDA VERSAO
# APP é o target/<perfil>/quati-desktop, compilado com QUATI_RUNE_EMBED_I18N=1. SERVIDOR é o binário `quati`.
set -euo pipefail
app=$(realpath "$1") servidor=$(realpath "$2") versao=$4
mkdir -p "$3" && saida=$(realpath "$3")
aqui=$(cd "$(dirname "$0")" && pwd) raiz=$(cd "$(dirname "$0")/../../.." && pwd)
canal=${QUATI_RUNE_BUILD_CHANNEL:-stable}
case "$canal" in
  stable)
    id=io.github.claudiumio.quati pacote=quati-code aba=quati nome_app="Quati Code" icone=quati ligacao=quati executavel=quati-desktop
    ;;
  dev)
    # Nome próprio para o binário gráfico: o .deb dev não pode disputar /usr/bin/quati-desktop com o stable.
    id=io.github.claudiumio.quati.dev pacote=quati-dev aba=quati-dev nome_app="Quati Dev" icone=quati-dev ligacao=quati-dev-cli executavel=quati-dev
    ;;
  *)
    echo "canal sem pacote Linux: $canal" >&2; exit 1
    ;;
esac
case $(uname -m) in x86_64) arq=amd64 nome=x64 ;; aarch64) arq=arm64 nome=arm64 ;; *) echo "sem suporte: $(uname -m)" >&2; exit 1 ;; esac
obra=$(mktemp -d) && trap 'rm -rf "$obra"' EXIT
usr=$obra/usr
install -Dm755 "$app" "$usr/bin/$executavel"
strip --strip-unneeded "$usr/bin/$executavel"
"$usr/bin/$executavel" --version
# O servidor fica sem strip: o Bun guarda o programa no fim do arquivo.
install -Dm755 "$servidor" "$usr/share/$aba/quati-cli"
echo "$versao" > "$usr/share/$aba/quati-cli.version"
ln -s "../share/$aba/quati-cli" "$usr/bin/$ligacao"
icones=$aqui/../assets/icon-prod
[ "$canal" = stable ] || icones=$aqui/../assets/icon-dev
for t in 16 22 24 32 48 64 128 256; do
  install -Dm644 "$icones/linux/$t.png" "$usr/share/icons/hicolor/${t}x$t/apps/$icone.png"
done
install -Dm644 "$icones/art-512.png" "$usr/share/icons/hicolor/512x512/apps/$icone.png"
install -Dm644 "$raiz/LICENSE" "$usr/share/doc/$aba/LICENSE"
install -Dm644 "$raiz/THIRD_PARTY_NOTICES.md" "$usr/share/doc/$aba/THIRD_PARTY_NOTICES.md"
[ -f "$raiz/AVISOS-SERVIDOR.txt" ] && install -Dm644 "$raiz/AVISOS-SERVIDOR.txt" "$usr/share/doc/$aba/AVISOS-SERVIDOR.txt"
mkdir -p "$usr/share/applications"
cat > "$usr/share/applications/$id.desktop" <<FIM
[Desktop Entry]
Type=Application
Name=$nome_app
Comment=Agente de código brasileiro e de código aberto
Exec=$executavel %u
Icon=$icone
StartupWMClass=$id
Categories=Development;
Terminal=false
MimeType=x-scheme-handler/quati;
FIM
tar -C "$obra" --owner=0 --group=0 --transform "s,^usr,$pacote-$versao," -czf "$saida/$pacote-$versao-linux-$nome.tar.gz" usr
if [ "$nome" = x64 ]; then
  # Fora de "$obra", que vira o .deb inteiro.
  extra=$(mktemp -d) && trap 'rm -rf "$obra" "$extra"' EXIT
  # Um arquivo só, que abre em qualquer distribuição. As duas ferramentas vêm presas a uma versão e conferidas.
  baixar() { curl -fsSL --retry 3 -o "$extra/$1" "$2" && echo "$3  $extra/$1" | sha256sum -c --quiet; }
  baixar appimagetool https://github.com/AppImage/appimagetool/releases/download/1.9.0/appimagetool-x86_64.AppImage \
    46fdd785094c7f6e545b61afcfb0f3d98d8eab243f644b4b17698c01d06083d1
  baixar runtime https://github.com/AppImage/type2-runtime/releases/download/20251108/runtime-x86_64 \
    2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d
  chmod +x "$extra/appimagetool"
  mkdir "$extra/AppDir" && cp -a "$usr" "$extra/AppDir/usr"
  ln -s "usr/bin/$executavel" "$extra/AppDir/AppRun"
  cp "$usr/share/applications/$id.desktop" "$usr/share/icons/hicolor/256x256/apps/$icone.png" "$extra/AppDir/"
  ARCH=x86_64 "$extra/appimagetool" --appimage-extract-and-run --no-appstream --runtime-file "$extra/runtime" \
    "$extra/AppDir" "$saida/$pacote-$versao-linux-$nome.AppImage"
fi
mkdir "$obra/DEBIAN"
cat > "$obra/DEBIAN/control" <<FIM
Package: $pacote
Version: ${versao//-/\~}
Architecture: $arq
Maintainer: Claudio <275856367+claudiumio@users.noreply.github.com>
Depends: libc6, libgcc-s1, libasound2t64 | libasound2, libfontconfig1, libxkbcommon0, libwayland-client0, libx11-6, libdbus-1-3
Recommends: git
Section: devel
Homepage: https://github.com/claudiumio/quati
Description: $nome_app, agente de código brasileiro e de código aberto
 Lê o seu projeto, faz as mudanças, roda os comandos que você permitir e
 mostra tudo o que fez.
FIM
dpkg-deb -Zxz -z6 --root-owner-group --build "$obra" "$saida/$pacote-$versao-linux-$nome.deb"
fora=$(dpkg-deb --fsys-tarfile "$saida/$pacote-$versao-linux-$nome.deb" | tar -t | grep -vE '^\./(usr/.*)?$' || true)
[ -z "$fora" ] || { echo "o .deb instalaria fora de /usr: $fora" >&2; exit 1; }
ls -la "$saida"
