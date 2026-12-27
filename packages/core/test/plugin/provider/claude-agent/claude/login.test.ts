import { describe, expect, test } from "bun:test"
import { Credential } from "@quati/core/credential"
import { Integration } from "@quati/core/integration"
import { Plugin } from "@quati/core/plugin"
import { PluginHost } from "@quati/core/plugin/host"
import { ID, make } from "@quati/core/plugin/provider/claude-agent/index"
import { ClaudeLogin } from "@quati/core/plugin/provider/claude-agent/claude/login"
import { ClaudeQueryOptions } from "@quati/core/plugin/provider/claude-agent/claude/query-options"
import { ClaudeSessions } from "@quati/core/plugin/provider/claude-agent/claude/sessions"
import { ClaudeProvider } from "@quati/core/plugin/provider/claude-agent/provider"
import { Effect } from "effect"
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { tmpdir, tmpdirScoped } from "../../../../fixture/tmpdir"
import { testEffect } from "../../../../lib/effect"
import { PluginTestLayer } from "../../../fixture"
import { FakeClaude } from "../lib/fake-claude"
import { FakeIO } from "../lib/fake-io"

const it = testEffect(PluginTestLayer)
const integrationID = Integration.ID.make(ClaudeProvider.ID)
const methodID = Integration.MethodID.make("claude-subscription")
const PRINTED = "https://claude.ai/oauth/authorize?code=true"
const OPENED = "https://claude.com/oauth/authorize?state=abc&redirect_uri=http%3A%2F%2Flocalhost%3A1%2Fcallback"

// A `claude` that signs in when `$HOME/ok` appears, or when it gets the code `half#half`.
const script = (opens: string | undefined) => `#!/bin/sh
echo "$@" >> "$HOME/calls"
if [ "$2" = status ]; then
  if [ -f "$HOME/ok" ]; then echo '{"loggedIn": true}'; exit 0; fi
  echo '{"loggedIn": false}'; exit 1
fi
echo $$ > "$HOME/pid"
${opens ? `"$BROWSER" '${opens}'` : ""}
echo "If the browser didn't open, visit: ${PRINTED}"
${opens ? `while [ ! -f "$HOME/ok" ]; do sleep 0.05; done` : `read code; [ "$code" = 'half#half' ] || exit 1; touch "$HOME/ok"`}
`

const setup = Effect.fn(function* (input: { readonly opens?: string; readonly missing?: boolean }) {
  const dir = yield* tmpdirScoped()
  const file = path.join(dir.path, "claude")
  const source = path.join(dir.path, "source")
  writeFileSync(source, script(input.opens))
  chmodSync(source, 0o755)
  const command = ["cp", source, file] as const
  if (!input.missing) Bun.spawnSync([...command])
  const registry = ClaudeSessions.registry()
  yield* Effect.addFinalizer(() => registry.close())
  const io = {
    ...FakeIO.make({ claude: FakeClaude.make([]), env: { HOME: dir.path, PATH: process.env.PATH } }),
    which: () => (existsSync(file) ? file : undefined),
    installer: { shown: "curl install | bash", command },
  }
  yield* make(io, registry).effect(yield* PluginHost.make(yield* Plugin.Service, ID))
  return dir.path
})

const connect = Effect.fn(function* (answer?: Record<string, boolean>) {
  return yield* (yield* Integration.Service).oauth.connect({ integrationID, methodID, answer })
})

const settled = Effect.fn(function* (attemptID: Integration.AttemptID) {
  const integrations = yield* Integration.Service
  for (let attempt = 0; attempt < 100; attempt++) {
    const state = yield* integrations.oauth.status({ integrationID, attemptID })
    if (state.status !== "pending") return state
    yield* Effect.promise(() => Bun.sleep(50))
  }
  throw new Error("The sign-in did not settle")
})

const saved = Effect.gen(function* () {
  return (yield* (yield* Credential.Service).list(integrationID)).map((item) => item.value)
})

const running = (pid: number) => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}

test("only opens Anthropic's pages", () => {
  expect(ClaudeLogin.signInUrl(`visit \u001b[1m${PRINTED}\u001b[0m`)).toBe(PRINTED)
  for (const url of [
    "http://claude.ai/x",
    "https://claude.ai.evil.com/x",
    "https://evilclaude.ai/x",
    "https://a@claude.ai/x",
  ])
    expect(ClaudeLogin.signInUrl(url)).toBeUndefined()
  expect(ClaudeLogin.callbackUrl(OPENED)?.port).toBe("1")
  expect(ClaudeLogin.callbackUrl("https://claude.ai/x?redirect_uri=http%3A%2F%2Fevil.com%2F")).toBeUndefined()
})

