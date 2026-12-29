import { startFixture, textResponse, toolCallResponse } from "./harness"

function stats(values: readonly number[]) {
  const sorted = [...values].sort((a, b) => a - b)
  const quantile = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!
  return {
    n: values.length,
    median: Number(quantile(0.5).toFixed(2)),
    p95: Number(quantile(0.95).toFixed(2)),
    max: Number(sorted.at(-1)!.toFixed(2)),
  }
}

const fixture = await startFixture()
try {
  const client = fixture.client
  const totalStart = performance.now()
  const coldSessionStart = performance.now()
  const session = await client.session.create({ location: { directory: fixture.project } })
  const coldSessionMs = performance.now() - coldSessionStart

  const coldTurn = await fixture.turn(session.id, "hello")

  const accepted: number[] = []
  const firstToken: number[] = []
  const terminal: number[] = []
  for (let index = 0; index < 10; index++) {
    const result = await fixture.turn(session.id, `turn ${index}`)
    accepted.push(result.acceptedMs)
    if (result.firstTokenMs !== undefined) firstToken.push(result.firstTokenMs)
    terminal.push(result.terminalMs)
  }

  const endpoints: Record<string, number[]> = {
    "/api/info": [],
    "/api/location": [],
    "/api/session": [],
    "/api/agent": [],
    "/api/model": [],
    "/api/experimental/flag": [],
  }
  const readEndpoint = async (path: string) => {
    const start = performance.now()
    const response = await fixture.request(path)
    await response.arrayBuffer()
    if (!response.ok) throw new Error(`${path} -> ${response.status}`)
    return performance.now() - start
  }
  for (const path of Object.keys(endpoints)) await readEndpoint(path)
  for (let round = 0; round < 15; round++) {
    for (const path of Object.keys(endpoints)) endpoints[path]!.push(await readEndpoint(path))
  }

  const sessionCreates: number[] = []
  for (let index = 0; index < 10; index++) {
    const start = performance.now()
    await client.session.create({ location: { directory: fixture.project } })
    sessionCreates.push(performance.now() - start)
  }

  const shellTurns: number[] = []
  for (let index = 0; index < 5; index++) {
    fixture.script(
      () => toolCallResponse(`call_bench_${index}`, "shell", { command: "printf bench" }),
      () => textResponse("tool done"),
    )
    const result = await fixture.turn(session.id, `run shell ${index}`)
    if (result.permissions.length !== 1) throw new Error("expected one shell permission request")
    shellTurns.push(result.terminalMs)
  }

  const first = await client.session.create({ location: { directory: fixture.project } })
  const second = await client.session.create({ location: { directory: fixture.project } })
  fixture.script(
    () => textResponse("concurrent a", { delayMs: 500 }),
    () => textResponse("concurrent b", { delayMs: 500 }),
  )
  const concurrentStart = performance.now()
  await Promise.all([fixture.turn(first.id, "a"), fixture.turn(second.id, "b")])
  const concurrentWallMs = performance.now() - concurrentStart

  for (let index = 0; index < 100; index++) {
    await client.session.create({ location: { directory: fixture.project } })
  }
  const sessionListSessions = (await client.session.list({ limit: 500 })).data.length

  const timed = async (operation: () => Promise<unknown>) => {
    const start = performance.now()
    await operation()
    return performance.now() - start
  }
  const data: Record<string, number[]> = {
    "session.message.list": [],
    "session.context": [],
    "session.contextUsage": [],
    "session.contextRaw": [],
    "session.diff": [],
    "session.export": [],
    "session.list(500)": [],
  }
  for (let round = 0; round < 5; round++) {
    data["session.message.list"]!.push(await timed(() => client.message.list({ sessionID: session.id })))
    data["session.context"]!.push(await timed(() => client.session.context({ sessionID: session.id })))
    data["session.contextUsage"]!.push(
      await timed(() => client.experimental.session.contextUsage({ sessionID: session.id })),
    )
    data["session.contextRaw"]!.push(
      await timed(() => client.experimental.session.contextRaw({ sessionID: session.id })),
    )
    data["session.diff"]!.push(await timed(() => client.session.diff({ sessionID: session.id })))
    data["session.export"]!.push(
      await timed(() => client.experimental.session.export({ sessionID: session.id })),
    )
    data["session.list(500)"]!.push(await timed(() => client.session.list({ limit: 500 })))
  }

  const cliVersion: number[] = []
  let versionOutput = ""
  for (let index = 0; index < 3; index++) {
    const result = await fixture.cli(["--version"])
    if (result.exitCode !== 0) throw new Error("cli --version failed: " + result.stderr)
    versionOutput = result.stdout.trim()
    cliVersion.push(result.wallMs)
  }

  const summary = {
    environment: {
      bun: Bun.version,
      platform: process.platform,
      flags: fixture.env.QUATI_FLAGS,
      cliVersion: versionOutput,
    },
    totalWallMs: Number((performance.now() - totalStart).toFixed(2)),
    serverStartupListeningMs: Number(fixture.listeningMs.toFixed(2)),
    sessionCreate: {
      coldMs: Number(coldSessionMs.toFixed(2)),
      warm: stats(sessionCreates),
    },
    coldTurn: {
      acceptedMs: Number(coldTurn.acceptedMs.toFixed(2)),
      firstTokenMs: Number((coldTurn.firstTokenMs ?? 0).toFixed(2)),
      terminalMs: Number(coldTurn.terminalMs.toFixed(2)),
    },
    warmTurns: {
      acceptedMs: stats(accepted),
      firstTokenMs: stats(firstToken),
      terminalMs: stats(terminal),
    },
    endpoints: Object.fromEntries(Object.entries(endpoints).map(([path, values]) => [path, stats(values)])),
    shellPermissionTurn: stats(shellTurns),
    concurrentTurns: {
      modelDelayMs: 500,
      sessions: 2,
      wallMs: Number(concurrentWallMs.toFixed(2)),
    },
    dataReads: Object.fromEntries(Object.entries(data).map(([name, values]) => [name, stats(values)])),
    sessionListSessions,
    cliVersionMs: stats(cliVersion),
  }
  console.log(JSON.stringify(summary, null, 2))
} finally {
  await fixture.dispose()
}
