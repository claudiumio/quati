#!/usr/bin/env bun
// Junta os avisos de licença das dependências que vão dentro do servidor.
//   bun script/avisos.ts SAIDA
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs"
import path from "node:path"

const raiz = path.resolve(import.meta.dirname, "..")
const vistos = new Map<string, { nome: string; versao: string; licenca: string; texto: string }>()

function acha(nome: string, de: string): string | undefined {
  for (let pasta = de; ; pasta = path.dirname(pasta)) {
    const alvo = path.join(pasta, "node_modules", nome)
    if (existsSync(path.join(alvo, "package.json"))) return realpathSync(alvo)
    if (pasta === path.dirname(pasta)) return undefined
  }
}

function visita(pasta: string) {
  if (vistos.has(pasta)) return
  const pacote = JSON.parse(readFileSync(path.join(pasta, "package.json"), "utf8"))
  const arquivos = readdirSync(pasta).filter((nome) => /^(licen[cs]e|copying|notice)/i.test(nome) && !/\.(js|ts)$/.test(nome))
  const licenca = typeof pacote.license === "string" ? pacote.license : (pacote.license?.type ?? "sem licença declarada")
  vistos.set(pasta, {
    nome: pacote.name,
    versao: pacote.version ?? "",
    licenca,
    texto: arquivos.map((nome) => readFileSync(path.join(pasta, nome), "utf8").trim()).join("\n\n"),
  })
  for (const nome of Object.keys({ ...pacote.dependencies, ...pacote.optionalDependencies })) {
    const dep = acha(nome, pasta)
    if (dep) visita(dep)
  }
}

visita(path.join(raiz, "packages/cli"))
const nossos = path.join(raiz, "packages")
const deles = [...vistos].filter(([pasta]) => !pasta.startsWith(nossos + path.sep)).map(([, item]) => item)
deles.sort((a, b) => a.nome.localeCompare(b.nome) || a.versao.localeCompare(b.versao))
if (deles.length < 50) throw new Error(`Só ${deles.length} dependências. Rode bun install antes.`)

const porTexto = Map.groupBy(deles, (item) => item.texto || `${item.licenca} (o pacote não traz o texto)`)
const partes = [...porTexto].map(
  ([texto, itens]) => `${itens.map((item) => `${item.nome} ${item.versao} (${item.licenca})`).join("\n")}\n\n${texto}`,
)
await Bun.write(process.argv[2]!, `Dependências do servidor do Quati Code\n\n${partes.join(`\n\n${"-".repeat(72)}\n\n`)}\n`)
const contagem = Object.entries(Object.groupBy(deles, (item) => item.licenca)).map(([nome, itens]) => `${nome}: ${itens!.length}`)
console.log(`${deles.length} dependências. ${contagem.join(", ")}`)
