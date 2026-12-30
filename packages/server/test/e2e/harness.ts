import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Quati, type QuatiClient } from "@quati/client/promise"

const repoRoot = path.resolve(import.meta.dir, "../../../..")
const cliBunfig = path.join(repoRoot, "packages/cli/bunfig.toml")
const cliEntry = path.join(repoRoot, "packages/cli/src/index.ts")

export type ChatMessage = { role?: string; content?: unknown; tool_calls?: unknown }

export type ChatRequestBody = {
  messages?: ChatMessage[]
  tools?: unknown[]
}

export type ChatResponder = (body: ChatRequestBody) => Response | Promise<Response>

export type ChatResponse = Response | ChatResponder

export type E2eEvent = {
  type: string
  created?: number
  data?: Record<string, unknown>
}

export function completionChunks(text: string) {
  return [
    { choices: [{ delta: { role: "assistant" }, finish_reason: null }], usage: null },
    { choices: [{ delta: { content: text }, finish_reason: null }], usage: null },
    { choices: [{ delta: {}, finish_reason: "stop" }], usage: null },
    { choices: [], usage: { prompt_tokens: 10, completion_tokens: 1, total_tokens: 11 } },
  ]
}

export function textResponse(text: string, options?: { delayMs?: number }) {
  return sseResponse(async () => {
    if (options?.delayMs) await Bun.sleep(options.delayMs)
    return completionChunks(text)
  })
}

export function toolCallResponse(id: string, name: string, input: unknown, options?: { delayMs?: number }) {
  return toolCallsResponse([{ id, name, input }], options)
}

export function toolCallsResponse(
  calls: ReadonlyArray<{ id: string; name: string; input: unknown }>,
  options?: { delayMs?: number },
) {
  return sseResponse(async () => {
    if (options?.delayMs) await Bun.sleep(options.delayMs)
    const chunks: unknown[] = [
      {
        choices: [
          {
            delta: {
              role: "assistant",
              tool_calls: calls.map((call, index) => ({
                index,
                id: call.id,
                type: "function",
                function: { name: call.name, arguments: "" },
              })),
            },
            finish_reason: null,
          },
        ],
        usage: null,
      },
      {
        choices: [
          {
            delta: {
              tool_calls: calls.map((call, index) => ({
                index,
                function: { arguments: typeof call.input === "string" ? call.input : JSON.stringify(call.input) },
              })),
            },
          },
        ],
        usage: null,
      },
      { choices: [{ delta: {}, finish_reason: "tool_calls" }], usage: null },
      { choices: [], usage: { prompt_tokens: 10, completion_tokens: 1, total_tokens: 11 } },
    ]
    return chunks
  })
}

