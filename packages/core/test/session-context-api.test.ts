import { describe, expect } from "bun:test"
import { Agent } from "@quati/core/agent"
import { CodeModeApi } from "@quati/core/codemode/api"
import { AppNodeBuilder } from "@quati/core/effect/app-node-builder"
import { Environment } from "@quati/core/environment/index"
import { FileMutation } from "@quati/core/file-mutation"
import { FileWrite } from "@quati/core/file-write"
import { Flag } from "@quati/core/flag"
import { Formatter } from "@quati/core/formatter"
import { InstructionBuiltIns } from "@quati/core/instructions/builtins"
import { InstructionDiscovery } from "@quati/core/instruction-discovery"
import { Instructions } from "@quati/core/instructions/index"
import { Location } from "@quati/core/location"
import { Mcp } from "@quati/core/mcp/index"
import { Model } from "@quati/core/model"
import { Project } from "@quati/core/project"
import { Provider } from "@quati/core/provider"
import { ReferenceInstructions } from "@quati/core/reference/instructions"
import { AbsolutePath } from "@quati/core/schema"
import { Session } from "@quati/core/session"
import { SessionContext } from "@quati/core/session/context"
import { SkillInstructions } from "@quati/core/skill/instructions"
import { Workspace } from "@quati/core/workspace"
import { LayerNode } from "@quati/util/effect/layer-node"
import { Effect, Layer } from "effect"
import { testEffect } from "./lib/effect"
import { toolIdentity } from "./lib/tool"
import { PluginTestLayer } from "./plugin/fixture"

const workspaceID = Workspace.ID.make("wrk_codemode_api")
const directory = AbsolutePath.make("/workspace")
const project = { id: Project.ID.global, directory, canonical: directory }
const emptyInstructions = () => Effect.succeed(Instructions.empty)

/** What a real server's CodeModeApi returns; the sandbox must never reach it. */
const api = Layer.succeed(CodeModeApi.Service, {
  fetch: () => Effect.succeed(new Response("api-ok")),
})

const makeLayer = (sandbox: boolean) =>
  Layer.mergeAll(
    PluginTestLayer,
    AppNodeBuilder.build(LayerNode.group([SessionContext.node, FileMutation.node, FileWrite.node, Formatter.node]), [
      Location.node.replace(
        sandbox
          ? Layer.succeed(Location.Service, Location.Service.of({ directory, workspaceID, project }))
          : Location.boundNode({ directory: AbsolutePath.make("/project") }),
      ),
      ...(sandbox
        ? [
            Environment.node.replace(
              Layer.succeed(Environment.Service, Environment.workspace(workspaceID, Environment.makeMemoryDriver())),
            ),
          ]
        : []),
      CodeModeApi.node.replace(api),
      Flag.node.replace(Flag.testLayer([], { app: { channel: "local" } })),
      Mcp.node.replace(
        Layer.mock(Mcp.Service, {
          awaitStartup: () => Effect.void,
          instructions: () => Effect.succeed([]),
          tools: () => Effect.succeed([]),
        }),
      ),
      InstructionBuiltIns.node.replace(Layer.mock(InstructionBuiltIns.Service, { load: emptyInstructions })),
      InstructionDiscovery.node.replace(
        Layer.mock(InstructionDiscovery.Service, {
          project: true,
          global: true,
          claude: true,
          load: emptyInstructions,
        }),
      ),
      SkillInstructions.node.replace(Layer.mock(SkillInstructions.Service, { load: emptyInstructions })),
      ReferenceInstructions.node.replace(Layer.mock(ReferenceInstructions.Service, { load: emptyInstructions })),
    ]),
  )

const local = testEffect(makeLayer(false))
const sandbox = testEffect(makeLayer(true))

/** Selects a session in the layer's Location and runs one Code Mode program through its tool snapshot. */
const run = (ref: Location.Ref, code: string) =>
  Effect.gen(function* () {
    const agents = yield* Agent.Service
    const sessions = yield* Session.Service
    const context = yield* SessionContext.Service
    yield* agents.transform((editor) => editor.update(Agent.defaultID, (agent) => void (agent.mode = "primary")))
    const session = yield* sessions.create({
      location: ref,
      model: Model.Ref.make({ providerID: Provider.ID.make("openai"), id: Model.ID.make("gpt-5") }),
    })
    const selected = yield* context.select(session.id)
    const result = yield* selected.tools.execute({
      sessionID: session.id,
      agent: toolIdentity.agent,
      messageID: toolIdentity.messageID,
      call: { type: "tool-call", id: "call-codemode-api", name: "execute", input: { code } },
    })
    return result.content?.map((part) => (part.type === "text" ? part.text : "")).join("")
  })

const localRef = Location.Ref.make({ directory: AbsolutePath.make("/project") })
const sandboxRef = Location.Ref.make({ directory, workspaceID })

describe("SessionContext Code Mode API", () => {
  local.effect("reaches the server's API through quati:// fetch on the local environment", () =>
    Effect.gen(function* () {
      expect(yield* run(localRef, 'return await (await fetch("quati:///api/info")).text()')).toBe("api-ok")
    }),
  )

  sandbox.effect("makes CodeModeApi unavailable in a wrk_ workspace environment", () =>
    Effect.gen(function* () {
      expect(
        yield* run(sandboxRef, 'try { await fetch("quati:///api/info") } catch (error) { return error.message }'),
      ).toContain("quati:// URLs are unavailable in this environment.")
    }),
  )
})
