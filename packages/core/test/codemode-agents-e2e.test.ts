import { SubagentTool } from "@quati/core/tool/plugin/subagent"
import { describe, expect } from "bun:test"
import path from "path"
import { AI, AIError, StreamEvent, SystemPart } from "@quati/ai/effect"
import type { LLMRequest } from "@quati/ai/effect"
import { ChatCompletions } from "@quati/ai/apis"
import { TestLLM } from "@quati/ai/testing"
import { Agent } from "@quati/core/agent"
import { App } from "@quati/core/app"
import { Bus } from "@quati/core/bus"
import { CodeModeAgents } from "@quati/core/codemode/agents"
import { CodeModeRepl } from "@quati/core/codemode/repl"
import { Config } from "@quati/core/config"
import { Database } from "@quati/core/database/database"
import { AppNodeBuilder } from "@quati/core/effect/app-node-builder"
import { LayerNodePlatform } from "@quati/core/effect/app-node-platform"
import { Environment } from "@quati/core/environment/index"
import { FileAccess } from "@quati/core/file-access"
import { Flag } from "@quati/core/flag"
import { Job } from "@quati/core/job"
import { KV } from "@quati/core/kv"
import { Location } from "@quati/core/location"
import { LocationServiceMap } from "@quati/core/location-service-map"
import { Model } from "@quati/core/model"
import { Permission } from "@quati/core/permission"
import { Plugin } from "@quati/core/plugin"
import { PluginHooks } from "@quati/core/plugin/hooks"
import { PluginSupervisor } from "@quati/core/plugin/supervisor"
import { Provider } from "@quati/core/provider"
import { AbsolutePath } from "@quati/core/schema"
import { Session } from "@quati/core/session"
import { NotFoundError as SessionNotFoundError } from "@quati/core/session/error"
import { SessionSchema } from "@quati/core/session/schema"
import { SessionContext } from "@quati/core/session/context"
import { SessionExecution } from "@quati/core/session/execution"
import { SessionMessage } from "@quati/core/session/message"
import { SessionRestart } from "@quati/core/session/execution/restart"
import { SessionRunnerModel } from "@quati/core/session/runner/model"
import { SessionStore } from "@quati/core/session/store"
import { SubagentJob } from "@quati/core/session/subagent-job"
import { ContextIndex } from "@quati/core/context-index/service"
import { Skill } from "@quati/core/skill"
import { Tool } from "@quati/core/tool"
import { CodeModeAgentsPlugin } from "@quati/core/tool/plugin/codemode-agents"
import { SkillTool } from "@quati/core/tool/plugin/skill"
import { FSUtil } from "@quati/util/fs-util"
import { VideoID } from "@quati/schema/generate"
import { CallID } from "@quati/schema/tool"
import { makeLocationNode } from "@quati/util/effect/app-node"
import { LayerNode } from "@quati/util/effect/layer-node"
import { Global } from "@quati/util/global"
import { Cause, Context, Deferred, Effect, Exit, Fiber, Layer, Option, Queue, Ref, Result, Schema, Stream } from "effect"
import { tempGlobalLayer } from "./fixture/global"
import { offlineModels } from "./fixture/models"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"
import { noToolCalls, registerToolPlugin } from "./lib/tool"
import { languageModel } from "../../ai/test/lib/model"

const e2e = testEffect(Layer.empty)

const pluginSupervisor = (
  captured: Ref.Ref<CodeModeAgents.Implementation | undefined>,
  lazySkills = false,
  capturedSkills?: Ref.Ref<Skill.Interface | undefined>,
) =>
  makeLocationNode({
    name: "test/codemode-agents-plugins",
    layer: Layer.effectDiscard(
      Effect.gen(function* () {
        const hooks = yield* PluginHooks.Service
        const registry = yield* CodeModeAgents.Service
        yield* registerToolPlugin(
          SubagentTool.Plugin,
          {
            permission: {
              hook: (name, callback) => hooks.register("permission", name, callback),
              list: () => Effect.die("unused permission.list"),
              get: () => Effect.die("unused permission.get"),
              reply: () => Effect.die("unused permission.reply"),
              assert: () => Effect.die("unused permission.assert"),
            },
          },
          (name, callback) => hooks.register("tool", name, callback),
        )
        yield* registerToolPlugin(CodeModeAgentsPlugin.Plugin, {
          session: { hook: (name, callback, options) => hooks.register("session", name, callback, options) },
        })
        if (lazySkills)
          yield* registerToolPlugin(SkillTool.Plugin, {
            session: { hook: (name, callback, options) => hooks.register("session", name, callback, options) },
          })
        // Kept for tests that drive the registered implementation directly.
        yield* Ref.set(captured, yield* registry.current)
        if (capturedSkills) yield* Ref.set(capturedSkills, yield* Skill.Service)
      }),
    ),
    deps: [
      Agent.node,
      CodeModeAgents.node,
      CodeModeRepl.node,
      Config.node,
      ContextIndex.node,
      Database.node,
      Environment.node,
      FileAccess.node,
      FSUtil.node,
      Flag.node,
      Job.node,
      Location.node,
      Model.node,
      Permission.node,
      PluginHooks.node,
      Session.node,
      SessionContext.node,
      LayerNodePlatform.aiClient,
      Skill.node,
      Bus.node,
      SessionStore.node,
      SubagentJob.node,
      Tool.node,
    ],
  })

const nodes = LayerNode.group([
  Database.node,
  Bus.node,
  Job.node,
  Session.node,
  SessionExecution.node,
  SessionRestart.node,
  LocationServiceMap.node,
  SessionStore.node,
  Skill.node,
  KV.node,
])

// Each agent gets a model named after it, so a responder can answer the parent and its children apart.
const modelLayer = Layer.succeed(
  SessionRunnerModel.Service,
  SessionRunnerModel.Service.of({
    select: (session) => Effect.fail(new SessionRunnerModel.ModelNotSelectedError({ sessionID: session.id })),
    resolve: (_session, _available, request) =>
      Effect.succeed(
        SessionRunnerModel.resolved(
          languageModel({
            id: request.agent,
            provider: "test",
            api: ChatCompletions.with({ baseURL: "https://api.openai.com/v1", metadataKey: "openai" }),
          }),
          {
            capabilities: { tools: true, input: ["text"], output: ["text"] },
            cost: [],
            limit: { context: 200_000, output: 32_000 },
          },
        ),
      ),
  }),
)

type Response = TestLLM.Response

const script = (responses: Record<string, ReadonlyArray<Response>>) => {
  const queues = new Map(Object.entries(responses).map(([agent, queue]) => [agent, [...queue]]))
  return (request: { readonly model: { readonly id: string } }) =>
    queues.get(request.model.id)?.shift() ?? TestLLM.text("unexpected request", "unexpected")
}

const harness = Effect.fnUntraced(function* (
  options?:
    | number
    | {
        readonly depth?: number
        readonly join?: boolean
        readonly fullCodemode?: boolean
        readonly lazySkills?: boolean
        readonly denySkills?: boolean
        readonly denySkillIDs?: ReadonlyArray<string>
        readonly codeModeAgents?: boolean
        readonly autonomy?: "off" | "on-request" | "auto" | "always"
        readonly maxConcurrent?: number
        readonly limitFlag?: boolean
      },
) {
  const opts = typeof options === "number" ? { depth: options } : (options ?? {})
  const dir = yield* tmpdirScoped()
  yield* Effect.promise(() =>
    Bun.write(
      path.join(dir.path, "quati.json"),
      JSON.stringify({
        experimental: {
          codemode_agents: opts.codeModeAgents !== false,
          subagent_depth: opts.depth,
          ...(opts.join === true ? { subagent_join: true } : {}),
          ...(opts.fullCodemode === undefined ? {} : { full_codemode: opts.fullCodemode }),
          ...(opts.lazySkills === true ? { skill_lazy: true } : {}),
          ...(opts.autonomy === undefined ? {} : { subagent_autonomy: true }),
          ...(opts.maxConcurrent === undefined ? {} : { subagent_limit: opts.limitFlag !== false }),
        },
        ...(opts.autonomy === undefined && opts.maxConcurrent === undefined
          ? {}
          : {
              subagents: {
                ...(opts.autonomy === undefined ? {} : { autonomy: opts.autonomy }),
                ...(opts.maxConcurrent === undefined ? {} : { max_concurrent: opts.maxConcurrent }),
              },
            }),
      }),
    ),
  )
  const location = Location.Ref.make({ directory: AbsolutePath.make(dir.path) })
  const captured = yield* Ref.make<CodeModeAgents.Implementation | undefined>(undefined)
  const captureSkill = yield* Ref.make<Skill.Interface | undefined>(undefined)
  const scope = yield* Effect.scope
  const global = yield* Layer.buildWithScope(tempGlobalLayer, scope)
  const llmContext = yield* Layer.buildWithScope(
    TestLLM.layer({ fallback: TestLLM.text("fallback", "fallback") }),
    scope,
  )
  const context = yield* Layer.buildWithScope(
    AppNodeBuilder.build(nodes, [
      Database.node.replace(Database.configured({ path: ":memory:" })),
      Global.node.replace(Layer.succeedContext(global)),
      offlineModels,
      PluginSupervisor.node.replace(pluginSupervisor(captured, opts.lazySkills, captureSkill)),
      LayerNodePlatform.aiClient.replace(Layer.succeedContext(llmContext as Context.Context<AI.Service>)),
      SessionRunnerModel.node.replace(modelLayer),
    ]),
    scope,
  )
  const locations = Context.get(context, LocationServiceMap.Service)
  yield* Plugin.Service.use((plugins) => plugins.awaitActivation).pipe(Effect.provide(locations.get(location)))
  yield* Agent.Service.use((agents) =>
    agents.transform((editor) => {
      editor.update(Agent.ID.make("build"), (agent) => {
        agent.permissions.push({ action: "*", resource: "*", effect: "allow" })
        if (opts.denySkills === true) agent.permissions.push({ action: "skill", resource: "*", effect: "deny" })
        for (const resource of opts.denySkillIDs ?? [])
          agent.permissions.push({ action: "skill", resource, effect: "deny" })
      })
      editor.update(Agent.ID.make("reviewer"), (agent) => {
        agent.mode = "subagent"
        agent.permissions.push({ action: "*", resource: "*", effect: "allow" })
      })
      editor.update(Agent.ID.make("readonly"), (agent) => {
        agent.mode = "subagent"
        agent.permissions.push({ action: "*", resource: "*", effect: "deny" })
      })
    }),
  ).pipe(Effect.provide(locations.get(location)))
  const sessions = Context.get(context, Session.Service)
  const jobs = Context.get(context, Job.Service)
  const execution = Context.get(context, SessionExecution.Service)
  const parent = yield* sessions.create({
    location,
    model: Model.Ref.make({ id: Model.ID.make("build"), providerID: Provider.ID.make("test") }),
  })
  const llm = Context.get(llmContext, TestLLM.Test)
  // Runs `code` as the parent's execute call and returns what the script returned, as the model reads it.
  const run = (code: string, responses: Record<string, ReadonlyArray<Response>>, prompt = "Run the script") =>
    Effect.gen(function* () {
      yield* llm.serve(
        script({
          ...responses,
          build: [
            TestLLM.toolCall("call-execute", "execute", { code }),
            ...(responses.build ?? []),
            TestLLM.text("done", "done"),
          ],
        }),
      )
      yield* sessions.prompt({ sessionID: parent.id, text: prompt })
      yield* sessions.wait(parent.id)
      const part = (yield* sessions.context(parent.id))
        .flatMap((message) => (message.type === "assistant" ? message.content : []))
        .findLast((item) => item.type === "tool" && item.id === "call-execute")
      if (part?.type !== "tool" || part.state.status !== "completed")
        throw new Error(`execute did not complete: ${JSON.stringify(part)}`)
      return part.state.content.flatMap((item) => (item.type === "text" ? [item.text] : [])).join("\n")
    })
  const store = Context.get(context, SessionStore.Service)
  const restart = Context.get(context, SessionRestart.Service)
  const skills = (yield* Ref.get(captureSkill))!
  const implementation = yield* Ref.get(captured)
  const bus = Context.get(context, Bus.Service)
  return { sessions, parent, llm, run, store, restart, skills, implementation, jobs, execution, locations, location, bus }
})

const toolNames = (request: LLMRequest) => request.tools.map((tool) => tool.name)
const text = (request: LLMRequest) => JSON.stringify(request.messages)

type Harness = Effect.Success<ReturnType<typeof harness>>

type BackgroundKind = "shell" | "codemode" | "image" | "video" | "subagent"

type BackgroundJob = {
  readonly id: string
  readonly sessionID: Session.ID
  readonly notificationID: SessionMessage.ID
  readonly release: Deferred.Deferred<void>
  readonly persistent: boolean
  readonly kind: BackgroundKind
  readonly command: string
}

