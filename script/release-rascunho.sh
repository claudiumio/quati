#!/usr/bin/env bash
# Monta o release em rascunho de uma tag, com os instaladores e os checksums. Rodar de novo troca os arquivos, até publicar.
#   release-rascunho.sh TAG PASTA
set -euo pipefail
tag=$1 versao=${1#v}
cd "$2"
rm -f SHA256SUMS && sha256sum -- * > ../SHA256SUMS && mv ../SHA256SUMS .
cat SHA256SUMS
notas=$(mktemp)
cat > "$notas" <<FIM
## Qual baixar

| Sistema | Arquivo |
| --- | --- |
| Mac com Apple silicon (M1 ou mais novo) | \`quati-code-$versao-mac-arm64.dmg\` |
| Mac com Intel | \`quati-code-$versao-mac-x64.dmg\` |
| Windows 10 ou 11 | \`quati-code-$versao-windows-x64.exe\` |
| Debian, Ubuntu e parecidos | \`quati-code-$versao-linux-x64.deb\` |
| Outras distribuições de Linux | \`quati-code-$versao-linux-x64.AppImage\` ou \`.tar.gz\` |

O [README](https://github.com/$GH_REPO#instalar) mostra como instalar e o que fazer se o sistema avisar que não conhece
o app. \`SHA256SUMS\` serve para conferir o download.
FIM
if ! gh release view "$tag" > /dev/null 2>&1; then
  previa=(); [[ $versao == *-* ]] && previa=(--prerelease)
  gh release create "$tag" --draft --verify-tag "${previa[@]}" --title "Quati Code $versao" --notes-file "$notas"
fi
[ "$(gh release view "$tag" --json isDraft -q .isDraft)" = true ] || { echo "$tag já foi publicado: os arquivos não mudam mais" >&2; exit 1; }
gh release upload "$tag" --clobber -- *
