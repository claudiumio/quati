// Confere o Claude Agent no servidor já empacotado, sem conta nenhuma: o Claude Code de verdade conversa com uma API de
// mentira nesta máquina.
//   bun script/conferir-claude.ts CAMINHO/quati-cli
import { mkdtempSync, mkdirSync, existsSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

const CLAUDE_CODE = "2.1.358"
const quati = path.resolve(process.argv[2])
const windows = process.platform === "win32"
const raiz = mkdtempSync(path.join(tmpdir(), "quati-claude-"))
const pedidos: { path: string; tools: string[] }[] = []

// Pede para rodar um comando na primeira volta e termina na segunda.
const api = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(request) {
    const url = new URL(request.url)
    const body = (await request.json().catch(() => undefined)) as any
    if (!url.pathname.endsWith("/messages"))
      return Response.json({ type: "error", error: { type: "not_found_error", message: "x" } }, { status: 404 })
    const conversa = JSON.stringify(body.messages)
    pedidos.push({ path: url.pathname, tools: (body.tools ?? []).map((tool: any) => tool.name) })
    const roda =
      conversa.includes("#rodar") &&
      !conversa.includes("tool_result") &&
      body.tools?.some((tool: any) => tool.name === "mcp__quati__shell")
    const evento = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`
    const input = JSON.stringify({ command: "echo oi > rodou.txt", description: "Rodar" })
    return new Response(
      evento("message_start", {
        message: {
          id: `msg_${Date.now()}`,
          type: "message",
          role: "assistant",
          model: body.model,
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 1, output_tokens: 1 },
        },
      }) +
        evento("content_block_start", {
          index: 0,
          content_block: roda
            ? { type: "tool_use", id: `toolu_${Date.now()}`, name: "mcp__quati__shell", input: {} }
            : { type: "text", text: "" },
        }) +
        evento("content_block_delta", {
          index: 0,
          delta: roda ? { type: "input_json_delta", partial_json: input } : { type: "text_delta", text: "Pronto." },
        }) +
        evento("content_block_stop", { index: 0 }) +
        evento("message_delta", {
          delta: { stop_reason: roda ? "tool_use" : "end_turn", stop_sequence: null },
          usage: { output_tokens: 1 },
        }) +
        evento("message_stop", {}),
      { headers: { "content-type": "text/event-stream" } },
    )
  },
})

function casa(nome: string, config: object, claude?: string) {
  const home = path.join(raiz, nome)
  const projeto = path.join(home, "projeto")
  mkdirSync(projeto, { recursive: true })
  mkdirSync(path.join(home, ".config/quati"), { recursive: true })
  writeFileSync(path.join(home, ".config/quati/quati.jsonc"), JSON.stringify(config))
  const sistema = windows
    ? [
        `${process.env.SystemRoot}\\System32`,
        `${process.env.SystemRoot}`,
        `${process.env.SystemRoot}\\System32\\WindowsPowerShell\\v1.0`,
      ]
    : ["/usr/bin", "/bin", "/usr/sbin", "/sbin"]
  // Só o necessário: nenhuma chave desta máquina chega ao Quati nem ao Claude Code.
  const env: Record<string, string> = {
    HOME: home,
    USERPROFILE: home,
    APPDATA: path.join(home, "AppData/Roaming"),
    LOCALAPPDATA: path.join(home, "AppData/Local"),
    PATH: [...(claude ? [claude] : []), ...sistema].join(path.delimiter),
    AWS_EC2_METADATA_DISABLED: "true",
    ...(windows && {
      SystemRoot: process.env.SystemRoot!,
      ComSpec: process.env.ComSpec!,
      PATHEXT: process.env.PATHEXT!,
      TEMP: tmpdir(),
      TMP: tmpdir(),
    }),
  }
  const onde = `location%5Bdirectory%5D=${encodeURIComponent(projeto)}`
  const chamar = async (...args: string[]) => {
    const child = Bun.spawn([quati, ...args], { cwd: projeto, env, stdout: "pipe", stderr: "pipe" })
    const texto = await new Response(child.stdout).text()
    if ((await child.exited) !== 0)
      throw new Error(`quati ${args.join(" ")}: ${texto}${await new Response(child.stderr).text()}`)
    return texto
  }
  return {
    projeto,
    onde,
    chamar,
    ler: async (rota: string) => JSON.parse(await chamar("api", "get", `${rota}?${onde}`)).data,
    mandar: async (rota: string, data: object) => {
      const texto = await chamar("api", "post", `${rota}?${onde}`, "--data", JSON.stringify(data))
      return texto ? JSON.parse(texto)?.data : undefined
    },
  }
}
type Casa = ReturnType<typeof casa>

async function ate<T>(oque: string, ler: () => Promise<T | undefined>) {
  const fim = Date.now() + 60_000
  while (Date.now() < fim) {
    const valor = await ler().catch(() => undefined)
    if (valor) return valor
    await Bun.sleep(500)
  }
  throw new Error(`não aconteceu em um minuto: ${oque}`)
}

async function conectar(c: Casa) {
  await ate("o Claude Agent aparecer na lista", () => c.ler("/api/integration/claude-agent"))
  await c.mandar("/api/integration/claude-agent/connect/external", { methodID: "claude-login" })
}
const problema = (c: Casa, texto: string) =>
  ate(`o aviso "${texto}"`, async () => {
    const mensagem = (await c.ler("/api/integration/claude-agent")).connections[0]?.status?.message as
      | string
      | undefined
    return mensagem?.includes(texto) ? mensagem : undefined
  })

async function caso(nome: string, c: Casa, faz: () => Promise<void>) {
  await faz().finally(() => c.chamar("service", "stop").catch(() => undefined))
  console.log(`ok: ${nome}`)
}

const instalado = path.join(raiz, "claude")
mkdirSync(instalado)
writeFileSync(path.join(instalado, "package.json"), "{}")
await Bun.$`bun add @anthropic-ai/claude-code@${CLAUDE_CODE}`.cwd(instalado).quiet()
const claude = path.join(instalado, "node_modules/.bin")

const sem = casa("sem", {})
await caso("sem o Claude Code, o Quati diz para instalar", sem, async () => {
  await conectar(sem)
  await problema(sem, "not installed")
})
// O instalador é o da Anthropic, de verdade, numa casa vazia. A página do login só é lida: ninguém entra em conta nenhuma.
await caso("o Quati instala o Claude Code depois do sim e recebe a página do login", sem, async () => {
  const rota = "/api/integration/claude-agent/connect/oauth"
  if (
    await sem.mandar(rota, { methodID: "claude-subscription" }).then(
      () => true,
      () => false,
    )
  )
    throw new Error("não perguntou antes de instalar")
  const login = await sem.mandar(rota, { methodID: "claude-subscription", answer: { install: true } })
  const host = new URL(login.url).hostname
  if (!/(^|\.)(claude\.ai|claude\.com)$/.test(host)) throw new Error(`página inesperada: ${host}`)
  if (login.mode !== (windows ? "code" : "auto")) throw new Error(`modo inesperado: ${login.mode}`)
  await sem.chamar("api", "delete", `${rota}/${login.attemptID}?${sem.onde}`)
})
const deslogado = casa("deslogado", {}, claude)
await caso("com o Claude Code e sem login, o Quati diz para entrar", deslogado, async () => {
  await conectar(deslogado)
  await problema(deslogado, "not logged in")
})
const falso = casa(
  "falso",
  {
    providers: {
      "claude-agent": { settings: { baseURL: `http://127.0.0.1:${api.port}`, apiKey: "chave-de-mentira" } },
    },
  },
  claude,
)
await caso("o comando que o Claude pede só roda depois do sim", falso, async () => {
  await conectar(falso)
  const modelo = await ate(
    "os modelos aparecerem",
    async () => (await falso.chamar("models")).match(/claude-agent\/(\S*haiku\S*)/)?.[1],
  )
  for (const resposta of ["reject", "once"]) {
    const sessao = (
      await falso.mandar("/api/session", {
        location: { directory: falso.projeto },
        model: { providerID: "claude-agent", id: modelo },
      })
    ).id
    await falso.mandar(`/api/session/${sessao}/prompt`, { text: "#rodar" })
    const pedido = await ate("o pedido de permissão", async () =>
      (await falso.ler("/api/permission/request")).find((item: any) => item.sessionID === sessao),
    )
    if (pedido.action !== "shell" || existsSync(path.join(falso.projeto, "rodou.txt")))
      throw new Error("rodou sem perguntar")
    await falso.mandar(`/api/session/${sessao}/permission/${pedido.id}/reply`, { decision: resposta, reply: resposta })
    if (resposta === "once") await ate("o comando rodar", async () => existsSync(path.join(falso.projeto, "rodou.txt")))
    else await Bun.sleep(3000)
    if (resposta === "reject" && existsSync(path.join(falso.projeto, "rodou.txt")))
      throw new Error("rodou depois do não")
  }
  const deFora = pedidos.flatMap((pedido) => pedido.tools).filter((tool) => !tool.startsWith("mcp__quati__"))
  if (deFora.length > 0) throw new Error(`o Claude recebeu ferramentas que não são do Quati: ${deFora}`)
})
api.stop(true)
process.exit(0)
