#!/usr/bin/env bun
// Troca o nome do opencode pelo nosso, em textos, código e nomes de arquivo. Para trazer uma versão nova
// do opencode: ponha o código dela num branch, rode este script nele e só então faça o merge.
// É idempotente. Licenças, créditos e o que é mesmo de terceiros ficam de fora.
import { $ } from "bun"
import { mkdir, rename, rmdir } from "node:fs/promises"
import path from "node:path"

const fora =
  /^(LICENSE|THIRD_PARTY_NOTICES\.md|README|CONTRIBUTING|SECURITY|\.github\/|patches\/|script\/(nosso-nome\.ts|conferir-opencode\.sh)|bun\.lock|packages\/core\/src\/(models-dev\/snapshot\.txt|provider-packages\.generated\.ts)|packages\/desktop\/(vendor|quati)\/)|(^|\/)(LICENSE|THIRD_PARTY_NOTICES\.md)$/
// O que continua com o nome: o provedor opencode-go, endereços, o binário @opencode/pty, o tema do Rune
// que o app importa, um campo do catálogo do models.dev e as referências aos pull requests de origem.
const terceiros =
  /OPENCODE_(?:API_KEY|PTY_SOCKET_DIR)\b|@opencode\/pty[\w-]*|opencode-pty\b|(?:rune[-_]theme[-_]|themes\/)opencode|opencode[-_. ]go\b|opencode[-_ ]zen\b|(?:[\w-]+\.)*opencode\.ai\b|(?:anomalyco|sst)\/opencode[\w-]*|opencode#\d+|opencodeai\b/gi

const nosso = (s: string) =>
  s
    .replace(/OPENCODE/g, "QUATI")
    .replace(/OpenCode|Opencode/g, "Quati")
    .replace(/openCode|opencode/g, "quati")

export function troca(texto: string) {
  let saida = ""
  let i = 0
  for (const m of texto.matchAll(terceiros)) {
    saida += nosso(texto.slice(i, m.index)) + m[0]
    i = m.index + m[0].length
  }
  return saida + nosso(texto.slice(i))
}

const arquivos = (await $`git ls-files`.text()).trim().split("\n")
let textos = 0
let nomes = 0
for (const nome of arquivos) {
  if (fora.test(nome)) continue
  const arquivo = Bun.file(nome)
  if (!(await arquivo.exists())) continue
  const bytes = Buffer.from(await arquivo.arrayBuffer())
  if (!bytes.includes(0) && /opencode/i.test(bytes.toString("latin1"))) {
    const antes = bytes.toString("utf8")
    const depois = troca(antes)
    if (depois !== antes) {
      await Bun.write(nome, depois)
      textos++
    }
  }
  const novo = troca(nome)
  if (novo === nome) continue
  if (await Bun.file(novo).exists()) throw new Error(`${nome} e ${novo} existem ao mesmo tempo`)
  await mkdir(path.dirname(novo), { recursive: true })
  await rename(nome, novo)
  await rmdir(path.dirname(nome)).catch(() => {})
  nomes++
}
console.log(`${textos} textos e ${nomes} nomes de arquivo`)