const registerBackgroundTools = (h: Harness) =>
  Effect.gen(function* () {
    const started = yield* Queue.unbounded<BackgroundJob>()
    const ready = yield* Deferred.make<void>()
    const checkpoint = yield* Deferred.make<void>()
    let count = 0
    yield* Tool.Service.use((registry) =>
      registry.transform((editor) => {
        editor.add({
          name: "bg_job",
          description: "Starts a test background job",
          options: { codemode: false },
          input: Schema.Struct({
            kind: Schema.Literals(["shell", "codemode", "image", "video", "subagent"]),
            persistent: Schema.optionalKey(Schema.Boolean),
            command: Schema.optionalKey(Schema.String),
          }),
          execute: (input, context) =>
            Effect.gen(function* () {
              const command = input.command ?? "sleep 60"
              const persistent = input.kind === "shell" && input.persistent === true
              const nested =
                input.kind === "subagent"
                  ? yield* h.sessions.create({
                      parentID: context.sessionID,
                      title: "nested test",
                      agent: Agent.ID.make("reviewer"),
                    })
                  : undefined
              const serial = nested ? 0 : ++count
              const id =
                nested?.id ??
                (input.kind === "video"
                  ? `video_${"0".repeat(12)}${String(serial).padStart(14, "0")}`
                  : `${input.kind}_${serial}`)
              const notificationID = SessionMessage.ID.create()
              const sessionID = context.sessionID
              const recovery: Job.Recovery =
                input.kind === "shell"
                  ? {
                      kind: "shell",
                      sessionID,
                      shellID: id,
                      command,
                      ...(persistent ? { persistent: true } : {}),
                    }
                  : input.kind === "codemode"
                    ? { kind: "codemode", sessionID, jobID: id }
                    : input.kind === "image"
                      ? { kind: "image", sessionID, path: "/tmp/out.png", model: "test/image" }
                      : input.kind === "video"
                        ? { kind: "video", sessionID, path: "/tmp/out.mp4", videoID: VideoID.make(id) }
                        : {
                            kind: "subagent",
                            parentSessionID: sessionID,
                            childSessionID: nested!.id,
                            agent: "reviewer",
                            description: "nested test",
                          }
              const release = yield* Deferred.make<void>()
              yield* h.jobs.start({
                id,
                type: input.kind,
                title: command,
                metadata: { sessionID },
                notificationID,
                recovery,
                background: true,
                run: Deferred.await(release).pipe(Effect.as("done")),
              })
              Queue.offerUnsafe(started, {
                id,
                sessionID,
                notificationID,
                release,
                persistent,
                kind: input.kind,
                command,
              })
              yield* Deferred.succeed(ready, undefined).pipe(Effect.ignore)
              return { content: `Started background ${input.kind}: ${id}` }
            }).pipe(Effect.orDie),
        })
        editor.add({
          name: "wait_bg",
          description: "Waits until a background job has started",
          input: Schema.Struct({}),
          execute: () => Deferred.await(ready).pipe(Effect.as({ content: "started" }), Effect.orDie),
        })
        editor.add({
          name: "wait_checkpoint",
          description: "Waits for the test to release the checkpoint",
          input: Schema.Struct({}),
          execute: () => Deferred.await(checkpoint).pipe(Effect.as({ content: "checkpoint" }), Effect.orDie),
        })
      }),
    ).pipe(Effect.provide(h.locations.get(h.location)))
    return { started, checkpoint }
  })

const finishBackground = (h: Harness, job: BackgroundJob) =>
  Effect.gen(function* () {
    yield* Deferred.succeed(job.release, undefined)
    yield* h.jobs.wait({ id: job.id })
    yield* h.sessions.synthetic({
      id: job.notificationID,
      sessionID: job.sessionID,
      text: `Background ${job.kind} finished: ${job.command}`,
      description: job.command,
      // Shell and Code Mode notices tell open workers not to resume (the worker itself waits); image, video and
      // subagent notices resume like production.
      ...(job.kind !== "subagent" &&
      job.kind !== "image" &&
      job.kind !== "video" &&
      CodeModeAgents.isOpenWorker(job.sessionID)
        ? { resume: false }
        : {}),
      metadata: {
        source: job.kind === "subagent" ? "subagent" : job.kind === "codemode" ? "codemode" : "shell",
      },
    })
    yield* h.jobs.completeBackground(job.notificationID)
  })

const assertStillRunning = (fiber: Parameters<typeof Fiber.await>[0]) =>
  Effect.raceFirst(Fiber.await(fiber).pipe(Effect.as(true)), Effect.sleep("50 millis").pipe(Effect.as(false))).pipe(
    Effect.flatMap((early) => Effect.sync(() => expect(early).toBe(false))),
  )

const addSubagent = (h: Harness, id: string) =>
  Agent.Service.use((agents) =>
    agents.transform((editor) => {
      editor.update(Agent.ID.make(id), (agent) => {
        agent.mode = "subagent"
        agent.permissions.push({ action: "*", resource: "*", effect: "allow" })
      })
    }),
  ).pipe(Effect.provide(h.locations.get(h.location)))

const withTimeout = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.raceFirst(
    effect.pipe(Effect.map((value) => ({ done: true as const, value }))),
    Effect.sleep("2 seconds").pipe(Effect.as({ done: false as const })),
  )

const narrationThenTool = (narration: string, textID: string, callID: string, name: string, input: unknown) =>
  TestLLM.toolCalls(
    StreamEvent.textStart({ id: textID }),
    StreamEvent.textDelta({ id: textID, text: narration }),
    StreamEvent.textEnd({ id: textID }),
    StreamEvent.toolCall({ id: callID, name, input }),
  )

