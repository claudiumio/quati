export * as ClaudeIntegration from "./integration.js"

import type { Context } from "@quati/plugin/effect/plugin"
import { AppProcess } from "@quati/util/process"
import { Effect, Stream, SubscriptionRef } from "effect"
import { Credential } from "../../../credential.js"
import { Integration } from "../../../integration.js"
import type { IntegrationConnection } from "../../../integration/connection.js"
import { ProviderRefresh } from "../refresh.js"
import type { ClaudeIO } from "./claude/io.js"
import { ClaudeLogin } from "./claude/login.js"
import { ClaudeProbe } from "./claude/probe.js"
import { ClaudeQueryOptions } from "./claude/query-options.js"
import type { ClaudeStatus } from "./claude/status.js"
import { ClaudeProvider } from "./provider.js"

export const METHOD_ID = "claude-login"
/** The form field that asks before installing Claude Code. */
export const INSTALL = "install"
const ACCOUNTS: readonly { id: string; label: string; account: ClaudeLogin.Account }[] = [
  { id: "claude-subscription", label: "Claude subscription", account: "claudeai" },
  { id: "claude-console", label: "Anthropic Console", account: "console" },
]

export const register = Effect.fn("ClaudeIntegration.register")(function* (
  ctx: Context,
  status: ClaudeStatus.Interface,
  io: ClaudeIO.Interface,
) {
  const processes = yield* AppProcess.Service
  const login = Effect.fn("ClaudeIntegration.login")(function* (account: ClaudeLogin.Account, install: boolean) {
    if (install && !io.which()) {
      yield* ClaudeLogin.install(processes, io)
      yield* ctx.integration.reload()
    }
    const env = ClaudeQueryOptions.withoutDefaultFolder(yield* ClaudeProvider.connection(ctx), io)
    const signIn = yield* ClaudeLogin.start(processes, io, env, account)
    const done = signIn.finish.pipe(
      Effect.as(Credential.External.make({ type: "external", methodID: Integration.MethodID.make(METHOD_ID) })),
    )
    if (signIn.mode === "auto")
      return {
        mode: "auto" as const,
        url: signIn.url,
        instructions: "Sign in on Anthropic's page. This window continues by itself.",
        callback: done,
        submit: signIn.send,
      }
    return {
      mode: "code" as const,
      url: signIn.url,
      instructions: "Sign in on Anthropic's page and paste the code it shows.",
      callback: (code: string) => signIn.send(code).pipe(Effect.andThen(done)),
    }
  })

  yield* ctx.integration.transform((editor) => {
    editor.update(ClaudeProvider.ID, (integration) => {
      integration.name = "Claude Agent"
    })
    editor.method.update({
      integrationID: ClaudeProvider.ID,
      method: { id: METHOD_ID, type: "external", label: "Claude Agent" },
    })
    for (const { id, label, account } of ACCOUNTS) {
      editor.method.update({
        integrationID: ClaudeProvider.ID,
        method: {
          id,
          type: "oauth",
          label,
          ...(io.which()
            ? {}
            : {
                form: [
                  {
                    key: INSTALL,
                    type: "boolean" as const,
                    title: "Install Claude Code?",
                    description: `The sign-in needs it. This runs Anthropic's installer: ${io.installer.shown}`,
                    required: true,
                  },
                ],
              }),
        },
        authorize: (answer) => login(account, answer[INSTALL] === true),
      })
    }
  })

  let missing = !io.which()
  yield* SubscriptionRef.changes(status.state).pipe(
    Stream.runForEach((state) =>
      Effect.gen(function* () {
        if (state.type === "checking") return
        // Claude Code may have been installed or removed since the methods were listed.
        if ((state.type === "missing") !== missing) {
          missing = !missing
          yield* ctx.integration.reload()
        }
        const connection = yield* ctx.integration.connection.active(ClaudeProvider.ID)
        if (!connection) return
        yield* ctx.integration.connection.status({
          integrationID: ClaudeProvider.ID,
          connection,
          status: problem(state),
        })
      }),
    ),
    Effect.forkScoped,
  )

  // Check again when the user connects. quati keeps a problem per connection, so a new connection starts with
  // none, and the user may have just run `claude auth login`.
  yield* ProviderRefresh.onSwitch(ClaudeProvider.ID, status.refresh())
})

function problem(state: ClaudeStatus.State): IntegrationConnection.Status | undefined {
  if (state.type === "missing")
    return {
      status: "needs_auth",
      message: "Claude Code is not installed. Install it, then run `claude auth login`.",
      url: "https://code.claude.com/docs/en/setup",
    }
  // The message already says what went wrong with Claude Code.
  if (state.type === "failed") return { status: "needs_auth", message: state.message }
  if (state.type === "ready" && !ClaudeProbe.isLoggedIn(state.probe.account))
    return { status: "needs_auth", message: ClaudeProbe.loginMessage(state.configDir) }
  return undefined
}
