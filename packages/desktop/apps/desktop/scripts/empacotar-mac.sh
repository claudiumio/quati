#!/usr/bin/env bash
# Assina o app de Mac e monta o .dmg.
#   empacotar-mac.sh "Quati Code.app" SAIDA NOME
#
# Sem os segredos abaixo, a assinatura é local (ad hoc) e o macOS avisa na primeira abertura. Com eles, o app sai com a
# assinatura Developer ID, e o .dmg, reconhecido pela Apple:
#   MAC_CERTIFICADO        o .p12 do certificado "Developer ID Application", em base64
#   MAC_CERTIFICADO_SENHA  a senha do .p12
#   APPLE_ID, APPLE_TIME, APPLE_SENHA  a conta, o Team ID e uma senha de app dela, para o reconhecimento (notarização)
set -euo pipefail
app=$1 nome=$3
mkdir -p "$2" && dmg=$(cd "$2" && pwd)/$nome.dmg
aqui=$(cd "$(dirname "$0")/.." && pwd)
identidade=- tempo=--timestamp=none
if [ -n "${MAC_CERTIFICADO:-}" ]; then
  obra=$(mktemp -d) chaveiro=$obra/quati.keychain-db senha=$(uuidgen)
  antes=$(security list-keychains -d user | xargs)
  # shellcheck disable=SC2064,SC2086
  trap "security list-keychains -d user -s $antes; security delete-keychain '$chaveiro'; rm -rf '$obra'" EXIT
  base64 -D <<< "$MAC_CERTIFICADO" > "$obra/c.p12"
  security create-keychain -p "$senha" "$chaveiro"
  security unlock-keychain -p "$senha" "$chaveiro"
  security import "$obra/c.p12" -k "$chaveiro" -P "$MAC_CERTIFICADO_SENHA" -T /usr/bin/codesign
  security set-key-partition-list -S apple-tool:,apple: -s -k "$senha" "$chaveiro" > /dev/null
  # shellcheck disable=SC2086
  security list-keychains -d user -s "$chaveiro" $antes
  identidade=$(security find-identity -p codesigning "$chaveiro" | awk '/1\)/{print $2; exit}')
  tempo=--timestamp
fi
assinar() { codesign --force --options runtime $tempo --sign "$identidade" "$@"; }
# O servidor e o app geram código na memória (JavaScript), e isso precisa estar declarado.
direitos=$aqui/../browser-engine/entitlements.plist
find "$app/Contents/MacOS" "$app/Contents/Frameworks" -type f ! -name "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$app/Contents/Info.plist")" 2>/dev/null |
  while read -r f; do assinar "$f"; done
assinar --entitlements "$direitos" "$app/Contents/Resources/quati-cli"
assinar --entitlements "$direitos" "$app"
codesign --verify --deep --strict "$app"

pipx run --spec dmgbuild==1.6.5 dmgbuild -s "$aqui/instalador/dmg.py" -D app="$app" -D aqui="$aqui/instalador" "Quati Code" "$dmg"
if [ "$identidade" != - ]; then assinar "$dmg"; fi
if [ -n "${APPLE_ID:-}" ] && [ "$identidade" != - ]; then
  xcrun notarytool submit "$dmg" --apple-id "$APPLE_ID" --team-id "$APPLE_TIME" --password "$APPLE_SENHA" --wait
  xcrun stapler staple "$dmg"
fi
hdiutil verify -quiet "$dmg"
ls -la "$dmg"