describe("agent()", () => {
  e2e.live("returns the value a child recorded through structured_output, after it fixed what failed the schema", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const result = yield* h.run(
        `return await agent("Find bugs in src", { agent: "reviewer", label: "bug hunt", schema: { type: "object", properties: { bugs: { type: "array", items: { type: "string" } } }, required: ["bugs"], additionalProperties: false } })`,
        {
          reviewer: [
            TestLLM.toolCall("call-bad", "structured_output", { bugs: "off by one" }),
            TestLLM.toolCall("call-good", "structured_output", { bugs: ["off by one"] }),
            TestLLM.text("Recorded", "child-done"),
          ],
        },
      )
      expect(JSON.parse(result)).toEqual({ bugs: ["off by one"] })

      const requests = yield* h.llm.requests()
      const child = requests.filter((request) => request.model.id === "reviewer")
      // Accepted structured_output ends the child's turn immediately: no 3rd model step.
      expect(child).toHaveLength(2)
      expect(child[0]?.tools.find((tool) => tool.name === "structured_output")).toMatchObject({
        inputSchema: {
          type: "object",
          properties: { bugs: { type: "array", items: { type: "string" } } },
          required: ["bugs"],
          additionalProperties: false,
        },
      })
      expect(text(child[0]!)).toContain("Find bugs in src")
      expect(text(child[1]!)).toContain("does not match the required schema")
      // Only children with a schema see the tool.
      expect(requests.filter((request) => request.model.id === "build").flatMap(toolNames)).not.toContain(
        "structured_output",
      )
      // The registered plugin is what makes the parent get the guide.
      expect(JSON.stringify(requests.find((request) => request.model.id === "build"))).toContain("llm() in Code Mode")
      const [session] = (yield* h.sessions.list({ parentID: h.parent.id })).data
      expect(session?.title).toBe("bug hunt")
      expect(session && CodeModeAgents.isClosedWorker(session.id, session.metadata)).toBe(true)
    }),
  )

  e2e.live("lets a deny-by-default subagent (like explore) call structured_output", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const result = yield* h.run(
        `return await agent("Check auth", { agent: "readonly", schema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"], additionalProperties: false } })`,
        {
          readonly: [
            TestLLM.toolCall("call-ok", "structured_output", { ok: true }),
            TestLLM.text("Done", "readonly-done"),
          ],
        },
      )
      expect(JSON.parse(result)).toEqual({ ok: true })
      const child = (yield* h.llm.requests()).filter((request) => request.model.id === "readonly")
      expect(child).toHaveLength(1)
    }),
  )

  e2e.live("offers agent() as the only subagent entry point and lists the available roles", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      yield* h.run("return 1", {})
      const parent = (yield* h.llm.requests()).find((request) => request.model.id === "build")
      expect(parent).toBeDefined()
      expect(toolNames(parent!)).toContain("execute")
      expect(toolNames(parent!)).not.toContain("subagent")
      const execute = parent!.tools.find((tool) => tool.name === "execute")
      expect(execute?.description).toContain("Available subagents (agent(prompt, { agent })):")
      expect(execute?.description).toContain("reviewer")
    }),
  )

  e2e.live("keeps the direct subagent tool when Code Mode agents are off", () =>
    Effect.gen(function* () {
      const h = yield* harness({ codeModeAgents: false })
      yield* h.run("return 1", {})
      const parent = (yield* h.llm.requests()).find((request) => request.model.id === "build")
      expect(parent).toBeDefined()
      expect(toolNames(parent!)).toContain("subagent")
      const execute = parent!.tools.find((tool) => tool.name === "execute")
      expect(execute?.description ?? "").not.toContain("Available subagents")
    }),
  )

  e2e.live("hides subagents denied by session permissions from the execute description", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      yield* h.sessions.setPermissions({
        sessionID: h.parent.id,
        permissions: [{ action: "subagent", resource: "reviewer", effect: "deny" }],
      })
      yield* h.run("return 1", {})
      const parent = (yield* h.llm.requests()).find((request) => request.model.id === "build")
      expect(parent).toBeDefined()
      const execute = parent!.tools.find((tool) => tool.name === "execute")
      expect(execute?.description ?? "").not.toContain("- reviewer:")
    }),
  )

  e2e.live("agent() with background starts a subagent job and delivers the whole report to the parent", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const report = ["# Report", "h".repeat(9000), "unique_background_report_marker", "t".repeat(9000), "End"].join(
        "\n",
      )
      const result = yield* h.run(
        'return await agent("Do the work", { agent: "reviewer", label: "background work", background: true })',
        { reviewer: [TestLLM.text(report, "report")] },
      )
      const value = JSON.parse(result)
      expect(value).toEqual({ sessionID: expect.any(String), status: "running" })
      const childID = SessionSchema.ID.make(value.sessionID)
      yield* h.execution.awaitIdle(childID)
      yield* h.execution.awaitIdle(h.parent.id)
      const reports = (yield* h.sessions.messages({ sessionID: h.parent.id })).flatMap((message) =>
        message.type === "synthetic" && message.text.includes('<background-result kind="subagent"') ? [message] : [],
      )
      expect(reports).toHaveLength(1)
      expect(reports[0]?.text).toContain(report)
      expect(reports[0]?.text).toContain("unique_background_report_marker")

      const followUp = yield* h.run(
        `return await agent("Follow up", { agent: "reviewer", sessionID: ${JSON.stringify(value.sessionID)} })`,
        { reviewer: [TestLLM.text("follow-up answer", "follow")] },
      )
      expect(followUp).toBe("follow-up answer")
      const children = (yield* h.sessions.list({ parentID: h.parent.id })).data
      expect(children.map((child) => child.id)).toEqual([childID])
    }),
  )

  e2e.live("agent() with background keeps its child running when the script aborts", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const implementation = h.implementation
      if (implementation === undefined) throw new Error("agent() is not registered")
      const execution: Parameters<CodeModeAgents.Implementation["llm"]>[1] = {
        sessionID: h.parent.id,
        agent: Agent.ID.make("build"),
        messageID: SessionMessage.ID.make("msg_background_cancel"),
        id: CallID.make("call_background_cancel"),
        progress: () => Effect.void,
        tool: noToolCalls,
        signal: new AbortController().signal,
      }
      const started = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      yield* h.llm.push(
        Stream.fromEffect(Deferred.succeed(started, undefined).pipe(Effect.andThen(Deferred.await(release)))).pipe(
          Stream.flatMap(() => Stream.fromIterable(TestLLM.text("background answer", "bg-answer"))),
        ),
      )
      const input = { prompt: "Work in the background", agent: "reviewer", background: true }
      const data = yield* implementation.agent.start(input, execution)
      const childID = Session.ID.make(data.childSessionID)
      yield* Deferred.await(started)
      yield* implementation.agent.cancel(data, execution)
      const child = yield* h.sessions.get(childID)
      expect((yield* h.sessions.active).has(childID)).toBe(true)
      expect(CodeModeAgents.isClosedWorker(childID, child.metadata)).toBe(false)
      yield* Deferred.succeed(release, undefined)
      yield* h.execution.awaitIdle(childID)
      yield* h.execution.awaitIdle(h.parent.id)
      const reports = (yield* h.sessions.messages({ sessionID: h.parent.id })).flatMap((message) =>
        message.type === "synthetic" && message.text.includes('<background-result kind="subagent"') ? [message] : [],
      )
      expect(reports).toHaveLength(1)
      expect(reports[0]?.text).toContain("background answer")
    }),
  )

  e2e.live("agent() rejects background together with schema", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const message = yield* h.run(
        'return await agent("x", { agent: "reviewer", background: true, schema: { type: "string" } }).then(() => "ok", (error) => error.message)',
        {},
      )
      expect(message).toContain("background cannot use schema")
    }),
  )

  e2e.live("agent.start({ sessionID }) reopens a closed worker and keeps its history", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const first = yield* h.run(
        'const w = await agent.start({ agent: "reviewer", label: "reuse" }); const answer = await w.ask("First"); const id = w.id; await w.close(); return { id, answer }',
        { reviewer: [TestLLM.text("one", "one")] },
      )
      const parsed = JSON.parse(first)
      expect(parsed.answer).toBe("one")
      const second = yield* h.run(
        `const w = await agent.start({ agent: "reviewer", sessionID: ${JSON.stringify(parsed.id)} }); try { return await w.ask("Second") } finally { await w.close() }`,
        { reviewer: [TestLLM.text("two", "two")] },
      )
      expect(second).toBe("two")
      const children = (yield* h.sessions.list({ parentID: h.parent.id })).data
      expect(children).toHaveLength(1)
      const requests = (yield* h.llm.requests()).filter((request) => request.model.id === "reviewer")
      expect(JSON.stringify(requests.at(-1)?.messages)).toContain("First")
    }),
  )

  e2e.live("releases a durable agent() child on restart when no script resumes to wait on it", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      // A durable child and an older marker written before durable agent() both have nobody left to resume them.
      const durableID = Session.ID.create()
      const legacyID = Session.ID.create()
      yield* h.sessions.create({
        id: durableID,
        parentID: h.parent.id,
        title: "orphan",
        agent: Agent.ID.make("reviewer"),
        metadata: { [CodeModeAgents.METADATA_KEY]: { childID: durableID, structured: false, kind: "agent" } },
      })
      yield* h.sessions.create({
        id: legacyID,
        parentID: h.parent.id,
        title: "legacy orphan",
        agent: Agent.ID.make("reviewer"),
        metadata: { [CodeModeAgents.METADATA_KEY]: { childID: legacyID, structured: false } },
      })
      yield* h.store.claim(durableID)
      yield* h.store.claim(legacyID)
      expect(yield* h.store.listSuspended()).toEqual(expect.arrayContaining([durableID, legacyID]))

      yield* h.restart.resumeSuspendedSessions
      expect(yield* h.store.listSuspended()).not.toContain(durableID)
      expect(yield* h.store.listSuspended()).not.toContain(legacyID)
      for (const id of [durableID, legacyID]) {
        const session = yield* h.sessions.get(id)
        expect(CodeModeAgents.isClosedWorker(id, session.metadata)).toBe(true)
      }
      expect(yield* h.llm.requests()).toHaveLength(0)
    }),
  )

  e2e.live("without a schema returns the child's final text; calls started together all finish", () =>
    Effect.gen(function* () {
      const h = yield* harness(1)
      const result = yield* h.run(
        `return await Promise.all([1, 2].map((n) => agent("Say hi " + n, { agent: "reviewer" })))`,
        {
          reviewer: [TestLLM.text("hi", "child-1"), TestLLM.text("hi", "child-2")],
        },
      )
      expect(JSON.parse(result)).toEqual(["hi", "hi"])
      // Children at the depth limit only get the llm() guide.
      const requests = yield* h.llm.requests()
      const parent = requests.find((request) => request.model.id === "build")!
      const child = requests.find((request) => request.model.id === "reviewer")!
      expect(toolNames(parent)).toContain("execute")
      expect(toolNames(parent)).not.toContain("subagent")
      expect(toolNames(child)).not.toContain("subagent")
      expect(JSON.stringify(parent.system)).toContain("await agent(")
      expect(JSON.stringify(child.system)).toContain("## llm() in Code Mode")
      expect(JSON.stringify(child.system)).not.toContain("await agent(")
    }),
  )

  e2e.live("queues subagents past the per-parent concurrency limit", () =>
    Effect.gen(function* () {
      const h = yield* harness({ maxConcurrent: 1 })
      const started = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const runFiber = yield* Effect.forkChild(
        h.run(
          `return await Promise.all([agent("A", { agent: "reviewer" }), agent("B", { agent: "reviewer" })])`,
          {
            reviewer: [
              Stream.fromEffect(
                Deferred.succeed(started, undefined).pipe(Effect.andThen(Deferred.await(release))),
              ).pipe(Stream.flatMap(() => Stream.fromIterable(TestLLM.text("one", "one")))),
              TestLLM.text("two", "two"),
            ],
          },
        ),
      )
      yield* Deferred.await(started)
      // Both calls started together; the second child must wait for the first to release its slot.
      yield* Effect.sleep("50 millis")
      expect((yield* h.llm.requests()).filter((request) => request.model.id === "reviewer")).toHaveLength(1)
      yield* Deferred.succeed(release, undefined)
      expect(JSON.parse(yield* Fiber.join(runFiber)).sort()).toEqual(["one", "two"])
      expect((yield* h.llm.requests()).filter((request) => request.model.id === "reviewer")).toHaveLength(2)
    }),
  )

  e2e.live("a child moved to another directory still shares its parent's concurrency limit", () =>
    Effect.gen(function* () {
      const h = yield* harness({ maxConcurrent: 1 })
      const other = yield* tmpdirScoped()
      yield* Effect.promise(() =>
        Bun.write(path.join(other.path, "quati.json"), JSON.stringify({ subagents: { max_concurrent: 4 } })),
      )
      const create = () =>
        h.sessions.create({
          parentID: h.parent.id,
          agent: Agent.ID.make("reviewer"),
          model: Model.Ref.make({ id: Model.ID.make("build"), providerID: Provider.ID.make("test") }),
        })
      const first = yield* create()
      const moved = yield* create()
      yield* h.sessions.move({ sessionID: moved.id, directory: AbsolutePath.make(other.path) })
      yield* h.execution.awaitIdle(moved.id)
      const started = yield* Queue.unbounded<void>()
      const release = yield* Deferred.make<void>()
      const held = Stream.fromEffect(
        Queue.offer(started, undefined).pipe(Effect.andThen(Deferred.await(release))),
      ).pipe(Stream.flatMap(() => Stream.fromIterable(TestLLM.text("done", "done"))))
      yield* h.llm.push(held, held)
      yield* h.sessions.prompt({ sessionID: first.id, text: "go" })
      yield* Queue.take(started)
      yield* h.sessions.prompt({ sessionID: moved.id, text: "go" })
      expect(yield* Queue.take(started).pipe(Effect.timeoutOption("1 second"))).toEqual(Option.none())
      yield* Deferred.succeed(release, undefined)
      yield* Queue.take(started)
    }),
  )

  e2e.live("runs every subagent at once and describes no limit while subagent_limit is off", () =>
    Effect.gen(function* () {
      const h = yield* harness({ maxConcurrent: 1, limitFlag: false })
      const started = yield* Queue.unbounded<void>()
      const release = yield* Deferred.make<void>()
      const held = Stream.fromEffect(
        Queue.offer(started, undefined).pipe(Effect.andThen(Deferred.await(release))),
      ).pipe(Stream.flatMap(() => Stream.fromIterable(TestLLM.text("done", "done"))))
      const fiber = yield* Effect.forkChild(
        h.run(`return await Promise.all([agent("A", { agent: "reviewer" }), agent("B", { agent: "reviewer" })])`, {
          reviewer: [held, held],
        }),
      )
      yield* Queue.takeN(started, 2)
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(fiber)
      const parent = (yield* h.llm.requests()).find((request) => request.model.id === "build")
      expect(parent?.tools.find((tool) => tool.name === "execute")?.description).not.toContain("run at once")
    }),
  )

  e2e.live("blocks agent(), background and continuation and hides subagents when autonomy is off, keeping llm()", () =>
    Effect.gen(function* () {
      const h = yield* harness({ autonomy: "off" })
      const message = yield* h.run(
        `return await agent("Say hi", { agent: "reviewer" }).then(() => "no error", (error) => error.message)`,
        {},
      )
      expect(message).toContain('Subagents are disabled by configuration (subagents.autonomy = "off").')
      const startMessage = yield* h.run(
        `return await agent.start({ agent: "reviewer" }).then(() => "no error", (error) => error.message)`,
        {},
      )
      expect(startMessage).toContain('Subagents are disabled by configuration (subagents.autonomy = "off").')
      const backgroundMessage = yield* h.run(
        `return await agent("Say hi", { agent: "reviewer", background: true }).then(() => "no error", (error) => error.message)`,
        {},
      )
      expect(backgroundMessage).toContain('Subagents are disabled by configuration (subagents.autonomy = "off").')
      const child = yield* h.sessions.create({
        parentID: h.parent.id,
        title: "existing",
        agent: Agent.ID.make("reviewer"),
      })
      const continueMessage = yield* h.run(
        `return await agent("Again", { agent: "reviewer", sessionID: ${JSON.stringify(child.id)} }).then(() => "no error", (error) => error.message)`,
        {},
      )
      expect(continueMessage).toContain('Subagents are disabled by configuration (subagents.autonomy = "off").')
      expect((yield* h.sessions.list({ parentID: h.parent.id })).data.map((item) => item.id)).toEqual([child.id])
      const parent = (yield* h.llm.requests()).find((request) => request.model.id === "build")!
      expect(toolNames(parent)).not.toContain("subagent")
      expect(parent.tools.find((tool) => tool.name === "execute")?.description ?? "").not.toContain(
        "Available subagents",
      )
      expect(JSON.stringify(parent.system)).toContain("## llm() in Code Mode")
      expect(JSON.stringify(parent.system)).not.toContain("await agent(")
    }),
  )

  e2e.live("on-request asks permission before agent() when the user did not request delegation", () =>
    Effect.gen(function* () {
      const h = yield* harness({ autonomy: "on-request" })
      const asked = yield* Deferred.make<Permission.Request>()
      const unsubscribe = yield* h.bus.listen((event) =>
        event.type === Permission.Event.Asked.type
          ? Deferred.succeed(asked, event.data as Permission.Request).pipe(Effect.asVoid)
          : Effect.void,
      )
      yield* Effect.addFinalizer(() => unsubscribe)
      const fiber = yield* h
        .run(`return await agent("Say hi", { agent: "reviewer" })`, {
          reviewer: [TestLLM.text("hi", "child-1")],
        })
        .pipe(Effect.forkChild)
      const request = yield* Deferred.await(asked)
      expect(request).toMatchObject({ action: "subagent", resources: ["reviewer"] })
      expect(request.message).toContain("Subagents are on request")
      const permission = yield* Permission.Service.pipe(Effect.provide(h.locations.get(h.location)))
      yield* permission.reply({ requestID: request.id, reply: "once" })
      expect(yield* Fiber.join(fiber)).toBe("hi")
    }),
  )

  e2e.live("on-request asks permission before a background agent() and its continuation", () =>
    Effect.gen(function* () {
      const h = yield* harness({ autonomy: "on-request" })
      const asked = yield* Deferred.make<Permission.Request>()
      const unsubscribe = yield* h.bus.listen((event) =>
        event.type === Permission.Event.Asked.type
          ? Deferred.succeed(asked, event.data as Permission.Request).pipe(Effect.asVoid)
          : Effect.void,
      )
      yield* Effect.addFinalizer(() => unsubscribe)
      const fiber = yield* h
        .run(
          `return await agent("Work in the background", { agent: "reviewer", background: true }).then(() => "ok", (error) => String(error.message ?? error))`,
          { reviewer: [TestLLM.text("background answer", "bg-1")] },
        )
        .pipe(Effect.forkChild)
      const request = yield* Deferred.await(asked)
      expect(request).toMatchObject({ action: "subagent", resources: ["reviewer"] })
      const permission = yield* Permission.Service.pipe(Effect.provide(h.locations.get(h.location)))
      yield* permission.reply({ requestID: request.id, reply: "reject", message: "Do it yourself" })
      expect(yield* Fiber.join(fiber)).toContain("Do it yourself")
      expect((yield* h.sessions.list({ parentID: h.parent.id })).data).toHaveLength(0)
    }),
  )

  e2e.live("on-request allows agent() without asking when the user asked for subagents", () =>
    Effect.gen(function* () {
      const h = yield* harness({ autonomy: "on-request" })
      const asked = yield* Ref.make(0)
      const unsubscribe = yield* h.bus.listen((event) =>
        event.type === Permission.Event.Asked.type ? Ref.update(asked, (count) => count + 1) : Effect.void,
      )
      yield* Effect.addFinalizer(() => unsubscribe)
      const value = yield* h.run(
        `return await agent("Say hi", { agent: "reviewer" })`,
        { reviewer: [TestLLM.text("hi", "child-1")] },
        "Use subagents to review this change",
      )
      expect(value).toBe("hi")
      expect(yield* Ref.get(asked)).toBe(0)
      const parent = (yield* h.llm.requests()).find((request) => request.model.id === "build")!
      expect(JSON.stringify(parent.system)).toContain("Only start a subagent when the user explicitly asks")
    }),
  )

  e2e.live("on-request rejects agent() with the user's feedback", () =>
    Effect.gen(function* () {
      const h = yield* harness({ autonomy: "on-request" })
      const asked = yield* Deferred.make<Permission.Request>()
      const unsubscribe = yield* h.bus.listen((event) =>
        event.type === Permission.Event.Asked.type
          ? Deferred.succeed(asked, event.data as Permission.Request).pipe(Effect.asVoid)
          : Effect.void,
      )
      yield* Effect.addFinalizer(() => unsubscribe)
      const fiber = yield* h
        .run(
          `return await agent("Say hi", { agent: "reviewer" }).then(() => "ok", (error) => String(error.message ?? error))`,
          { reviewer: [TestLLM.text("hi", "child-1")] },
        )
        .pipe(Effect.forkChild)
      const request = yield* Deferred.await(asked)
      const permission = yield* Permission.Service.pipe(Effect.provide(h.locations.get(h.location)))
      yield* permission.reply({ requestID: request.id, reply: "reject", message: "Do it yourself" })
      expect(yield* Fiber.join(fiber)).toContain("Do it yourself")
      expect((yield* h.sessions.list({ parentID: h.parent.id })).data).toHaveLength(0)
    }),
  )

  e2e.live("always and auto keep agent() working without a permission ask", () =>
    Effect.gen(function* () {
      for (const autonomy of ["auto", "always"] as const) {
        const h = yield* harness({ autonomy })
        const value = yield* h.run(
          `return await agent("Say hi", { agent: "reviewer" })`,
          { reviewer: [TestLLM.text("hi", `child-${autonomy}`)] },
        )
        expect(value).toBe("hi")
        const parent = (yield* h.llm.requests()).find((request) => request.model.id === "build")!
        const system = JSON.stringify(parent.system)
        expect(system.includes("Default to delegating")).toBe(autonomy === "always")
        expect(system).not.toContain("Only start a subagent when the user explicitly asks")
      }
    }),
  )

  e2e.live("retries the task after the schema reminder still misses when retries remain", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const result = yield* h.run(
        `return await agent("Find bugs", { agent: "reviewer", retries: 1, schema: { type: "object", properties: { bugs: { type: "array", items: { type: "string" } } }, required: ["bugs"], additionalProperties: false } })`,
        {
          reviewer: [
            TestLLM.text("I forgot", "miss-1"),
            TestLLM.text("Still forgot", "miss-2"),
            TestLLM.toolCall("call-good", "structured_output", { bugs: ["off by one"] }),
          ],
        },
      )
      expect(JSON.parse(result)).toEqual({ bugs: ["off by one"] })
    }),
  )

  e2e.live("fails with the reminder turn's error and the child session", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const message = yield* h.run(
        `return await agent("Find bugs", { agent: "reviewer", schema: { type: "object", properties: { bugs: { type: "array", items: { type: "string" } } }, required: ["bugs"], additionalProperties: false } }).then(() => "no error", (error) => error.message)`,
        {
          reviewer: [
            TestLLM.text("I forgot", "miss-1"),
            TestLLM.failAfter(new AIError({ reason: new AIError.InvalidRequest({ message: "provider exploded" }) })),
          ],
        },
      )
      const [child] = (yield* h.sessions.list({ parentID: h.parent.id })).data
      expect(message).toBe(`provider exploded (session ${child!.id})`)
    }),
  )

  e2e.live("does not repeat the schema reminder when wait re-enters after it already ran", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const implementation = h.implementation
      if (implementation === undefined) throw new Error("agent() is not registered")
      const execution: Parameters<CodeModeAgents.Implementation["llm"]>[1] = {
        sessionID: h.parent.id,
        agent: Agent.ID.make("build"),
        messageID: SessionMessage.ID.make("msg_reminder_resume"),
        id: CallID.make("call_reminder_resume"),
        progress: () => Effect.void,
        tool: noToolCalls,
        signal: new AbortController().signal,
      }
      const output = CodeModeAgents.output({
        type: "object",
        properties: { bugs: { type: "array", items: { type: "string" } } },
        required: ["bugs"],
        additionalProperties: false,
      })
      if (Result.isFailure(output)) throw new Error(output.failure)
      const input = { prompt: "Find bugs", agent: "reviewer", output: output.success }
      yield* h.llm.push(TestLLM.text("I forgot", "miss-1"), TestLLM.text("Still forgot", "miss-2"))
      const data = yield* implementation.agent.start(input, execution)
      const childID = Session.ID.make(data.childSessionID)
      const reminder = `You ended without calling ${CodeModeAgents.OUTPUT_TOOL}. Call it now with your result, and do nothing else.`

      // The task and its one reminder both answer in text, so this attempt ends with the schema miss.
      const first = yield* Effect.flip(implementation.agent.wait(data, input, execution))
      expect(first.message).toContain("finished without returning a result")

      // A resumed wait re-enters attempt() with the reminder already the latest user turn. It must not send it again.
      const second = yield* Effect.flip(implementation.agent.wait(data, input, execution))
      expect(second.message).toContain("finished without returning a result")
      const reminders = (yield* h.sessions.messages({ sessionID: childID, type: "user" })).filter(
        (message) => message.type === "user" && message.text === reminder,
      )
      expect(reminders).toHaveLength(1)
    }),
  )

  e2e.live("shares one retry budget between schema misses and errors", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const result = yield* h.run(
        `return await agent("Find bugs", { agent: "reviewer", retries: 1, schema: { type: "object", properties: { bugs: { type: "array", items: { type: "string" } } }, required: ["bugs"], additionalProperties: false } })`,
        {
          reviewer: [
            TestLLM.text("I forgot", "miss-1"),
            TestLLM.text("Still forgot", "miss-2"),
            TestLLM.failAfter(new AIError({ reason: new AIError.InvalidRequest({ message: "provider exploded" }) })),
            TestLLM.text("should not run", "extra"),
          ],
        },
      )
      // The schema miss spent the only retry, so the error on the second attempt is final.
      expect(result).toContain("provider exploded")
      const calls = (yield* h.llm.requests()).filter((request) => request.model.id === "reviewer")
      // First attempt, its schema reminder, and the one retry: no third attempt.
      expect(calls).toHaveLength(3)
    }),
  )

  e2e.live("retries a failed child in the same session when retries remain", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const result = yield* h.run(`return await agent("Say hi", { agent: "reviewer", retries: 1 })`, {
        reviewer: [
          TestLLM.failAfter(new AIError({ reason: new AIError.InvalidRequest({ message: "provider exploded" }) })),
          TestLLM.text("hi", "child-retry"),
        ],
      })
      expect(result).toBe("hi")
      const [child] = (yield* h.sessions.list({ parentID: h.parent.id })).data
      const messages = yield* h.sessions.messages({ sessionID: child!.id, type: "assistant" })
      // The failed attempt and the successful retry share one child session.
      expect(messages).toHaveLength(2)
      expect(messages.some((message) => message.type === "assistant" && message.error !== undefined)).toBe(true)
      expect(CodeModeAgents.isClosedWorker(child!.id, child!.metadata)).toBe(true)
    }),
  )

  e2e.live("leaves the child open when wait is interrupted (suspend), closes on finish and cancel", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const implementation = h.implementation
      if (implementation === undefined) throw new Error("agent() is not registered")
      const execution: Parameters<CodeModeAgents.Implementation["llm"]>[1] = {
        sessionID: h.parent.id,
        agent: Agent.ID.make("build"),
        messageID: SessionMessage.ID.make("msg_suspend_close"),
        id: CallID.make("call_suspend_close"),
        progress: () => Effect.void,
        tool: noToolCalls,
        signal: new AbortController().signal,
      }

      // 1. Interrupting wait (as suspend does) must not close or interrupt the child; resuming wait completes and closes it.
      const started = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      yield* h.llm.push(
        Stream.fromEffect(Deferred.succeed(started, undefined).pipe(Effect.andThen(Deferred.await(release)))).pipe(
          Stream.flatMap(() => Stream.fromIterable(TestLLM.text("resumed answer", "resumed-1"))),
        ),
      )
      const input = { prompt: "Work across suspend", agent: "reviewer" }
      const data = yield* implementation.agent.start(input, execution)
      const childID = Session.ID.make(data.childSessionID)
      yield* Deferred.await(started)

      const waitFiber = yield* Effect.forkChild(implementation.agent.wait(data, input, execution))
      yield* Fiber.interrupt(waitFiber)
      const mid = yield* h.sessions.get(childID)
      expect(CodeModeAgents.isClosedWorker(childID, mid.metadata)).toBe(false)
      expect((yield* h.sessions.active).has(childID)).toBe(true)

      yield* Deferred.succeed(release, undefined)
      const answer = yield* implementation.agent.wait(data, input, execution)
      expect(answer).toBe("resumed answer")
      const done = yield* h.sessions.get(childID)
      expect(CodeModeAgents.isClosedWorker(childID, done.metadata)).toBe(true)

      // 2. Real abort calls cancel(), which stops the child, cancels its jobs, and marks it durably closed.
      const abortStarted = yield* Deferred.make<void>()
      yield* h.llm.push(Stream.fromEffect(Deferred.succeed(abortStarted, undefined).pipe(Effect.andThen(Effect.never))))
      const aborted = yield* implementation.agent.start({ prompt: "Hang forever", agent: "reviewer" }, execution)
      const abortedID = Session.ID.make(aborted.childSessionID)
      yield* Deferred.await(abortStarted)
      yield* h.jobs.start({
        id: "sh_agent_abort",
        type: "shell",
        recovery: { kind: "shell", sessionID: abortedID, shellID: "sh_agent_abort", command: "sleep 60" },
        background: true,
        run: Effect.never,
      })

      yield* implementation.agent.cancel(aborted, execution)
      expect((yield* h.sessions.active).has(abortedID)).toBe(false)
      expect(yield* h.jobs.backgroundJobs).toEqual([])
      const closed = yield* h.sessions.get(abortedID)
      expect(CodeModeAgents.isClosedWorker(abortedID, closed.metadata)).toBe(true)
    }),
  )

  e2e.live("fails only this call when something else interrupts its child", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const implementation = h.implementation
      if (implementation === undefined) throw new Error("agent() is not registered")
      const execution: Parameters<CodeModeAgents.Implementation["llm"]>[1] = {
        sessionID: h.parent.id,
        agent: Agent.ID.make("build"),
        messageID: SessionMessage.ID.make("msg_child_interrupted"),
        id: CallID.make("call_child_interrupted"),
        progress: () => Effect.void,
        tool: noToolCalls,
        signal: new AbortController().signal,
      }
      const started = yield* Deferred.make<void>()
      yield* h.llm.push(Stream.fromEffect(Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never))))
      const input = { prompt: "Hang until interrupted", agent: "reviewer", retries: 1 }
      const data = yield* implementation.agent.start(input, execution)
      yield* Deferred.await(started)

      // Interrupting the child (as quati.session.interrupt does) must reject this agent() call, not interrupt the
      // wait and with it the Code Mode run and every sibling lane.
      const waitFiber = yield* Effect.forkChild(implementation.agent.wait(data, input, execution))
      // Let the wait join the child's run first.
      yield* Effect.sleep("50 millis")
      yield* h.sessions.interrupt(Session.ID.make(data.childSessionID))
      const exit = yield* Fiber.await(waitFiber)
      expect(Exit.isFailure(exit) && !Cause.hasInterrupts(exit.cause)).toBe(true)
      if (Exit.isFailure(exit)) expect(Cause.squash(exit.cause)).toBeInstanceOf(CodeModeAgents.CallError)
      // The interrupt is not a failed attempt: retries must not prompt the child to start the task again.
      const prompts = yield* h.sessions.messages({ sessionID: Session.ID.make(data.childSessionID), type: "user" })
      expect(prompts).toHaveLength(1)
    }),
  )
})

