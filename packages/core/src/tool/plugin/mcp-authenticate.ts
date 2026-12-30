export * as McpAuthenticateTool from "./mcp-authenticate.js"

import { ToolFailure } from "@quati/ai/effect"
import type { Context } from "@quati/plugin/effect/plugin"
import { McpEvent } from "@quati/schema/mcp-event"
import { Deferred, Effect, Schema } from "effect"
import { Bus } from "../../bus.js"
import { Flag } from "../../flag.js"
import { Form } from "../../form.js"
import { Mcp } from "../../mcp/index.js"
import { Permission } from "../../permission.js"

export const Plugin = {
  id: "quati.tools.mcp-authenticate",
  effect: Effect.fn("McpAuthenticateTool.Plugin")(function* (ctx: Context) {
    if (!(yield* Flag.enabled("mcp_authenticate"))) return
    const bus = yield* Bus.Service
    const forms = yield* Form.Service
    const mcp = yield* Mcp.Service
    const permission = yield* Permission.Service

    yield* ctx.tool
      .transform((editor) =>
        editor.add({
          name: "authenticate_mcp_server",
          options: { namespace: "quati" },
          description:
            "Ask the user to sign in to a configured MCP server, or to enter its API key, in a secure dialog. Never ask for a key in the conversation: configure the header as {env:NAME} and use this instead. Returns the server's status, never the key.",
          input: Schema.Struct({
            server: Schema.String.annotate({ description: "MCP server name as configured" }),
          }),
          output: Schema.Struct({ status: Schema.Literals(["connected", "cancelled", "needs_auth"]) }),
          execute: (input, context) =>
            Effect.gen(function* () {
              yield* permission.assert({
                action: "quati_authenticate_mcp_server",
                resources: [input.server],
                save: [input.server],
                metadata: {},
                ...Permission.invocation(context),
              })
              const find = mcp.servers().pipe(Effect.map((list) => list.find((item) => item.name === input.server)))
              const server = yield* find
              if (!server) return yield* new ToolFailure({ message: `MCP server not found: ${input.server}` })
              if (server.status.status === "connected") return { output: { status: "connected" as const } }
              if (server.status.status !== "needs_auth" || !server.integrationID)
                return yield* new ToolFailure({
                  message: `MCP server "${input.server}" is not waiting for a sign-in: ${
                    server.status.status === "failed" ? server.status.error : server.status.status
                  }`,
                })
              const connected = Effect.gen(function* () {
                const done = yield* Deferred.make<"connected">()
                // Listened before rechecking, so a connection settling in between still wakes us.
                const unsubscribe = yield* bus.listen((event) => {
                  if (event.type !== McpEvent.StatusChanged.type) return Effect.void
                  if (!Schema.is(McpEvent.StatusChanged.data)(event.data)) return Effect.void
                  if (event.data.server !== input.server) return Effect.void
                  return find.pipe(
                    Effect.flatMap((item) =>
                      item?.status.status === "connected" ? Deferred.succeed(done, "connected") : Effect.void,
                    ),
                    Effect.asVoid,
                  )
                })
                return yield* Effect.gen(function* () {
                  const current = yield* find
                  if (current?.status.status === "connected") return "connected" as const
                  return yield* Deferred.await(done)
                }).pipe(Effect.ensuring(unsubscribe))
              })
              // The form only waits. The key goes straight to the integration, since form answers are published as
              // events, and connecting settles the form.
              const dismissed = forms
                .ask({
                  sessionID: context.sessionID,
                  title: `Sign in to ${input.server}`,
                  metadata: { kind: "mcp-authenticate", server: input.server, integrationID: server.integrationID },
                  fields: [
                    {
                      key: "done",
                      type: "boolean",
                      title: `Signed in to ${input.server}?`,
                      description: `Sign in to ${input.server} from the MCP servers list. This closes once it connects.`,
                      required: true,
                    },
                  ],
                })
                .pipe(
                  Effect.orDie,
                  Effect.map((state) =>
                    state.status === "answered" && state.answer.done === true
                      ? ("needs_auth" as const)
                      : ("cancelled" as const),
                  ),
                )
              return { output: { status: yield* Effect.raceFirst(connected, dismissed) } }
            }).pipe(Effect.mapError((error) => new ToolFailure({ message: error.message, error }))),
        }),
      )
      .pipe(Effect.orDie)
  }),
}