function sseResponse(make: () => Promise<unknown[]>) {
  return new Response(
    new ReadableStream({
      async start(controller) {
        const encoder = new TextEncoder()
        try {
          const chunks = await make()
          controller.enqueue(encoder.encode(""))
          for (const chunk of chunks) controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`))
          controller.enqueue(encoder.encode("data: [DONE]\n\n"))
        } finally {
          controller.close()
        }
      },
    }),
    { headers: { "content-type": "text/event-stream" } },
  )
}

async function initGitRepo(directory: string) {
  const run = async (args: string[]) => {
    const result = Bun.spawnSync(["git", ...args], {
      cwd: directory,
      stdout: "pipe",
      stderr: "pipe",
    })
    if (result.exitCode !== 0) throw new Error("git failed: " + result.stderr.toString())
  }
  await run(["init", "-q"])
  await run(["config", "user.email", "test@example.com"])
  await run(["config", "user.name", "Test"])
  await Bun.write(path.join(directory, "README.md"), "# Test\n")
  await run(["add", "."])
  await run(["commit", "-q", "-m", "init"])
}

export function systemText(body: ChatRequestBody) {
  const first = body.messages?.[0]
  return typeof first?.content === "string" ? first.content : ""
}

function isTitleRequest(body: ChatRequestBody) {
  return !Array.isArray(body.tools) && systemText(body).startsWith("You name conversations")
}

async function readChatBody(request: Request): Promise<ChatRequestBody> {
  const value: unknown = await request.json()
  if (typeof value !== "object" || value === null) throw new Error("chat request body must be an object")
  const body = value as ChatRequestBody
  return body
}

function asEvent(value: unknown): E2eEvent {
  if (typeof value !== "object" || value === null) throw new Error("event must be an object")
  const event = value as { type?: unknown; created?: unknown; data?: unknown }
  if (typeof event.type !== "string") throw new Error("event type must be a string")
  return {
    type: event.type,
    created: typeof event.created === "number" ? event.created : undefined,
    data: typeof event.data === "object" && event.data !== null ? (event.data as Record<string, unknown>) : undefined,
  }
}

type WaitOptions = {
  from?: number
  timeoutMs?: number
  label?: string
}

type Waiter = {
  predicate: (event: E2eEvent, index: number) => boolean
  resolve: (event: E2eEvent) => void
  from: number
  timer: ReturnType<typeof setTimeout>
}

export type TurnOptions = {
  permission?: "once" | "always" | "reject"
  timeoutMs?: number
}

export async function startFixture(options: { flags?: string; modelLimit?: { context: number; output: number } } = {}) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "quati-e2e-"))
  const root = await fs.realpath(temp)
  let llm: ReturnType<typeof Bun.serve> | undefined
  let child: ReturnType<typeof Bun.spawn> | undefined
  let stdoutDone: Promise<void> = Promise.resolve()
  let stderrDone: Promise<void> = Promise.resolve()
  let stdout = ""
  let stderr = ""
  try {
    const home = path.join(root, "home")
    const config = path.join(root, "config")
    const models = path.join(root, "models.json")
    const project = path.join(root, "project")
    await Promise.all([
      fs.mkdir(home, { recursive: true }),
      fs.mkdir(config, { recursive: true }),
      fs.mkdir(project, { recursive: true }),
    ])
    await initGitRepo(project)

    const requests: ChatRequestBody[] = []
    const titleRequests: ChatRequestBody[] = []
    let script: ChatResponse[] = []
    let fallback: ChatResponder = () => textResponse("ok")
    const startedLlm = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      idleTimeout: 0,
      async fetch(request) {
        if (request.method !== "POST" || new URL(request.url).pathname !== "/v1/chat/completions") {
          return new Response("Not found", { status: 404 })
        }
        const body = await readChatBody(request)
        if (isTitleRequest(body)) {
          titleRequests.push(body)
          return textResponse("Test Session")
        }
        requests.push(body)
        const next = script.length ? script.shift()! : fallback
        return typeof next === "function" ? next(body) : next
      },
    })
    llm = startedLlm
    const model = {
      capabilities: { tools: true, input: ["text", "image"], output: ["text"] },
      cost: { input: 0, output: 0 },
      limit: options.modelLimit ?? { context: 100_000, output: 10_000 },
    }
    await Bun.write(
      path.join(config, "quati.json"),
      JSON.stringify({
        update: "disable",
        model: "test/test-model",
        providers: {
          test: {
            name: "Test",
            package: "aisdk:@ai-sdk/openai-compatible",
            settings: { apiKey: "test-key", baseURL: `http://127.0.0.1:${llm.port}/v1` },
            models: { "test-model": { ...model, name: "Test Model" } },
          },
        },
      }),
    )
    await Bun.write(models, "{}")

    const env: Record<string, string> = {
      ...Object.fromEntries(
        Object.entries(process.env).flatMap(([name, value]) =>
          value === undefined || name.startsWith("QUATI_") || name === "BUN_RUNTIME_TRANSPILER_CACHE_PATH" ? [] : [[name, value]],
        ),
      ),
      HOME: root,
      BUN_RUNTIME_TRANSPILER_CACHE_PATH: "/tmp/quati-test-transpiler-cache",
      QUATI_CONFIG_DIR: config,
      QUATI_DB: path.join(root, "quati.db"),
      QUATI_DISABLE_FILEWATCHER: "true",
      QUATI_DISABLE_MODELS_FETCH: "true",
      QUATI_MODELS_PATH: models,
      QUATI_TEST_HOME: root,
      QUATI_FLAGS: options.flags ?? "-full_codemode",
      XDG_CACHE_HOME: path.join(root, "cache"),
      XDG_CONFIG_HOME: path.join(root, "xdg-config"),
      XDG_DATA_HOME: path.join(root, "data"),
      XDG_STATE_HOME: path.join(root, "state"),
    }

    const t0 = performance.now()
    const startedChild = Bun.spawn(
      [process.execPath, `--config=${cliBunfig}`, "run", cliEntry, "serve", "--hostname", "127.0.0.1", "--port", "0"],
      { cwd: project, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" },
    )
    child = startedChild
    stdoutDone = (async () => {
      for await (const chunk of startedChild.stdout) stdout += new TextDecoder().decode(chunk)
    })()
    stderrDone = (async () => {
      for await (const chunk of startedChild.stderr) stderr += new TextDecoder().decode(chunk)
    })()
    let url = ""
    let password = ""
    const deadline = Date.now() + 30_000
    while ((!url || !password) && Date.now() < deadline) {
      const listening = stdout.match(/server listening on (http:\/\/\S+)/)
      if (listening) url = listening[1]!
      const generated = stdout.match(/server password (\S+)/)
      if (generated) password = generated[1]!
      if (!url || !password) await Bun.sleep(10)
    }
    const listeningMs = performance.now() - t0
    if (!url || !password) {
      throw new Error("server did not start: " + stdout.slice(0, 1000) + " " + stderr.slice(-2000))
    }

    const authorization = "Basic " + Buffer.from(`quati:${password}`).toString("base64")
    const client: QuatiClient = Quati.make({
      baseUrl: url,
      headers: { authorization },
    })
    const request = (pathname: string, init?: RequestInit) =>
      fetch(url + pathname, {
        ...init,
        headers: { authorization, ...(init?.headers as Record<string, string> | undefined) },
      })

    const events: E2eEvent[] = []
    const waiters: Waiter[] = []
    const abort = new AbortController()
    const eventTask = (async () => {
      try {
        for await (const raw of client.event.subscribe({ signal: abort.signal })) {
          const event = asEvent(raw)
          const index = events.push(event) - 1
          for (let i = waiters.length - 1; i >= 0; i--) {
            const waiter = waiters[i]!
            if (index >= waiter.from && waiter.predicate(event, index)) {
              clearTimeout(waiter.timer)
              waiters.splice(i, 1)
              waiter.resolve(event)
            }
          }
        }
      } catch {
        // subscription aborted on dispose
      }
    })()

    const describeRecentEvents = () =>
      events
        .slice(-12)
        .map((event) => `${event.type}(${String(event.data?.sessionID ?? "")})`)
        .join(", ")

    const waitForEvent = (predicate: (event: E2eEvent, index: number) => boolean, options: WaitOptions = {}) => {
      const from = options.from ?? 0
      const timeoutMs = options.timeoutMs ?? 30_000
      const label = options.label ?? "event"
      const existing = events.findIndex((event, index) => index >= from && predicate(event, index))
      if (existing !== -1) return Promise.resolve(events[existing]!)
      return new Promise<E2eEvent>((resolve, reject) => {
        const waiter: Waiter = {
          from,
          predicate,
          resolve,
          timer: setTimeout(() => {
            const index = waiters.indexOf(waiter)
            if (index !== -1) waiters.splice(index, 1)
            reject(new Error(`timed out waiting for ${label}; recent events: ${describeRecentEvents()}`))
          }, timeoutMs),
        }
        waiters.push(waiter)
      })
    }
    await waitForEvent((event) => event.type === "server.connected", { timeoutMs: 10_000, label: "server.connected" }).catch(() => undefined)

    const sessions = (sessionID: string) => (event: E2eEvent) => event.data?.sessionID === sessionID
    const isTerminal = (sessionID: string) => (event: E2eEvent) =>
      event.data?.sessionID === sessionID &&
      (event.type === "session.execution.succeeded" ||
        event.type === "session.execution.failed" ||
        event.type === "session.execution.interrupted")

    const prompt = async (sessionID: string, text: string) => {
      const from = events.length
      const start = performance.now()
      await client.session.prompt({ sessionID, text })
      return { acceptedMs: performance.now() - start, from }
    }

    const waitExecution = (sessionID: string, options: WaitOptions = {}) =>
      waitForEvent(isTerminal(sessionID), { label: `execution for ${sessionID}`, ...options })

    const turn = async (sessionID: string, text: string, options: TurnOptions = {}) => {
      const start = performance.now()
      const submitted = await prompt(sessionID, text)
      let cursor = submitted.from
      const permissions: Record<string, unknown>[] = []
      let firstTokenMs: number | undefined
      while (true) {
        const event = await waitForEvent(
          (candidate) =>
            sessions(sessionID)(candidate) &&
            (candidate.type === "permission.asked" ||
              candidate.type === "session.step.first-token" ||
              isTerminal(sessionID)(candidate)),
          { from: cursor, timeoutMs: options.timeoutMs ?? 30_000, label: `turn for ${sessionID}` },
        )
        if (event.type === "permission.asked" && event.data) {
          permissions.push(event.data)
          await client.permission.reply({
            sessionID,
            requestID: String(event.data.id),
            decision: options.permission ?? "once",
          })
          cursor = events.indexOf(event) + 1
          continue
        }
        if (event.type === "session.step.first-token") {
          firstTokenMs ??= performance.now() - start
          cursor = events.indexOf(event) + 1
          continue
        }
        return {
          acceptedMs: submitted.acceptedMs,
          firstTokenMs,
          terminalMs: performance.now() - start,
          terminal: event,
          permissions,
          events: events.slice(submitted.from),
        }
      }
    }

    const dispose = async () => {
      abort.abort()
      for (const waiter of waiters.splice(0)) clearTimeout(waiter.timer)
      startedChild.kill("SIGKILL")
      await Promise.allSettled([startedChild.exited, stdoutDone, stderrDone, eventTask, startedLlm.stop(true)])
      await fs.rm(root, { recursive: true, force: true })
    }

    return {
      root,
      project,
      url,
      client,
      request,
      requests,
      titleRequests,
      env,
      listeningMs,
      events,
      stdout: () => stdout,
      stderr: () => stderr,
      script: (...responses: ChatResponse[]) => {
        script = responses
      },
      fallback: (response: ChatResponder) => {
        fallback = response
      },
      clearRequests: () => {
        requests.length = 0
        titleRequests.length = 0
      },
      waitForEvent,
      waitExecution,
      prompt,
      turn,
      dispose,
    }
  } catch (error) {
    child?.kill("SIGKILL")
    await Promise.allSettled([child?.exited, stdoutDone, stderrDone, llm?.stop(true)])
    await fs.rm(root, { recursive: true, force: true })
    throw error
  }
}

export type E2eFixture = Awaited<ReturnType<typeof startFixture>>

export async function poll<T>(read: () => Promise<T>, predicate: (value: T) => boolean, label: string, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await read()
    if (predicate(value)) return value
    await Bun.sleep(25)
  }
  throw new Error(`timed out polling ${label}`)
}