describe("llm()", () => {
  e2e.live("keeps provider routing and usage without running session prompt hooks", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const hooks = yield* PluginHooks.Service.pipe(Effect.provide(h.locations.get(h.location)))
      yield* hooks.register("session", "generate", (event) =>
        Effect.sync(() => {
          event.system.push(SystemPart.make("Session instructions"))
        }),
      )
      yield* hooks.register("session", "model.request", (event) =>
        Effect.sync(() => {
          if (event.kind === "generate") event.headers["x-test-provider"] = "routed"
        }),
      )
      const result = yield* h.run(
        `return [await llm("Save crashes.", { system: "Classify the issue." }), await llm("Say ok")]`,
        { build: [TestLLM.textWithUsage("bug", "classification", 42), TestLLM.text("ok", "plain")] },
      )
      expect(JSON.parse(result)).toEqual(["bug", "ok"])
      const calls = (yield* h.llm.requests()).filter((req) => req.http?.headers?.["x-test-provider"] === "routed")
      expect(calls).toHaveLength(2)
      expect(calls[0]?.system.map((part) => part.text)).toEqual(["Classify the issue."])
      expect(calls[1]?.system).toEqual([])
      const ids = calls.map((call) => call.http?.headers?.["x-quati-session"])
      expect(ids).not.toContain(h.parent.id)
      expect(ids[0]).not.toBe(ids[1])
      for (const call of calls) {
        expect(call.messages).toHaveLength(1)
        expect(call.tools).toEqual([])
        expect(call.affinity).toBeUndefined()
        expect(call.http?.headers?.["User-Agent"]).toBe(App.useragent(App.make()))
        expect(call.http?.headers?.["x-quati-project"]).toBe(h.parent.projectID)
        expect(call.http?.headers?.["x-quati-client"]).toBe("quati")
        expect(call.http?.headers?.["x-quati-session-id"]).toBeUndefined()
        expect(call.http?.headers?.["x-quati-session"]).toStartWith("ses_")
      }
      expect((yield* h.sessions.get(h.parent.id)).tokens.input).toBe(42)
    }),
  )

  e2e.live("asks again with the schema problems until the answer fits, with no session history", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const result = yield* h.run(
        `return await llm("Classify: the app crashes on save", { system: "Classify the issue.", schema: { type: "object", properties: { kind: { enum: ["bug", "feature"] } }, required: ["kind"], additionalProperties: false } })`,
        {
          build: [
            TestLLM.toolCall("call-1", "respond", { kind: "crash" }),
            TestLLM.toolCall("call-2", "respond", { kind: "bug" }),
          ],
        },
      )
      expect(JSON.parse(result)).toEqual({ kind: "bug" })
      const calls = (yield* h.llm.requests()).filter((request) => toolNames(request).includes("respond"))
      expect(calls).toHaveLength(2)
      for (const call of calls) expect(call.system.map((part) => part.text)).toEqual(["Classify the issue."])
      expect(calls[0]?.messages).toHaveLength(1)
      expect(text(calls[0]!)).not.toContain("Run the script")
      expect(text(calls[1]!)).toContain("did not match the required schema")
    }),
  )

  // Every request bills 10 input tokens, so the session's total counts the requests and shows failures are recorded.
  for (const { name, response, message, requests } of [
    { name: "an empty reply", response: { reason: "stop" }, message: "returned an empty response", requests: 3 },
    { name: "a filtered reply", response: { reason: "content-filter" }, message: "content filter", requests: 1 },
    { name: "a truncated reply", response: { reason: "length" }, message: "output token limit", requests: 1 },
  ] as const)
    e2e.live(`llm() throws on ${name} after ${requests} request(s) with retries: 2`, () =>
      Effect.gen(function* () {
        const h = yield* harness()
        const reply = TestLLM.complete({ ...response, usage: { inputTokens: 10, nonCachedInputTokens: 10 } })
        const result = yield* h.run(
          `try { return await llm("Say ok", { retries: 2 }) } catch (error) { return "threw: " + error.message }`,
          { build: Array.from({ length: requests }, () => reply) },
        )
        expect(result).toContain("threw: ")
        expect(result).toContain(message)
        expect((yield* h.sessions.get(h.parent.id)).tokens.input).toBe(requests * 10)
      }),
    )
  e2e.live("falls back to toolChoice auto when a provider rejects named tool_choice", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const result = yield* h.run(
        `return await llm("Say ok", { schema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] } })`,
        {
          build: [
            TestLLM.failAfter(
              new AIError({
                reason: new AIError.InvalidRequest({ message: "Only tool_choice: auto is supported by this gateway" }),
              }),
            ),
            TestLLM.toolCall("call-auto", "respond", { ok: true }),
          ],
        },
      )
      expect(JSON.parse(result)).toEqual({ ok: true })
      const calls = (yield* h.llm.requests()).filter((request) => toolNames(request).includes("respond"))
      expect(calls).toHaveLength(2)
      expect(calls[0]?.toolChoice?.type).toBe("tool")
      expect(calls[1]?.toolChoice?.type).toBe("auto")
    }),
  )
})

