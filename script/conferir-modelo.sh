#!/usr/bin/env bash
# Usa o Quati com um modelo de verdade, pequeno e aberto, rodando aqui mesmo com o Ollama: nada pago e nenhuma chave.
# Primeiro no terminal, depois no app, com pedido de permissão. Guarda conversas e telas em PASTA.
#   conferir-modelo.sh PASTA [MODELO]
set -uo pipefail
saida=$(mkdir -p "$1" && cd "$1" && pwd) modelo=${2:-granite4:micro}
sudo systemctl stop ollama 2>/dev/null
OLLAMA_CONTEXT_LENGTH=32768 OLLAMA_KEEP_ALIVE=2h ollama serve > "$saida/ollama.log" 2>&1 &
sleep 5
ollama pull "$modelo" | tail -1

casa=$(mktemp -d) && mkdir -m 700 "$casa/rt" && mkdir -p "$casa/.config/quati"
cat > "$casa/.config/quati/quati.jsonc" <<J
{
  "model": "ollama/$modelo",
  "permissions": [{ "action": "shell", "resource": "*", "effect": "ask" }]
}
J
projeto() {
  mkdir -p "$1/src"
  echo '{ "name": "feira", "type": "module" }' > "$1/package.json"
  printf 'export function total(precos: number[]) {\n  let soma = 0\n  for (let i = 1; i < precos.length; i++) soma += precos[i]\n  return soma\n}\n' > "$1/src/total.ts"
  printf 'import { expect, test } from "bun:test"\nimport { total } from "./total"\n\ntest("soma todos os precos", () => {\n  expect(total([10, 5, 2])).toBe(17)\n})\n' > "$1/src/total.test.ts"
  (cd "$1" && git init -q && git add -A && git -c user.name=t -c user.email=t@quati.invalid commit -qm inicio)
}
limpo() { env -i HOME="$casa" USER="$USER" XDG_RUNTIME_DIR="$casa/rt" PATH="$(dirname "$(command -v bun)"):/usr/bin:/bin" DISPLAY=:78 LANG=pt_BR.UTF-8 TERM=xterm "$@"; }
resultado() { # pasta nome
  (cd "$1" && git diff > "$saida/$2.diff"; if bun test > "$saida/$2-testes.txt" 2>&1; then echo "$2: consertou o erro, os testes passam"; else echo "$2: os testes ainda falham"; fi) | tee -a "$saida/resultado.txt"
}
pedido="The test in src/total.test.ts fails. Read src/total.ts, fix the bug with the edit tool, then use the shell tool to run: bun test"

echo "== terminal =="
projeto "$casa/terminal"
(cd "$casa/terminal" && limpo timeout 1500 quati run --auto --model "ollama/$modelo" "$pedido") < /dev/null > "$saida/terminal.txt" 2>&1
echo "saiu com $?" >> "$saida/terminal.txt"; tail -40 "$saida/terminal.txt"
resultado "$casa/terminal" terminal
command -v quati-desktop > /dev/null || { grep -E "prompt eval|eval time" "$saida/ollama.log" | tail -6; exit 0; }

echo "== app =="
projeto "$casa/app"
Xvfb :78 -screen 0 1280x800x24 > /dev/null 2>&1 & x=$!
sleep 1; export DISPLAY=:78
limpo quati-desktop "quati://open-project?directory=$casa/app" --size 1280x800 --language br > "$saida/app.log" 2>&1 & pid=$!
tela() { import -window root "$saida/app-$1.png"; }
sleep 20; tela 01-abrir
xdotool mousemove 812 487 click 1; sleep 5; tela 02-projeto
xdotool mousemove 600 396 click 1; sleep 1; xdotool type --delay 15 "$pedido"; sleep 1; xdotool key Return
sleep 5; tela 03-pedido
pediu=0
for i in $(seq 1 100); do
  sleep 12; kill -0 $pid 2>/dev/null || { echo "app: fechou sozinho" | tee -a "$saida/resultado.txt"; break; }
  if limpo quati api get "/api/permission/request?location%5Bdirectory%5D=$casa/app" 2>/dev/null | grep -q '"action"'; then
    sleep 2; pediu=$((pediu + 1)); tela "04-permissao-$pediu"; xdotool key Return; sleep 3
  fi
  [ $((i % 5)) = 0 ] && tela "05-andamento-$(printf %02d "$i")"
  if [ "$i" -gt 5 ] && ! limpo quati api get /api/session/active 2>/dev/null | grep -q 'ses_'; then break; fi
done
tela 06-fim
echo "app: pediu permissão $pediu vez(es)" | tee -a "$saida/resultado.txt"
resultado "$casa/app" app
kill $pid $x 2>/dev/null; pkill -f 'serve --service'; pkill ollama
cat "$saida/resultado.txt"
grep -q "terminal: consertou" "$saida/resultado.txt" && grep -q "app: consertou" "$saida/resultado.txt"
