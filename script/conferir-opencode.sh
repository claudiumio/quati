#!/usr/bin/env bash
# Deixa o opencode de verdade aberto na máquina e confere que o servidor do Quati sobe ao lado dele, cada um na sua porta.
#   conferir-opencode.sh ligar QUATI_CLI   instala e abre o opencode, e testa o servidor do Quati
#   conferir-opencode.sh depois            confere que o opencode continua o mesmo depois de usar o app
set -euo pipefail
pasta=${RUNNER_TEMP:-/tmp}/opencode-ao-lado
oc="$pasta/node_modules/.bin/opencode"
url() { "$@" service status 2>/dev/null | grep -oE 'http://[^ ]+' | head -1; }
porta() { echo "${1##*:}" | tr -cd 0-9; }

if [ "$1" = depois ]; then
  agora=$(url "$oc" || true)
  [ "$agora" = "$(cat "$pasta/url")" ] || { echo "o opencode mudou: era $(cat "$pasta/url"), agora é '$agora'" >&2; exit 1; }
  echo "o opencode continua em $agora"
  "$oc" service stop
  exit
fi

quati=$2
mkdir -p "$pasta" && cd "$pasta"
echo '{"private":true}' > package.json
bun add --trust @opencode/cli@2.6.7
"$oc" --version
"$oc" service start
url "$oc" > url
echo "opencode em $(cat url)"
[ -s url ] || { echo "o opencode não abriu" >&2; exit 1; }

# Um programa qualquer nas portas 4096, a outra do opencode, e 31429, a do Quati. Ele anota quem o procurou.
cat > ocupa.ts <<'TS'
for (const port of [4096, 31429])
  Bun.serve({ hostname: "127.0.0.1", port, fetch: (r) => (console.log(`${port} ${r.url}`), new Response("outro programa")) })
console.log("pronto")
TS
rodar() { # NOME PORTA_ESPERADA
  casa=$(mktemp -d)
  export XDG_CONFIG_HOME="$casa/config" XDG_STATE_HOME="$casa/state" XDG_DATA_HOME="$casa/data" XDG_CACHE_HOME="$casa/cache"
  "$quati" service start
  "$quati" service start
  visto=$(url "$quati")
  echo "$1: quati em $visto"
  [ "$(porta "$visto")" = "$2" ] || { echo "esperava a porta $2" >&2; exit 1; }
  "$quati" service stop
  unset XDG_CONFIG_HOME XDG_STATE_HOME XDG_DATA_HOME XDG_CACHE_HOME
}
rodar "com o opencode aberto" 31429
bun ocupa.ts > ocupa.log 2>&1 & ocupa=$!
trap 'kill $ocupa 2>/dev/null || true' EXIT
for _ in $(seq 50); do grep -q pronto ocupa.log && break; sleep 0.2; done
grep -q pronto ocupa.log || { cat ocupa.log >&2; exit 1; }
rodar "com a porta do Quati ocupada" 31430
if grep http ocupa.log; then echo "o Quati falou com outro programa" >&2; exit 1; fi
[ "$(url "$oc")" = "$(cat url)" ] || { echo "o opencode caiu" >&2; exit 1; }
echo "os dois rodam juntos"