describe("agent.start() worker handles", () => {
  e2e.live("runs FIFO ask() turns with isolated per-turn schema, wait permission, and zero parent reports", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const result = yield* h.run(
        [
          `const w = await agent.start({ agent: "reviewer", label: "multi-turn" })`,
          `const schema = { type: "object", properties: { n: { type: "integer" } }, required: ["n"], additionalProperties: false }`,
          `const [first, second, third] = await Promise.all([w.ask("Turn 1", { schema }), w.ask("Turn 2"), w.ask("Turn 3", { schema })])`,
          `await w.close()`,
          `return { id: w.id, first, second, third }`,
        ].join("\n"),
        {
          reviewer: [
            TestLLM.toolCall("call-t1", "structured_output", { n: 1 }),
            TestLLM.text("Turn 2 reply", "turn-2"),
            TestLLM.text("Forgot tool", "turn-3-text"),
            TestLLM.toolCall("call-t3", "structured_output", { n: 3 }),
          ],
        },
      )
      const parsed = JSON.parse(result)
      expect(parsed).toMatchObject({ first: { n: 1 }, second: "Turn 2 reply", third: { n: 3 } })

      const child = (yield* h.llm.requests()).filter((request) => request.model.id === "reviewer")
      expect(child).toHaveLength(4)
      expect(toolNames(child[0]!)).toContain("structured_output")
      expect(toolNames(child[1]!)).not.toContain("structured_output")
      expect(text(child[1]!)).toContain("Turn 1")
      expect(text(child[1]!)).toContain("Turn 2")
      expect(toolNames(child[2]!)).toContain("structured_output")
      expect(text(child[3]!)).toContain("You ended without calling structured_output")

      const workerSession = yield* h.sessions.get(Session.ID.make(parsed.id))
      expect(workerSession.permissions).toContainEqual({ action: "structured_output", resource: "*", effect: "allow" })
      expect((yield* h.sessions.messages({ sessionID: h.parent.id })).filter((m) => m.type === "synthetic")).toEqual([])
      const executePart = (yield* h.sessions.context(h.parent.id))
        .flatMap((message) => (message.type === "assistant" ? message.content : []))
        .find((item) => item.type === "tool" && item.id === "call-execute")
      expect(
        executePart?.type === "tool" && executePart.state.status === "completed" && executePart.state.metadata,
      ).toMatchObject({
        toolCalls: [{ tool: "agent.start", status: "completed", input: { label: "multi-turn", agent: "reviewer" } }],
      })
    }),
  )

  e2e.live("w.stop() cancels an active turn and queued asks while keeping the handle open", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const turnStarted = yield* Deferred.make<void>()
      yield* Tool.Service.use((registry) =>
        registry.transform((editor) => {
          editor.add({
            name: "wait_turn_started",
            description: "Test latch",
            input: Schema.Struct({}),
            execute: () => Deferred.await(turnStarted).pipe(Effect.as({ content: "started" })),
          })
        }),
      ).pipe(Effect.provide(h.locations.get(h.location)))

      const parsed = JSON.parse(
        yield* h.run(
          [
            `const w = await agent.start({ agent: "reviewer" })`,
            `const first = w.ask("Slow").then(() => "ok", (e) => e.message)`,
            `const second = w.ask("Queued").then(() => "ok", (e) => e.message)`,
            `await tools.wait_turn_started({})`,
            `await w.stop()`,
            `return { first: await first, second: await second, after: await w.ask("Fresh") }`,
          ].join("\n"),
          {
            reviewer: [
              Stream.fromEffect(Deferred.succeed(turnStarted, undefined).pipe(Effect.andThen(Effect.never))),
              TestLLM.text("Recovered reply", "after-stop"),
            ],
          },
        ),
      )
      expect(parsed.first).toContain("was stopped")
      expect(parsed.second).toContain("was stopped")
      expect(parsed.after).toBe("Recovered reply")
    }),
  )

  e2e.live("w.jobs() lists running jobs and script exit auto-closes handle, jobs, and descendants quietly", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const grandchildID = Session.ID.create()
      const grandchildStarted = yield* Deferred.make<void>()
      yield* Tool.Service.use((registry) =>
        registry.transform((editor) => {
          editor.add({
            name: "seed_worker_work",
            description: "Seeds worker background work",
            input: Schema.Struct({ workerID: Schema.String }),
            execute: (input) =>
              Effect.gen(function* () {
                const workerID = Session.ID.make(input.workerID)
                yield* h.jobs.start({
                  id: "sh_worker_bg",
                  type: "shell",
                  title: "sleep 60",
                  recovery: { kind: "shell", sessionID: workerID, shellID: "sh_worker_bg", command: "sleep 60" },
                  background: true,
                  run: Effect.never,
                })
                yield* h.jobs.start({
                  id: "cm_worker_bg",
                  type: "codemode",
                  title: "Code Mode script",
                  recovery: { kind: "codemode", sessionID: workerID, jobID: "cm_worker_bg" },
                  background: true,
                  run: Effect.never,
                })
                yield* h.sessions.create({
                  id: grandchildID,
                  parentID: workerID,
                  title: "grandchild",
                  agent: Agent.ID.make("reviewer"),
                })
                yield* h.sessions.prompt({ sessionID: grandchildID, text: "Work forever", resume: false })
                yield* h.jobs.start({
                  id: grandchildID,
                  type: "subagent",
                  recovery: {
                    kind: "subagent",
                    parentSessionID: workerID,
                    childSessionID: grandchildID,
                    agent: "reviewer",
                    description: "grandchild",
                  },
                  background: true,
                  run: h.execution.resume(grandchildID).pipe(Effect.as("")),
                })
                yield* Deferred.await(grandchildStarted)
                return { content: "seeded" }
              }).pipe(Effect.orDie),
          })
        }),
      ).pipe(Effect.provide(h.locations.get(h.location)))

      const parsed = JSON.parse(
        yield* h.run(
          `const w = await agent.start({ agent: "reviewer" })\nawait tools.seed_worker_work({ workerID: w.id })\nreturn { id: w.id, jobs: await w.jobs() }`,
          {
            reviewer: [
              Stream.fromEffect(Deferred.succeed(grandchildStarted, undefined).pipe(Effect.andThen(Effect.never))),
            ],
          },
        ),
      )
      const workerID = Session.ID.make(parsed.id)
      expect(parsed.jobs).toEqual([
        {
          id: "sh_worker_bg",
          kind: "shell",
          title: "sleep 60",
          command: "sleep 60",
          status: "running",
          startedAt: expect.any(Number),
        },
        {
          id: "cm_worker_bg",
          kind: "codemode",
          title: "Code Mode script",
          status: "running",
          startedAt: expect.any(Number),
        },
      ])
      expect(yield* h.jobs.backgroundJobs).toEqual([])
      expect(yield* h.jobs.pendingBackground).toEqual([])
      expect((yield* h.sessions.active).has(workerID)).toBe(false)
      expect((yield* h.sessions.active).has(grandchildID)).toBe(false)
      expect((yield* h.sessions.messages({ sessionID: h.parent.id })).filter((m) => m.type === "synthetic")).toEqual([])
      expect((yield* h.sessions.messages({ sessionID: workerID })).filter((m) => m.type === "synthetic")).toEqual([])
    }),
  )

  e2e.live("persists closed: true to reject turns while allowing unclosed markers from another process", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const workerID = Session.ID.make(
        yield* h.run(`const w = await agent.start({ agent: "reviewer" })\nawait w.ask("hi")\nreturn w.id`, {
          reviewer: [TestLLM.text("hello", "w-reply")],
        }),
      )
      const closed = yield* h.sessions.get(workerID)
      expect(CodeModeAgents.sessionMarker(workerID, closed.metadata)).toEqual({
        childID: workerID,
        kind: "worker",
        structured: false,
        closed: true,
      })

      const tag = (effect: Effect.Effect<unknown, { readonly _tag: string }>) =>
        effect.pipe(
          Effect.flip,
          Effect.map((error) => error._tag),
        )
      expect(
        yield* Effect.all([
          tag(h.sessions.prompt({ sessionID: workerID, text: "late" })),
          tag(h.sessions.resume(workerID)),
          tag(h.sessions.compact({ sessionID: workerID })),
          tag(h.sessions.shell({ sessionID: workerID, command: "echo hi" })),
          tag(h.sessions.skill({ sessionID: workerID, skill: Skill.ID.make("codemode-agents") })),
        ]),
      ).toEqual([
        "Session.ClosedError",
        "Session.ClosedError",
        "Session.ClosedError",
        "Session.ClosedError",
        "Session.ClosedError",
      ])
      expect((yield* h.sessions.messages({ sessionID: workerID })).length).toBeGreaterThan(0)
      yield* h.sessions.rename({ sessionID: workerID, title: "inspected" })
      yield* h.sessions.remove(workerID)

      // Unclosed marker not in this process's openWorkers (historical child or worker owned by another process).
      const foreignWorkerID = Session.ID.create()
      yield* h.sessions.create({
        id: foreignWorkerID,
        parentID: h.parent.id,
        title: "foreign-or-historical",
        agent: Agent.ID.make("reviewer"),
        metadata: { [CodeModeAgents.METADATA_KEY]: { childID: foreignWorkerID, structured: false } },
      })
      yield* h.sessions.prompt({ sessionID: foreignWorkerID, text: "still allowed", resume: false })
      expect((yield* h.sessions.inbox(foreignWorkerID)).length).toBe(1)
    }),
  )

  e2e.live("cleans up orphaned unclosed workers and descendants on restart and marks them durably closed", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const deadWorkerID = Session.ID.create()
      const grandchildID = Session.ID.create()
      yield* h.sessions.create({
        id: deadWorkerID,
        parentID: h.parent.id,
        title: "dead worker",
        agent: Agent.ID.make("reviewer"),
        metadata: { [CodeModeAgents.METADATA_KEY]: { childID: deadWorkerID, structured: false } },
      })
      yield* h.sessions.create({
        id: grandchildID,
        parentID: deadWorkerID,
        title: "orphan grandchild",
        agent: Agent.ID.make("reviewer"),
      })
      yield* h.store.claim(deadWorkerID)
      yield* h.store.claim(grandchildID)
      yield* h.jobs.start({
        id: "sh_orphan",
        type: "shell",
        recovery: { kind: "shell", sessionID: deadWorkerID, shellID: "sh_orphan", command: "sleep 60" },
        background: true,
        run: Effect.never,
      })
      yield* h.jobs.start({
        id: "cm_orphan",
        type: "codemode",
        recovery: { kind: "codemode", sessionID: deadWorkerID, jobID: "cm_orphan" },
        background: true,
        run: Effect.never,
      })
      yield* h.jobs.start({
        id: grandchildID,
        type: "subagent",
        recovery: {
          kind: "subagent",
          parentSessionID: deadWorkerID,
          childSessionID: grandchildID,
          agent: "reviewer",
          description: "orphan grandchild",
        },
        background: true,
        run: Effect.never,
      })

      yield* h.restart.resumeSuspendedSessions

      expect(yield* h.store.listSuspended()).toEqual([])
      expect(yield* h.jobs.pendingBackground).toEqual([])
      expect(yield* h.llm.requests()).toHaveLength(0)
      expect(yield* h.sessions.inbox(h.parent.id)).toEqual([])
      expect(yield* h.sessions.inbox(deadWorkerID)).toEqual([])
      const updated = yield* h.sessions.get(deadWorkerID)
      expect(CodeModeAgents.isClosedWorker(deadWorkerID, updated.metadata)).toBe(true)
      const promptError = yield* h.sessions.prompt({ sessionID: deadWorkerID, text: "after restart" }).pipe(Effect.flip)
      expect(promptError._tag).toBe("Session.ClosedError")
    }),
  )

  e2e.live("rejects structured_output inside execute or nested context.tool.call", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const tools = yield* Tool.Service.use((s) => Effect.succeed(s)).pipe(Effect.provide(h.locations.get(h.location)))
      yield* tools.transform((ed) =>
        ed.add({
          name: "proxy_out",
          description: "Proxy",
          input: Schema.Struct({}),
          execute: (_, ctx) => ctx.tool.call(CodeModeAgents.OUTPUT_TOOL, { ok: true }),
        }),
      )
      const snap = yield* tools.snapshot(undefined, { mode: { full: false, agents: true } })
      const code = `return [await tools.structured_output({ ok: true }).catch((e) => e.message), await tools.proxy_out({}).catch((e) => e.message)]`
      const res = yield* snap.execute({
        sessionID: h.parent.id,
        agent: Agent.ID.make("build"),
        messageID: SessionMessage.ID.make("msg_so"),
        call: { type: "tool-call", id: "call-so", name: "execute", input: { code } },
      })
      const msg = "structured_output must be called directly, not inside execute."
      expect(JSON.parse((res.output as { output: string }).output)).toEqual([msg, msg])
    }),
  )
})

