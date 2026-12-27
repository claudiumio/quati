export * as ClaudeLogin from "./login.js"

import type { AppProcess } from "@quati/util/process"
import { Deferred, Effect, Queue, Schema, Stream } from "effect"
import { ChildProcess } from "effect/process"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { OauthRedirect } from "../../../../oauth/redirect.js"
import type { ClaudeIO } from "./io.js"

// Signs in by running the unmodified `claude auth login`. Quati shows its page and hands a pasted code to its stdin, and
// never reads, stores, logs or sends the credential: success is the exit code plus `claude auth status`.
// Adapted from T3 Code's ClaudeAuth.ts (MIT, see THIRD_PARTY_NOTICES.md).

export type Account = "claudeai" | "console"

const AuthStatus = Schema.fromJsonString(Schema.Struct({ loggedIn: Schema.Boolean }))
const HOSTS = /(?:^|\.)(?:claude\.ai|claude\.com|anthropic\.com)$/
const UNFINISHED = "Claude Code did not finish the sign-in. Try again."

/** The first sign-in page in what Claude Code printed or opened. Any other address is ignored. */
export function signInUrl(text: string) {
  // eslint-disable-next-line no-control-regex
  const plain = text.replace(/\u001b(?:\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\[[0-9;?]*[ -/]*[@-~])/g, "")
  return plain.match(/https:\/\/\S+/g)?.find((item) => {
    const url = URL.parse(item)
    return url && !url.username && !url.password && HOSTS.test(url.hostname)
  })
}

/** Claude Code's own server on this machine, when the page returns to it by itself. */
export function callbackUrl(page: string) {
  const redirect = URL.parse(URL.parse(page)?.searchParams.get("redirect_uri") ?? "")
  return redirect?.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(redirect.hostname)
    ? redirect
    : undefined
}

/** Runs Anthropic's installer. Call it only after the user agreed to the command it runs. */
export const install = Effect.fn("ClaudeLogin.install")(function* (
  processes: AppProcess.Interface,
  io: ClaudeIO.Interface,
) {
  const [file, ...args] = io.installer.command
  const result = yield* processes.run(
    ChildProcess.make(file, args, { env: defined(io.env()), extendEnv: false, stdin: "ignore" }),
    { combineOutput: true, timeout: "10 minutes" },
  )
  if (result.exitCode === 0 && io.which()) return
  const detail = result.output?.toString("utf8").trim().split("\n").at(-1)
  return yield* Effect.fail(new Error(`Claude Code could not be installed${detail ? `: ${detail}` : "."}`))
})

/** Starts a sign-in that ends with the scope. `finish` waits for it, and `send` takes the code the page shows. */
export const start = Effect.fn("ClaudeLogin.start")(function* (
  processes: AppProcess.Interface,
  io: ClaudeIO.Interface,
  connection: Readonly<Record<string, string>>,
  account: Account,
) {
  const executable = io.which()
  if (!executable) return yield* Effect.fail(new Error("Claude Code is not installed."))
  const env = defined({ ...io.env(), ...connection })
  const folder = yield* Effect.acquireRelease(
    Effect.tryPromise(() => mkdtemp(path.join(os.tmpdir(), "quati-claude-"))),
    (folder) => Effect.promise(() => rm(folder, { recursive: true, force: true }).catch(() => undefined)),
  )
  // Stands in for the browser and writes down the page, which the app opens instead. Windows cannot run a script this
  // way, so there Claude Code only prints a page that shows a code to paste.
  const opened = path.join(folder, "page")
  const browser = path.join(folder, "browser")
  const captures = process.platform !== "win32"
  if (captures)
    yield* Effect.tryPromise(() =>
      writeFile(browser, `#!/bin/sh\ncd "$(dirname "$0")" && printf '%s\\n' "$@" > part && mv part page\n`, {
        mode: 0o700,
      }),
    )

  const input = yield* Queue.unbounded<string>()
  const claude = yield* processes.spawn(
    ChildProcess.make(executable, ["auth", "login", `--${account}`], {
      cwd: folder,
      env: { ...env, BROWSER: captures ? browser : "true" },
      extendEnv: false,
      stdin: Stream.fromQueue(input).pipe(Stream.encodeText),
      forceKillAfter: "3 seconds",
    }),
  )
  const printed = yield* Deferred.make<string>()
  yield* claude.stdout.pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.runForEach((line) => {
      const url = signInUrl(line)
      return url ? Deferred.succeed(printed, url) : Effect.void
    }),
    Effect.ignore,
    Effect.forkScoped,
  )
  yield* claude.stderr.pipe(Stream.runDrain, Effect.ignore, Effect.forkScoped)

  const page = yield* Deferred.await(printed).pipe(
    Effect.raceFirst(claude.exitCode.pipe(Effect.andThen(Effect.fail(new Error(UNFINISHED))))),
    Effect.timeoutOrElse({ duration: "30 seconds", orElse: () => Effect.fail(new Error(UNFINISHED)) }),
  )
  // Claude Code opens the browser and prints the other page at the same time.
  const own = yield* Effect.gen(function* () {
    for (let attempt = 0; captures && attempt < 20; attempt++) {
      const text = yield* Effect.promise(() => readFile(opened, "utf8").catch(() => ""))
      if (text) return signInUrl(text)
      yield* Effect.sleep("100 millis")
    }
  })
  const callback = own && callbackUrl(own)

  const finish = Effect.gen(function* () {
    if ((yield* claude.exitCode) !== 0) return yield* Effect.fail(new Error(UNFINISHED))
    const status = yield* processes.run(
      ChildProcess.make(executable, ["auth", "status", "--json"], {
        cwd: folder,
        env,
        extendEnv: false,
        stdin: "ignore",
      }),
      { timeout: "30 seconds" },
    )
    const account = yield* Schema.decodeUnknownEffect(AuthStatus)(status.stdout.toString("utf8"))
    if (status.exitCode !== 0 || !account.loggedIn) return yield* Effect.fail(new Error(UNFINISHED))
  }).pipe(
    Effect.mapError((error) =>
      error instanceof Error && error.message === UNFINISHED ? error : new Error(UNFINISHED),
    ),
  )

  if (own && callback)
    return {
      mode: "auto" as const,
      url: own,
      finish,
      // For a browser on another computer: hands Claude Code the address its page could not reach.
      send: Effect.fnUntraced(function* (text: string) {
        yield* OauthRedirect.pasted(text, new URL(own).searchParams.get("state") ?? "")
        const target = new URL(callback)
        target.search = new URL(text.trim()).search
        yield* Effect.tryPromise({
          try: () => fetch(target, { redirect: "manual" }),
          catch: () => new Error(UNFINISHED),
        })
      }),
    }
  return {
    mode: "code" as const,
    url: page,
    finish,
    send: Effect.fnUntraced(function* (text: string) {
      const code = text.trim()
      // Claude Code asks again without exiting when the half after the # is missing.
      if (!/^[^\s#]+#[^\s#]+$/.test(code))
        return yield* Effect.fail(new Error("Copy the whole code, including the # in the middle."))
      yield* Queue.offer(input, `${code}\n`)
    }),
  }
})

function defined(env: Record<string, string | undefined>) {
  return Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined))
}
