import { beforeEach, expect } from "bun:test"
import { AppNodeBuilder } from "@quati/core/effect/app-node-builder"
import { Bus } from "@quati/core/bus"
import { Flag } from "@quati/core/flag"
import { Form } from "@quati/core/form"
import { Mcp } from "@quati/core/mcp/index"
import { Permission } from "@quati/core/permission"
import { Session } from "@quati/core/session"
import { Tool } from "@quati/core/tool"
import { McpAuthenticateTool } from "@quati/core/tool/plugin/mcp-authenticate"
import { Integration } from "@quati/schema/integration"
import { McpEvent } from "@quati/schema/mcp-event"
import { makeLocationNode } from "@quati/util/effect/app-node"
import { LayerNode } from "@quati/util/effect/layer-node"
import { Effect, Fiber, Layer } from "effect"
import { testEffect } from "./lib/effect"
import { until } from "./mcp/harness"
import { permissionLayer } from "./lib/permission"
import { executeTool, registerToolPlugin, toolIdentity, toolNodeReplacements } from "./lib/tool"

const sessionID = Session.ID.make("ses_mcp_authenticate_test")
const integrationID = Integration.ID.make("mcp_box")
let status: Mcp.ServerInfo["status"]
let asked: Form.CreateInput[] = []
let answer: Effect.Effect<Form.TerminalState> = Effect.never
let onServers: (() => void) | undefined

beforeEach(() => {
  status = { status: "needs_auth", error: "401" }
  asked = []
  answer = Effect.never
  onServers = undefined
})

const toolNode = makeLocationNode({
  name: "test/mcp-authenticate-tool-plugin",
  layer: Layer.effectDiscard(registerToolPlugin(McpAuthenticateTool.Plugin)),
  deps: [Tool.node, Permission.node, Form.node, Mcp.node, Bus.node, Flag.node],
})
const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([Tool.node, Bus.node, toolNode]), [
    ...toolNodeReplacements(permissionLayer({ assert: () => Effect.void })),
    Flag.node.replace(Flag.testLayer([], { overrides: "mcp_authenticate" })),
    Form.node.replace(
      Layer.mock(Form.Service, {
        ask: (input: Form.CreateInput) =>
          Effect.sync(() => asked.push(input)).pipe(Effect.andThen(Effect.suspend(() => answer))),
      }),
    ),
    Mcp.node.replace(
      Layer.mock(Mcp.Service, {
        servers: () =>
          Effect.sync(() => {
            const snapshot = [{ name: "box", status, integrationID }]
            onServers?.()
            return snapshot
          }),
      }),
    ),
  ]),
)

const authenticate = (server: string) =>
  Effect.gen(function* () {
    const registry = yield* Tool.Service
    const code = `return await tools.quati.authenticate_mcp_server(${JSON.stringify({ server })})`
    const result = yield* executeTool(registry, {
      sessionID,
      ...toolIdentity,
      call: { type: "tool-call", id: "call-auth", name: "execute", input: { code } },
    })
    return result.content?.[0]?.type === "text" ? result.content[0].text : ""
  })

it.live("reports the server connected once the user signs in, without an answer to the form", () =>
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const running = yield* authenticate("box").pipe(Effect.forkChild)
    yield* until(
      "the request",
      Effect.sync(() => asked.length),
      (count) => count === 1,
    )
    expect(asked[0]?.metadata).toEqual({ kind: "mcp-authenticate", server: "box", integrationID })
    status = { status: "connected" }
    yield* bus.publish(McpEvent.StatusChanged, { server: "box" })
    expect(JSON.parse(yield* Fiber.join(running))).toEqual({ status: "connected" })
  }),
)

it.live("reports a server that connects between the status check and the subscription", () =>
  Effect.gen(function* () {
    let calls = 0
    onServers = () => {
      calls += 1
      if (calls === 1) status = { status: "connected" }
    }
    const result = yield* authenticate("box").pipe(Effect.timeout("1 second"))
    expect(JSON.parse(result)).toEqual({ status: "connected" })
  }),
)

it.live("reports a dismissed request as cancelled", () =>
  Effect.gen(function* () {
    answer = Effect.succeed({ status: "cancelled" })
    expect(JSON.parse(yield* authenticate("box"))).toEqual({ status: "cancelled" })
  }),
)

it.live("asks nothing for a server that is unknown or already connected", () =>
  Effect.gen(function* () {
    expect(yield* authenticate("other")).toContain("MCP server not found: other")
    status = { status: "connected" }
    expect(JSON.parse(yield* authenticate("box"))).toEqual({ status: "connected" })
    expect(asked).toEqual([])
  }),
)