describe("subagent_join", () => {
  for (const kind of ["shell", "codemode", "image", "video", "subagent"] as const) {
    e2e.live(`agent() joins owned ${kind} work and returns every turn's final message`, () =>
      Effect.gen(function* () {
        const h = yield* harness({ join: true, fullCodemode: false })
        const bg = yield* registerBackgroundTools(h)
        const runFiber = yield* Effect.forkChild(
          h.run(`return await agent("Do work", { agent: "reviewer" })`, {
            reviewer: [
              TestLLM.toolCall("call-bg", "bg_job", { kind }),
              TestLLM.text("Turn 1 done", "turn-1"),
              TestLLM.text("Turn 2 done", "turn-2"),
            ],
          }),
        )
        const job = yield* Queue.take(bg.started)
        yield* h.sessions.wait(job.sessionID)
        yield* assertStillRunning(runFiber)
        yield* finishBackground(h, job)
        expect(yield* Fiber.join(runFiber)).toBe("Turn 1 done\n\nTurn 2 done")
      }),
    )
  }

  e2e.live("agent() does not join a persistent shell and stops it on close", () =>
    Effect.gen(function* () {
      const h = yield* harness({ join: true, fullCodemode: false })
      const bg = yield* registerBackgroundTools(h)
      const result = yield* h.run(`return await agent("Start server", { agent: "reviewer" })`, {
        reviewer: [
          TestLLM.toolCall("call-bg", "bg_job", { kind: "shell", persistent: true }),
          TestLLM.text("Server running", "server-running"),
        ],
      })
      expect(result).toBe("Server running")
      const job = yield* Queue.take(bg.started)
      expect(job.persistent).toBe(true)
      expect(yield* Deferred.isDone(job.release)).toBe(false)
      expect(yield* h.jobs.backgroundJobs).toEqual([])
    }),
  )

  e2e.live("agent() joins before checking structured_output or sending the reminder", () =>
    Effect.gen(function* () {
      const h = yield* harness({ join: true, fullCodemode: false })
      const bg = yield* registerBackgroundTools(h)
      const runFiber = yield* Effect.forkChild(
        h.run(
          `return await agent("Find bugs", { agent: "reviewer", schema: { type: "object", properties: { bugs: { type: "array", items: { type: "string" } } }, required: ["bugs"], additionalProperties: false } })`,
          {
            reviewer: [
              TestLLM.toolCall("call-bg", "bg_job", { kind: "shell" }),
              TestLLM.text("Working on it", "working"),
              TestLLM.toolCall("call-out", "structured_output", { bugs: ["off by one"] }),
            ],
          },
        ),
      )
      const job = yield* Queue.take(bg.started)
      yield* h.sessions.wait(job.sessionID)
      yield* assertStillRunning(runFiber)
      const before = yield* h.llm.requests()
      expect(before.some((request) => text(request).includes("You ended without calling structured_output"))).toBe(
        false,
      )
      yield* finishBackground(h, job)
      expect(JSON.parse(yield* Fiber.join(runFiber))).toEqual({ bugs: ["off by one"] })
      const after = yield* h.llm.requests()
      expect(after.some((request) => text(request).includes("You ended without calling structured_output"))).toBe(false)
    }),
  )

  for (const kind of ["shell", "codemode"] as const) {
    e2e.live(`worker.ask() drains a resume:false ${kind} notice and pins each ask's text cursor`, () =>
      Effect.gen(function* () {
        const h = yield* harness({ join: true, fullCodemode: false })
        const bg = yield* registerBackgroundTools(h)
        const runFiber = yield* Effect.forkChild(
          h.run(
            [
              `const w = await agent.start({ agent: "reviewer" })`,
              `const first = await w.ask("Start background")`,
              `const second = await w.ask("Follow up")`,
              `await w.close()`,
              `return { id: w.id, first, second }`,
            ].join("\n"),
            {
              reviewer: [
                TestLLM.toolCall("call-bg", "bg_job", { kind }),
                TestLLM.text("Worker turn 1", "worker-turn-1"),
                TestLLM.text("Worker follow-up", "worker-turn-2"),
                TestLLM.text("Worker second ask", "worker-ask-2"),
              ],
            },
          ),
        )
        const job = yield* Queue.take(bg.started)
        expect(CodeModeAgents.isOpenWorker(job.sessionID)).toBe(true)
        yield* h.sessions.wait(job.sessionID)
        yield* assertStillRunning(runFiber)
        yield* finishBackground(h, job)
        const parsed = JSON.parse(yield* Fiber.join(runFiber))
        expect(parsed.first).toBe("Worker turn 1\n\nWorker follow-up")
        expect(parsed.second).toBe("Worker second ask")
        const childRequests = (yield* h.llm.requests()).filter((request) => request.model.id === "reviewer")
        expect(text(childRequests[0]!)).toContain("Start background")
        expect(text(childRequests[0]!)).not.toContain("wait for it before finishing")
      }),
    )
  }

  e2e.live("worker.ask() joins before structured reminder and does not scold a running shell", () =>
    Effect.gen(function* () {
      const h = yield* harness({ join: true, fullCodemode: false })
      const bg = yield* registerBackgroundTools(h)
      const runFiber = yield* Effect.forkChild(
        h.run(
          [
            `const w = await agent.start({ agent: "reviewer" })`,
            `const value = await w.ask("Return n", { schema: { type: "object", properties: { n: { type: "integer" } }, required: ["n"], additionalProperties: false } })`,
            `await w.close()`,
            `return value`,
          ].join("\n"),
          {
            reviewer: [
              TestLLM.toolCall("call-bg", "bg_job", { kind: "shell" }),
              TestLLM.text("Working on it", "working"),
              TestLLM.toolCall("call-out", "structured_output", { n: 1 }),
            ],
          },
        ),
      )
      const job = yield* Queue.take(bg.started)
      yield* h.sessions.wait(job.sessionID)
      yield* assertStillRunning(runFiber)
      const before = yield* h.llm.requests()
      expect(before.some((request) => text(request).includes("You ended without calling structured_output"))).toBe(
        false,
      )
      yield* finishBackground(h, job)
      expect(JSON.parse(yield* Fiber.join(runFiber))).toEqual({ n: 1 })
      const after = yield* h.llm.requests()
      expect(after.some((request) => text(request).includes("You ended without calling structured_output"))).toBe(false)
    }),
  )

  e2e.live("worker.stop() stops leftover background work so the next ask is clean", () =>
    Effect.gen(function* () {
      const h = yield* harness({ join: true, fullCodemode: false })
      const bg = yield* registerBackgroundTools(h)
      const runFiber = yield* Effect.forkChild(
        h.run(
          [
            `const w = await agent.start({ agent: "reviewer" })`,
            `const first = w.ask("Run background").then(() => "finished", (e) => e.message)`,
            `await tools.wait_bg({})`,
            `await tools.wait_checkpoint({})`,
            `await w.stop()`,
            `const jobs = await w.jobs()`,
            `const next = await w.ask("Fresh")`,
            `await w.close()`,
            `return { first: await first, jobs, next }`,
          ].join("\n"),
          {
            reviewer: [
              TestLLM.toolCall("call-bg", "bg_job", { kind: "shell" }),
              TestLLM.text("Holding turn", "holding"),
              TestLLM.text("Fresh answer", "fresh"),
            ],
          },
        ),
      )
      const job = yield* Queue.take(bg.started)
      yield* h.sessions.wait(job.sessionID)
      yield* Deferred.succeed(bg.checkpoint, undefined)
      const parsed = JSON.parse(yield* Fiber.join(runFiber))
      expect(parsed.first).toContain("was stopped")
      expect(parsed.jobs).toEqual([])
      expect(parsed.next).toBe("Fresh answer")
      expect(yield* h.jobs.backgroundJobs).toEqual([])
    }),
  )

  e2e.live("worker.stop() stops a persistent shell left by an earlier ask", () =>
    Effect.gen(function* () {
      const h = yield* harness({ join: true, fullCodemode: false })
      yield* registerBackgroundTools(h)
      const parsed = JSON.parse(
        yield* h.run(
          [
            `const w = await agent.start({ agent: "reviewer" })`,
            `const first = await w.ask("Start persistent")`,
            `const before = (await w.jobs()).length`,
            `await w.stop()`,
            `const after = (await w.jobs()).length`,
            `const next = await w.ask("Fresh")`,
            `await w.close()`,
            `return { first, before, after, next }`,
          ].join("\n"),
          {
            reviewer: [
              TestLLM.toolCall("call-bg", "bg_job", { kind: "shell", persistent: true }),
              TestLLM.text("Persistent started", "persistent-started"),
              TestLLM.text("Fresh answer", "fresh"),
            ],
          },
        ),
      )
      expect(parsed).toEqual({ first: "Persistent started", before: 1, after: 0, next: "Fresh answer" })
      expect(yield* h.jobs.backgroundJobs).toEqual([])
    }),
  )

  for (const join of [false, true]) {
    e2e.live(`frame() wording keeps flag-off guidance and drops wait guidance with subagent_join=${join}`, () =>
      Effect.gen(function* () {
        const h = yield* harness({ join })
        yield* h.run(`return await agent("Frame check", { agent: "reviewer" })`, {
          reviewer: [TestLLM.text("ok", "frame-ok")],
        })
        const child = (yield* h.llm.requests()).find((request) => request.model.id === "reviewer")!
        const prompt = text(child)
        expect(prompt).toContain("Frame check")
        if (join) {
          expect(prompt).not.toContain("wait for it before finishing")
          expect(prompt).not.toContain("Anything still running when the worker closes is stopped")
        } else {
          expect(prompt).toContain(
            "wait for it before finishing instead of ending your turn early. Anything still running when the worker closes is stopped.",
          )
        }
      }),
    )
  }

  e2e.live("agent() omits intermediate narration that shares a step with a tool call", () =>
    Effect.gen(function* () {
      const h = yield* harness({ join: true, fullCodemode: false })
      const bg = yield* registerBackgroundTools(h)
      const runFiber = yield* Effect.forkChild(
        h.run(`return await agent("Do work", { agent: "reviewer" })`, {
          reviewer: [
            narrationThenTool("Let me start a job...", "narr-1", "call-bg", "bg_job", { kind: "shell" }),
            TestLLM.text("Turn 1 done", "turn-1"),
            TestLLM.text("Turn 2 done", "turn-2"),
          ],
        }),
      )
      const job = yield* Queue.take(bg.started)
      yield* h.sessions.wait(job.sessionID)
      yield* assertStillRunning(runFiber)
      yield* finishBackground(h, job)
      const result = yield* Fiber.join(runFiber)
      expect(result).toBe("Turn 1 done\n\nTurn 2 done")
      expect(result).not.toContain("Let me start a job...")
    }),
  )

  e2e.live("agent() fails immediately when Turn 1 errors while its background job is still running", () =>
    Effect.gen(function* () {
      const h = yield* harness({ join: true, fullCodemode: false })
      const bg = yield* registerBackgroundTools(h)
      const runFiber = yield* Effect.forkChild(
        h.run(`return await agent("Do work", { agent: "reviewer" }).then(() => "no error", (error) => error.message)`, {
          reviewer: [
            TestLLM.toolCall("call-bg", "bg_job", { kind: "shell" }),
            TestLLM.failAfter(new AIError({ reason: new AIError.InvalidRequest({ message: "provider exploded" }) })),
          ],
        }),
      )
      const job = yield* Queue.take(bg.started)
      const outcome = yield* withTimeout(Fiber.await(runFiber))
      expect(outcome.done).toBe(true)
      if (!outcome.done) return
      expect(Exit.isSuccess(outcome.value)).toBe(true)
      if (Exit.isSuccess(outcome.value)) expect(outcome.value.value).toContain("provider exploded")
      expect(yield* Deferred.isDone(job.release)).toBe(false)
    }),
  )

  e2e.live("worker.ask() propagates a failed background-woken Turn 2 instead of returning Turn 1 text", () =>
    Effect.gen(function* () {
      const h = yield* harness({ join: true, fullCodemode: false })
      const bg = yield* registerBackgroundTools(h)
      const runFiber = yield* Effect.forkChild(
        h.run(
          [
            `const w = await agent.start({ agent: "reviewer" })`,
            `const first = await w.ask("Start background").then((value) => ({ ok: true, value }), (error) => ({ ok: false, message: error.message, limit: error.limit }))`,
            `await w.close()`,
            `return first`,
          ].join("\n"),
          {
            reviewer: [
              TestLLM.toolCall("call-bg", "bg_job", { kind: "image" }),
              TestLLM.text("Worker turn 1", "worker-turn-1"),
              TestLLM.failAfter(
                new AIError({ reason: new AIError.QuotaExceeded({ message: "Quota exhausted", retryAfterMs: 1_000 }) }),
              ),
            ],
          },
        ),
      )
      const job = yield* Queue.take(bg.started)
      expect(CodeModeAgents.isOpenWorker(job.sessionID)).toBe(true)
      yield* h.sessions.wait(job.sessionID)
      yield* assertStillRunning(runFiber)
      yield* finishBackground(h, job)
      const parsed = JSON.parse(yield* Fiber.join(runFiber))
      expect(parsed.ok).toBe(false)
      expect(parsed.message).toContain("Quota exhausted")
      expect(parsed.message).not.toContain("Worker turn 1")
    }),
  )

  e2e.live("agent() propagates a failed background-woken turn after the schema reminder", () =>
    Effect.gen(function* () {
      const h = yield* harness({ join: true, fullCodemode: false })
      const bg = yield* registerBackgroundTools(h)
      const schema =
        '{ type: "object", properties: { bugs: { type: "array", items: { type: "string" } } }, required: ["bugs"], additionalProperties: false }'
      const runFiber = yield* Effect.forkChild(
        h.run(
          `return await agent("Find bugs", { agent: "reviewer", schema: ${schema} }).then((value) => ({ ok: true, value }), (error) => ({ ok: false, message: error.message, limit: error.limit }))`,
          {
            reviewer: [
              TestLLM.text("I forgot", "forgot-1"),
              TestLLM.toolCall("call-bg", "bg_job", { kind: "shell" }),
              TestLLM.text("Reminder forgot", "forgot-2"),
              TestLLM.failAfter(
                new AIError({ reason: new AIError.QuotaExceeded({ message: "Quota exhausted", retryAfterMs: 1_000 }) }),
              ),
            ],
          },
        ),
      )
      const job = yield* Queue.take(bg.started)
      yield* h.sessions.wait(job.sessionID)
      yield* assertStillRunning(runFiber)
      yield* finishBackground(h, job)
      const parsed = JSON.parse(yield* Fiber.join(runFiber))
      expect(parsed.ok).toBe(false)
      expect(parsed.message).toContain("Quota exhausted")
      expect(parsed.message).not.toContain("finished without returning a result")
    }),
  )

  e2e.live("interrupting one agent() during Turn 2 rejects and closes only it while its sibling finishes", () =>
    Effect.gen(function* () {
      const h = yield* harness({ join: true, fullCodemode: false })
      const bg = yield* registerBackgroundTools(h)
      yield* addSubagent(h, "reviewerA")
      yield* addSubagent(h, "reviewerB")
      const turn2Started = yield* Deferred.make<void>()
      const runFiber = yield* Effect.forkChild(
        h.run(
          [
            `const settled = await Promise.allSettled([agent("A", { agent: "reviewerA" }), agent("B", { agent: "reviewerB" })])`,
            `return { results: settled.map((result) => result.status === "fulfilled" ? { status: result.status, value: result.value } : { status: result.status, message: result.reason.message }) }`,
          ].join("\n"),
          {
            reviewerA: [
              TestLLM.toolCall("call-bg", "bg_job", { kind: "shell" }),
              TestLLM.text("A interim", "a-interim"),
              Stream.fromEffect(Deferred.succeed(turn2Started, undefined).pipe(Effect.andThen(Effect.never))),
            ],
            reviewerB: [TestLLM.toolCall("call-wait", "wait_checkpoint", {}), TestLLM.text("B done", "b-done")],
          },
        ),
      )
      const job = yield* Queue.take(bg.started)
      const childA = job.sessionID
      yield* h.sessions.wait(childA)
      yield* finishBackground(h, job)
      const started = yield* withTimeout(Deferred.await(turn2Started))
      expect(started.done).toBe(true)
      if (!started.done) return
      yield* h.sessions.interrupt(childA)
      yield* Deferred.succeed(bg.checkpoint, undefined)
      const parsed = JSON.parse(yield* Fiber.join(runFiber))
      expect(parsed.results[0].status).toBe("rejected")
      expect(parsed.results[0].message).toContain("interrupted")
      expect(parsed.results[1]).toEqual({ status: "fulfilled", value: "B done" })
      const closedA = yield* h.sessions.get(childA)
      expect(CodeModeAgents.isClosedWorker(childA, closedA.metadata)).toBe(true)
    }),
  )

  e2e.live("retried agent() after a failed Turn 2 omits the earlier attempt's text", () =>
    Effect.gen(function* () {
      const h = yield* harness({ join: true, fullCodemode: false })
      const bg = yield* registerBackgroundTools(h)
      const runFiber = yield* Effect.forkChild(
        h.run(`return await agent("Do work", { agent: "reviewer", retries: 1 })`, {
          reviewer: [
            TestLLM.toolCall("call-bg", "bg_job", { kind: "shell" }),
            TestLLM.text("Attempt 1 interim", "attempt-1-interim"),
            TestLLM.failAfter(new AIError({ reason: new AIError.InvalidRequest({ message: "provider exploded" }) })),
            TestLLM.text("Attempt 2 answer", "attempt-2-answer"),
          ],
        }),
      )
      const job = yield* Queue.take(bg.started)
      yield* h.sessions.wait(job.sessionID)
      yield* finishBackground(h, job)
      const result = yield* Fiber.join(runFiber)
      expect(result).toBe("Attempt 2 answer")
      expect(result).not.toContain("Attempt 1 interim")
    }),
  )

  e2e.live("retried agent() after a failed Turn 2 does not reuse the earlier attempt's structured_output", () =>
    Effect.gen(function* () {
      const h = yield* harness({ join: true, fullCodemode: false })
      const bg = yield* registerBackgroundTools(h)
      const schema =
        '{ type: "object", properties: { bugs: { type: "array", items: { type: "string" } } }, required: ["bugs"], additionalProperties: false }'
      const runFiber = yield* Effect.forkChild(
        h.run(`return await agent("Find bugs", { agent: "reviewer", retries: 1, schema: ${schema} })`, {
          reviewer: [
            TestLLM.toolCall("call-bg", "bg_job", { kind: "shell" }),
            TestLLM.toolCall("call-out-1", "structured_output", { bugs: ["attempt-1"] }),
            TestLLM.failAfter(new AIError({ reason: new AIError.InvalidRequest({ message: "provider exploded" }) })),
            TestLLM.text("Attempt 2 forgot", "attempt-2-forgot"),
            TestLLM.toolCall("call-out-2", "structured_output", { bugs: ["attempt-2"] }),
          ],
        }),
      )
      const job = yield* Queue.take(bg.started)
      yield* h.sessions.wait(job.sessionID)
      yield* assertStillRunning(runFiber)
      yield* finishBackground(h, job)
      expect(JSON.parse(yield* Fiber.join(runFiber))).toEqual({ bugs: ["attempt-2"] })
      const requests = (yield* h.llm.requests()).filter((request) => request.model.id === "reviewer")
      expect(requests.some((request) => text(request).includes("You ended without calling structured_output"))).toBe(
        true,
      )
    }),
  )

  e2e.live(
    "agent() completes more than 100 background notice rounds under subagent_join",
    () =>
      Effect.gen(function* () {
        const h = yield* harness({ join: true, fullCodemode: false })
        const bg = yield* registerBackgroundTools(h)
        const rounds = 105
        const responses: Response[] = []
        for (let round = 0; round < rounds; round++) {
          responses.push(
            TestLLM.toolCall(`call-bg-${round}`, "bg_job", { kind: "shell" }),
            TestLLM.text(`round ${round}`, `round-${round}`),
          )
        }
        responses.push(TestLLM.text("final", "final"))
        const runFiber = yield* Effect.forkChild(
          h.run(`return await agent("Do work", { agent: "reviewer" })`, { reviewer: responses }),
        )
        for (let round = 0; round < rounds; round++) {
          const job = yield* Queue.take(bg.started)
          yield* h.sessions.wait(job.sessionID)
          yield* finishBackground(h, job)
        }
        const result = yield* Fiber.join(runFiber)
        expect(result).toContain("round 104")
        expect(result.endsWith("final")).toBe(true)
      }),
    60_000,
  )

  e2e.live("agent() resumes an idle descendant with a pending resume:false notice before returning", () =>
    Effect.gen(function* () {
      const h = yield* harness({ join: true, fullCodemode: false })
      yield* addSubagent(h, "descendant")
      const descendantID = yield* Ref.make<Session.ID | undefined>(undefined)
      const descendantStarted = yield* Deferred.make<void>()
      const descendantRelease = yield* Deferred.make<void>()
      yield* Tool.Service.use((registry) =>
        registry.transform((editor) => {
          editor.add({
            name: "seed_idle_descendant",
            description: "Seeds an idle descendant with a pending notice",
            options: { codemode: false },
            input: Schema.Struct({}),
            execute: (_input, context) =>
              Effect.gen(function* () {
                const childID = Session.ID.create()
                const child = yield* h.sessions.create({
                  id: childID,
                  parentID: context.sessionID,
                  title: "idle descendant",
                  agent: Agent.ID.make("descendant"),
                  metadata: { [CodeModeAgents.METADATA_KEY]: { childID, kind: "agent", structured: false } },
                })
                yield* Ref.set(descendantID, child.id)
                yield* h.sessions.synthetic({
                  sessionID: child.id,
                  text: "Pending descendant notice",
                  description: "Pending descendant notice",
                  resume: false,
                })
                return { content: "seeded" }
              }).pipe(Effect.orDie),
          })
          editor.add({
            name: "hold_descendant",
            description: "Holds the descendant turn open",
            options: { codemode: false },
            input: Schema.Struct({}),
            execute: () =>
              Effect.gen(function* () {
                yield* Deferred.succeed(descendantStarted, undefined).pipe(Effect.ignore)
                yield* Deferred.await(descendantRelease)
                return { content: "released" }
              }).pipe(Effect.orDie),
          })
        }),
      ).pipe(Effect.provide(h.locations.get(h.location)))
      const runFiber = yield* Effect.forkChild(
        h.run('return await agent("Do work", { agent: "reviewer" })', {
          reviewer: [
            TestLLM.toolCall("call-seed", "seed_idle_descendant", {}),
            TestLLM.text("child done", "child-done"),
          ],
          descendant: [
            TestLLM.toolCall("call-hold", "hold_descendant", {}),
            TestLLM.text("descendant drained", "descendant-drained"),
          ],
        }),
      )
      const started = yield* withTimeout(Deferred.await(descendantStarted))
      expect(started.done).toBe(true)
      if (!started.done) return
      yield* assertStillRunning(runFiber)
      yield* Deferred.succeed(descendantRelease, undefined)
      expect(yield* Fiber.join(runFiber)).toBe("child done")
      const id = yield* Ref.get(descendantID)
      expect(id).toBeDefined()
      if (id === undefined) return
      expect(yield* h.sessions.inbox(id)).toEqual([])
      const descendantRequests = (yield* h.llm.requests()).filter((request) => request.model.id === "descendant")
      expect(descendantRequests).toHaveLength(2)
      expect(text(descendantRequests[0]!)).toContain("Pending descendant notice")
      expect(text(descendantRequests[1]!)).toContain("released")
      const descendantMessages = yield* h.sessions.messages({ sessionID: id })
      expect(
        descendantMessages
          .filter((message) => message.type === "assistant")
          .flatMap((message) => message.content)
          .some((part) => part.type === "text" && part.text === "descendant drained"),
      ).toBe(true)
    }),
  )

  e2e.live("agent() settles without spinning when an idle descendant's resume fails before promoting its inbox", () =>
    Effect.gen(function* () {
      const h = yield* harness({ join: true, fullCodemode: false })
      yield* addSubagent(h, "descendant")
      const descendantID = yield* Ref.make<Session.ID | undefined>(undefined)
      const resumeCalls = yield* Ref.make(0)
      const originalResume = h.sessions.resume
      const mutableSessions = h.sessions as { resume: typeof h.sessions.resume }
      mutableSessions.resume = (id) =>
        Effect.gen(function* () {
          const target = yield* Ref.get(descendantID)
          if (target === undefined || id !== target) return yield* originalResume(id)
          yield* Ref.update(resumeCalls, (count) => count + 1)
          return yield* Effect.fail(new SessionNotFoundError({ sessionID: id }))
        })
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          mutableSessions.resume = originalResume
        }),
      )
      yield* Tool.Service.use((registry) =>
        registry.transform((editor) => {
          editor.add({
            name: "seed_unresumable_descendant",
            description: "Seeds an idle descendant with a pending notice whose resume fails",
            options: { codemode: false },
            input: Schema.Struct({}),
            execute: (_input, context) =>
              Effect.gen(function* () {
                const childID = Session.ID.create()
                const child = yield* h.sessions.create({
                  id: childID,
                  parentID: context.sessionID,
                  title: "unresumable descendant",
                  agent: Agent.ID.make("descendant"),
                  metadata: { [CodeModeAgents.METADATA_KEY]: { childID, kind: "agent", structured: false } },
                })
                yield* Ref.set(descendantID, child.id)
                yield* h.sessions.synthetic({
                  sessionID: child.id,
                  text: "Pending descendant notice",
                  description: "Pending descendant notice",
                  resume: false,
                })
                return { content: "seeded" }
              }).pipe(Effect.orDie),
          })
        }),
      ).pipe(Effect.provide(h.locations.get(h.location)))
      const result = yield* withTimeout(
        h.run('return await agent("Do work", { agent: "reviewer" })', {
          reviewer: [
            TestLLM.toolCall("call-seed", "seed_unresumable_descendant", {}),
            TestLLM.text("child done", "child-done"),
          ],
        }),
      )
      expect(result.done).toBe(true)
      if (!result.done) return
      expect(result.value).toBe("child done")
      const id = yield* Ref.get(descendantID)
      expect(id).toBeDefined()
      if (id === undefined) return
      expect(yield* Ref.get(resumeCalls)).toBe(1)
      expect((yield* h.llm.requests()).filter((request) => request.model.id === "descendant")).toEqual([])
    }),
  )

  e2e.live("agent() skips a stopping descendant's pending inbox and waits for an active descendant", () =>
    Effect.gen(function* () {
      const h = yield* harness({ join: true, fullCodemode: false })
      yield* addSubagent(h, "stopping")
      yield* addSubagent(h, "active")
      const stoppingID = yield* Ref.make<Session.ID | undefined>(undefined)
      const activeID = yield* Ref.make<Session.ID | undefined>(undefined)
      const activeStarted = yield* Deferred.make<void>()
      const activeRelease = yield* Deferred.make<void>()
      yield* Effect.addFinalizer(() =>
        Ref.get(stoppingID).pipe(
          Effect.map((id) => (id === undefined ? undefined : CodeModeAgents.unmarkStopping(id))),
        ),
      )
      yield* Tool.Service.use((registry) =>
        registry.transform((editor) => {
          editor.add({
            name: "seed_stopping_and_active",
            description: "Seeds a stopping inbox row and an active descendant",
            options: { codemode: false },
            input: Schema.Struct({}),
            execute: (_input, context) =>
              Effect.gen(function* () {
                const stoppingSessionID = Session.ID.create()
                const stopping = yield* h.sessions.create({
                  id: stoppingSessionID,
                  parentID: context.sessionID,
                  title: "stopping descendant",
                  agent: Agent.ID.make("stopping"),
                  metadata: {
                    [CodeModeAgents.METADATA_KEY]: { childID: stoppingSessionID, kind: "agent", structured: false },
                  },
                })
                const activeSessionID = Session.ID.create()
                const active = yield* h.sessions.create({
                  id: activeSessionID,
                  parentID: context.sessionID,
                  title: "active descendant",
                  agent: Agent.ID.make("active"),
                  metadata: {
                    [CodeModeAgents.METADATA_KEY]: { childID: activeSessionID, kind: "agent", structured: false },
                  },
                })
                yield* Ref.set(stoppingID, stopping.id)
                yield* Ref.set(activeID, active.id)
                CodeModeAgents.markStopping(stopping.id)
                yield* h.sessions.synthetic({
                  sessionID: stopping.id,
                  text: "Pending stopping notice",
                  description: "Pending stopping notice",
                  resume: false,
                })
                yield* h.sessions.prompt({ sessionID: active.id, text: "Work" })
                yield* Deferred.await(activeStarted)
                return { content: "seeded" }
              }).pipe(Effect.orDie),
          })
          editor.add({
            name: "hold_active_descendant",
            description: "Holds the active descendant turn open",
            options: { codemode: false },
            input: Schema.Struct({}),
            execute: () =>
              Effect.gen(function* () {
                yield* Deferred.succeed(activeStarted, undefined).pipe(Effect.ignore)
                yield* Deferred.await(activeRelease)
                return { content: "released" }
              }).pipe(Effect.orDie),
          })
        }),
      ).pipe(Effect.provide(h.locations.get(h.location)))
      const runFiber = yield* Effect.forkChild(
        h.run('return await agent("Do work", { agent: "reviewer" })', {
          reviewer: [
            TestLLM.toolCall("call-seed", "seed_stopping_and_active", {}),
            TestLLM.text("child done", "child-done"),
          ],
          active: [
            TestLLM.toolCall("call-hold", "hold_active_descendant", {}),
            TestLLM.text("active done", "active-done"),
          ],
        }),
      )
      const started = yield* withTimeout(Deferred.await(activeStarted))
      expect(started.done).toBe(true)
      if (!started.done) return
      yield* assertStillRunning(runFiber)
      const stopping = yield* Ref.get(stoppingID)
      expect(stopping).toBeDefined()
      if (stopping === undefined) return
      expect(yield* h.sessions.inbox(stopping)).toHaveLength(1)
      expect((yield* h.llm.requests()).filter((request) => request.model.id === "stopping")).toEqual([])
      yield* Deferred.succeed(activeRelease, undefined)
      expect(yield* Fiber.join(runFiber)).toBe("child done")
      const requests = yield* h.llm.requests()
      expect(requests.filter((request) => request.model.id === "stopping")).toEqual([])
      const activeRequests = requests.filter((request) => request.model.id === "active")
      expect(activeRequests).toHaveLength(2)
      const active = yield* Ref.get(activeID)
      expect(active).toBeDefined()
      if (active === undefined) return
      const activeMessages = yield* h.sessions.messages({ sessionID: active })
      expect(
        activeMessages
          .filter((message) => message.type === "assistant")
          .flatMap((message) => message.content)
          .some((part) => part.type === "text" && part.text === "active done"),
      ).toBe(true)
    }),
  )
})