test("the entrypoint is quati unless the person names another", async () => {
  await using dir = await tmpdir()
  const env = { CLAUDE_CONFIG_DIR: dir.path, CLAUDE_CODE_ENTRYPOINT: "cli" }
  expect(ClaudeQueryOptions.entrypoint(env)).toBe("quati")
  mkdirSync(dir.path, { recursive: true })
  writeFileSync(path.join(dir.path, "settings.json"), '{"env":{"CLAUDE_CODE_ENTRYPOINT":"mine"}}')
  expect(ClaudeQueryOptions.entrypoint(env)).toBe("mine")
  expect(
    ClaudeQueryOptions.entrypoint(env, ClaudeQueryOptions.connectionEnv({ settings: { entrypoint: "other" } })),
  ).toBe("other")
})

// The fakes are shell scripts.
describe.skipIf(process.platform === "win32")("claude auth login", () => {
  it.live("continues by itself when the browser returns to this machine", () =>
    Effect.gen(function* () {
      const home = yield* setup({ opens: OPENED })
      const attempt = yield* connect()
      expect(attempt).toMatchObject({ mode: "auto", url: OPENED, paste: true })
      expect(yield* saved).toEqual([])
      writeFileSync(path.join(home, "ok"), "")
      expect((yield* settled(attempt.attemptID)).status).toBe("complete")
      expect(yield* saved).toEqual([
        Credential.External.make({ type: "external", methodID: Integration.MethodID.make("claude-login") }),
      ])
      expect(readFileSync(path.join(home, "calls"), "utf8")).toStartWith("auth login --claudeai\nauth status --json\n")
    }),
  )

  it.live("hands over the code when the page shows one", () =>
    Effect.gen(function* () {
      yield* setup({})
      const integrations = yield* Integration.Service
      const attempt = yield* connect()
      expect(attempt).toMatchObject({ mode: "code", url: PRINTED })
      yield* integrations.oauth.complete({ integrationID, attemptID: attempt.attemptID, code: " half#half " })
      expect(yield* saved).toHaveLength(1)
    }),
  )

  it.live("saves nothing when the code is wrong", () =>
    Effect.gen(function* () {
      yield* setup({})
      const integrations = yield* Integration.Service
      for (const code of ["half", "wrong#code"]) {
        const attempt = yield* connect()
        const exit = yield* integrations.oauth
          .complete({ integrationID, attemptID: attempt.attemptID, code })
          .pipe(Effect.exit)
        expect(exit._tag).toBe("Failure")
      }
      expect(yield* saved).toEqual([])
    }),
  )

  it.live("stops claude when the person cancels", () =>
    Effect.gen(function* () {
      const home = yield* setup({ opens: OPENED })
      const attempt = yield* connect()
      const pid = Number(readFileSync(path.join(home, "pid"), "utf8"))
      expect(running(pid)).toBe(true)
      yield* (yield* Integration.Service).oauth.cancel({ integrationID, attemptID: attempt.attemptID })
      expect(running(pid)).toBe(false)
      expect(yield* saved).toEqual([])
    }),
  )

  it.live("installs Claude Code only after a yes", () =>
    Effect.gen(function* () {
      const home = yield* setup({ missing: true, opens: OPENED })
      const integrations = yield* Integration.Service
      const form = Effect.gen(function* () {
        const method = (yield* integrations.get(integrationID))?.methods.find((item) => item.type === "oauth")
        return method?.type === "oauth" ? method.form : undefined
      })
      expect((yield* form)?.[0]).toMatchObject({ key: "install", type: "boolean", required: true })
      expect(JSON.stringify(yield* form)).toContain("curl install | bash")
      expect((yield* connect().pipe(Effect.exit))._tag).toBe("Failure")
      expect((yield* connect({ install: false }).pipe(Effect.exit))._tag).toBe("Failure")
      expect(existsSync(path.join(home, "claude"))).toBe(false)
      expect((yield* connect({ install: true })).url).toBe(OPENED)
      expect(yield* form).toBeUndefined()
    }),
  )
})
