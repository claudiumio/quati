#!/usr/bin/env bash
# Compila o servidor e o app a partir do código e abre o app. O servidor só é refeito com --servidor.
#   script/rodar.sh [--servidor] [argumentos do app...]
set -euo pipefail
raiz=$(cd "$(dirname "$0")/.." && pwd)
alvo=$raiz/packages/desktop/target/dev-fast
# Sem isto o canal vira o nome da branch, e o app não acha o servidor.
export QUATI_CHANNEL=latest QUATI_VERSION=${QUATI_VERSION:-0.1.0}
if [ "${1:-}" = "--servidor" ] || [ ! -x "$alvo/quati-cli" ]; then
  [ "${1:-}" = "--servidor" ] && shift
  (cd "$raiz/packages/process-daemon" && cargo build --release --locked)
  saida=$(mktemp -d) && trap 'rm -rf "$saida"' EXIT
  (cd "$raiz/packages/cli" && bun script/build.ts --single --skip-install --skip-web-ui --outdir="$saida")
  mkdir -p "$alvo"
  install -m755 "$(find "$saida" -type f -name quati | head -1)" "$alvo/quati-cli"
  "$alvo/quati-cli" --version | sed 's/^quati v//' > "$alvo/quati-cli.version"
fi
exec "$raiz/packages/desktop/scripts/dev-fast.sh" "$@"