describe("lazy skill discovery in full Code Mode", () => {
  const addSkills = (
    skills: Skill.Interface,
    entries: ReadonlyArray<{ readonly id: string; readonly name: string; readonly description: string }>,
  ) =>
    skills.transform((editor) => {
      for (const skill of entries)
        editor.add(
          Skill.Info.make({
            id: Skill.ID.make(skill.id),
            name: Skill.Name.make(skill.name),
            description: skill.description,
            path: AbsolutePath.make(`/virtual/${skill.id}/SKILL.md`),
            content: `${skill.id} guidance`,
          }),
        )
    })
  const systemOf = (request: LLMRequest) => request.system.map((part) => ("text" in part ? part.text : "")).join("\n")
  const suggestionsOf = (system: string) =>
    (system.split("Skills that may fit this new request (not loaded yet):\n")[1] ?? "")
      .split("\nLoad each that fits")[0]!
      .split("\n")
      .filter((line) => line.startsWith("- "))
  const small = [
    { id: "docs", name: "Docs", description: "Write documentation and guides for users" },
    { id: "migrations", name: "Migrations", description: "Plan database migrations safely" },
    { id: "contracts", name: "Contracts", description: "Review legal contracts" },
  ]
  const filler = Array.from({ length: 80 }, (_, index) => ({
    id: `ledger-${String(index).padStart(2, "0")}`,
    name: `Ledger ${index}`,
    description: `Ledger protocol ${index}: reconcile accounting ledgers, payroll taxes and quarterly filings`,
  }))

  e2e.live("lists a short catalogue and pins the skill tool instead of adding suggestions", () =>
    Effect.gen(function* () {
      const h = yield* harness({ fullCodemode: true, lazySkills: true })
      yield* addSkills(h.skills, small)
      const prompt = "Write documentation and plan database migrations"
      yield* h.llm.serve(() => TestLLM.text("done", "done"))
      yield* h.sessions.prompt({ sessionID: h.parent.id, text: prompt })
      yield* h.sessions.wait(h.parent.id)
      const system = systemOf((yield* h.llm.requests()).at(-1)!)
      expect(system).not.toContain("<available_skills>")
      expect(system).toContain("Available skills:")
      expect(system).toContain("docs: Write documentation and guides for users")
      expect(system).toContain("migrations: Plan database migrations safely")
      expect(system).toContain("contracts: Review legal contracts")
      expect(system.split("docs: ").length - 1).toBe(1)
      expect(system).toContain("your first tool call MUST be the skill tool")
      expect(system).toContain("This MUST be your first tool call on each new request from the user")
      // Pinned at the top of the Code Mode catalogue with its whole description.
      expect(system).toContain("Pass one of them, not both.")
      expect(system).not.toContain("Skills that may fit this new request")

      const second = yield* h.run(
        `return await Promise.all([tools.skill({ id: "docs" }), tools.skill({ id: "migrations" })])`,
        {},
      )
      expect(second).toContain("docs guidance")
      expect(second).toContain("migrations guidance")
      yield* h.sessions.prompt({ sessionID: h.parent.id, text: "Say hello without a skill" })
      yield* h.sessions.wait(h.parent.id)
      expect(systemOf((yield* h.llm.requests()).at(-1)!)).not.toContain(
        "No skill matched this new request automatically",
      )
    }),
  )

  e2e.live("uses guidance and request suggestions when the catalogue is too long to list", () =>
    Effect.gen(function* () {
      const h = yield* harness({ fullCodemode: true, lazySkills: true })
      yield* addSkills(h.skills, [...small, ...filler])
      const prompt = "Write documentation and plan database migrations"
      yield* h.llm.serve(() => TestLLM.text("done", "done"))
      yield* h.sessions.prompt({ sessionID: h.parent.id, text: prompt })
      yield* h.sessions.wait(h.parent.id)
      const system = systemOf((yield* h.llm.requests()).at(-1)!)
      expect(system).not.toContain("<available_skills>")
      expect(system).not.toContain("Available skills:")
      expect(system).not.toContain("legal contracts")
      expect(system).toContain("your first tool call MUST be the skill tool")
      expect(system).not.toContain("Do not be lazy about this")
      expect(system).toContain("This MUST be your first tool call on each new request from the user")
      expect(system).toContain("Pass one of them, not both.")
      expect(system).toContain("- docs:")
      expect(system).toContain("- migrations:")
      expect(system.split("- docs:").length - 1).toBe(1)

      const second = yield* h.run(
        `return await Promise.all([tools.skill({ id: "docs" }), tools.skill({ id: "migrations" })])`,
        {},
      )
      expect(second).toContain("docs guidance")
      expect(second).toContain("migrations guidance")
      const next = (yield* h.llm.requests()).at(-1)!
      expect(systemOf(next)).not.toContain("Skills that may fit this new request")
      yield* h.sessions.prompt({ sessionID: h.parent.id, text: "Say hello without a skill" })
      yield* h.sessions.wait(h.parent.id)
      const last = (yield* h.llm.requests()).at(-1)!
      const lastSystem = systemOf(last)
      expect(lastSystem).toContain("No skill matched this new request automatically")
      expect(lastSystem).toContain("Your first tool call on this new request MUST be the skill tool.")
      // Both matching skills are already in the conversation, so they are not suggested again.
      yield* h.sessions.prompt({ sessionID: h.parent.id, text: prompt })
      yield* h.sessions.wait(h.parent.id)
      const reloadedSystem = systemOf((yield* h.llm.requests()).at(-1)!)
      expect(reloadedSystem).not.toContain("Skills that may fit this new request")
      expect(reloadedSystem).not.toContain("No skill matched this new request automatically")
    }),
  )

  e2e.live("hides denied skills from suggestions and falls back to search when only they match", () =>
    Effect.gen(function* () {
      const h = yield* harness({ fullCodemode: true, lazySkills: true, denySkillIDs: ["docs"] })
      yield* addSkills(h.skills, [...small, ...filler])
      yield* h.llm.serve(() => TestLLM.text("done", "done"))
      yield* h.sessions.prompt({ sessionID: h.parent.id, text: "Write documentation" })
      yield* h.sessions.wait(h.parent.id)
      const system = systemOf((yield* h.llm.requests()).at(-1)!)
      expect(system).not.toContain("- docs:")
      expect(system).not.toContain("Write documentation and guides for users")
      expect(system).toContain("No skill matched this new request automatically")
      expect(system).toContain("Your first tool call on this new request MUST be the skill tool.")
    }),
  )

  e2e.live("suggests up to five matching skills", () =>
    Effect.gen(function* () {
      const h = yield* harness({ fullCodemode: true, lazySkills: true })
      yield* addSkills(h.skills, [
        ...filler,
        ...Array.from({ length: 7 }, (_, index) => ({
          id: `doc-${index}`,
          name: `Doc ${index}`,
          description: "Write documentation for API endpoints",
        })),
      ])
      yield* h.llm.serve(() => TestLLM.text("done", "done"))
      yield* h.sessions.prompt({ sessionID: h.parent.id, text: "Write documentation" })
      yield* h.sessions.wait(h.parent.id)
      expect(suggestionsOf(systemOf((yield* h.llm.requests()).at(-1)!))).toHaveLength(5)
    }),
  )
})

describe("lazy skill discovery without available skills", () => {
  e2e.live("does not add suggestion or search guidance when every skill is denied", () =>
    Effect.gen(function* () {
      const h = yield* harness({ fullCodemode: true, lazySkills: true, denySkills: true })
      yield* h.skills.transform((editor) => {
        editor.add(
          Skill.Info.make({
            id: Skill.ID.make("docs"),
            name: Skill.Name.make("Docs"),
            description: "Write documentation and guides for users",
            path: AbsolutePath.make("/virtual/docs/SKILL.md"),
            content: "docs guidance",
          }),
        )
      })
      yield* h.llm.serve(() => TestLLM.text("done", "done"))
      yield* h.sessions.prompt({ sessionID: h.parent.id, text: "Say hello without a skill" })
      yield* h.sessions.wait(h.parent.id)
      const request = (yield* h.llm.requests()).at(-1)!
      const system = request.system.map((part) => ("text" in part ? part.text : "")).join("\n")
      expect(system).not.toContain("Skills that may fit this new request")
      expect(system).not.toContain("No skill matched this new request automatically")
      expect(system).not.toContain("Available skills:")
    }),
  )
})
