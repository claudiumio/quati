export * as SubagentTool from "./subagent.js"

import { ToolFailure } from "@quati/ai/effect"
import type { Context } from "@quati/plugin/effect/plugin"
import type { SessionHooks } from "@quati/plugin/effect/session"
import { Effect, Predicate, Schema } from "effect"
import { Agent } from "../../agent.js"
import { Bus } from "../../bus.js"
import { Config } from "../../config.js"
import { Job } from "../../job.js"
import { Model } from "../../model.js"
import { Permission } from "../../permission.js"
import { Session } from "../../session.js"
import { SessionEvent } from "../../session/event.js"
import { SessionSchema } from "../../session/schema.js"
import { Subagent } from "../../session/subagent.js"
import { SubagentAutonomy } from "../../session/subagent-autonomy.js"
import { SubagentJob } from "../../session/subagent-job.js"
import { SubagentLimit } from "../../session/subagent-limit.js"
import { Flag } from "../../flag.js"

export const name = "subagent"

export const backgroundResult = (sessionID: SessionSchema.ID, join = false) => ({
  sessionID,
  status: "running" as const,
  output: [
    join
      ? `The subagent is working in the background (sessionID: ${sessionID}). You will receive a <background-result kind="subagent"> message when it goes idle.`
      : `The subagent is working in the background (sessionID: ${sessionID}). You will receive a <background-result kind="subagent"> message when it goes idle, and again after each later round of work.`,
    "DO NOT sleep, poll, proactively check on its progress, or duplicate this subagent's work.",
    "Work on non-overlapping tasks, or briefly tell the user what you launched and end your response.",
    "To send it follow-ups or change its instructions while it runs, call subagent again with this sessionID.",
  ].join("\n"),
})

export const Input = Schema.Struct({
  agent: Schema.String.annotate({
    description:
      "The type of specialized agent to use for this task. If the user asks for a subagent by a name that is not one of the available subagents, they most likely mean a model: pick a suitable agent and pass the name through the model parameter instead.",
  }),
  description: Schema.String.annotate({ description: "A short 3-5 word label for the task, displayed to the user" }),
  prompt: Schema.String.annotate({ description: "The task for the subagent to perform" }),
  model: Schema.optionalKey(Schema.String).annotate({
    description:
      'NEVER set this unless the user explicitly asks for a particular model or variant. It must be a chat model; image and decision models can\'t run subagents. The value is written as "providerID/modelID", or "providerID/modelID#variant" to include a variant. Do not guess the ID: look the model up with the models tool, filtering to your own provider first.',
  }),
  sessionID: Schema.optionalKey(SessionSchema.ID).annotate({
    description: "Send a follow-up to an existing subagent, running or finished. Omit to start a new one.",
  }),
})

export const Output = Schema.Struct({
  sessionID: SessionSchema.ID,
  status: Schema.Literal("running"),
  output: Schema.String,
})
export const description = (join = false) =>
  [
    "Spawns an agent in a child session to work on the specified task.",
    join
      ? 'Subagents always run in the background: the call returns immediately with a sessionID, and you receive a `<background-result kind="subagent">` message when the child goes idle.'
      : 'Subagents always run in the background: the call returns immediately with a sessionID, and you receive a `<background-result kind="subagent">` message each time the child goes idle, including after later work.',
    "Keep working on non-overlapping tasks, or briefly tell the user what you launched and end your response. Do not sleep, poll, or proactively check on the child's progress.",
    "New child sessions start with fresh context, so include all relevant context and instructions when you don't pass a sessionID.",
    "Pass the returned sessionID to continue that specific child conversation. A follow-up to a running child joins its current run.",
  ].join("\n")

export const Plugin = {
  id: "quati.tool.subagent",
  effect: Effect.fn("SubagentTool.Plugin")(function* (ctx: Context) {
    const sessions = yield* Session.Service
    const jobs = yield* Job.Service
    const agents = yield* Agent.Service
    const config = yield* Config.Service
    const flags = yield* Flag.Service
    const permission = yield* Permission.Service
    const models = yield* Model.Service
    const subagents = yield* SubagentJob.Service
    const bus = yield* Bus.Service
    const deps: Subagent.Deps = { sessions, agents, config, permission, models, jobs, subagents, flags }

    // Deterministic keywords cover Portuguese and English without a model call; other languages fall back to a
    // decision model when one is available, and without one (or when it fails) the user is asked instead.
    const requestCache = new Map<string, boolean>()
    const classifyRequest = Effect.fnUntraced(function* (sessionID: SessionSchema.ID, text: string) {
      const available = yield* models.available(["decision"])
      if (available.length === 0) return false
      const session = yield* sessions.get(sessionID).pipe(Effect.orElseSucceed(() => undefined))
      const providerID = session?.model?.providerID
      const model = available.find((item) => item.providerID === providerID) ?? available[0]!
      const result = yield* ctx.experimental.generate
        .decisions({
          model: Model.Ref.make({ providerID: model.providerID, id: model.id }),
          input: [{ type: "text", text }],
          questions: [SubagentAutonomy.delegationQuestion],
        })
        .pipe(
          Effect.orElseSucceed(() => undefined),
          Effect.catchDefect(() => Effect.succeed(undefined)),
        )
      if (result !== undefined)
        yield* bus.publish(SessionEvent.UsageRecorded, {
          sessionID,
          source: "generate",
          ...SubagentAutonomy.classifierUsage(result, model.cost),
        })
      return SubagentAutonomy.classifiedRequest(result)
    })
    const requested = Effect.fnUntraced(function* (sessionID: SessionSchema.ID) {
      const [latest] = yield* sessions
        .messages({ sessionID, limit: 1, order: "desc", type: "user" })
        .pipe(Effect.orElseSucceed(() => []))
      if (latest?.type !== "user") return false
      if (SubagentAutonomy.explicitlyRequested(latest.text)) return true
      const cached = requestCache.get(latest.id)
      if (cached !== undefined) return cached
      const classified = yield* classifyRequest(sessionID, latest.text)
      if (requestCache.size >= 256) requestCache.clear()
      requestCache.set(latest.id, classified)
      return classified
    })

    // On-request is enforced here, not only by prompt guidance: a delegation the user did not ask for becomes a
    // permission request (and in unattended runs a denial), while an explicit request in the latest user message
    // passes through. Every subagent path asserts the same "subagent" action in Subagent.prepare: the direct tool,
    // Code Mode agent()/agent.start(), background children and continuations.
    yield* ctx.permission.hook("evaluate", (event) =>
      Effect.gen(function* () {
        if (event.action !== "subagent" || event.effect === "deny") return
        if ((yield* SubagentAutonomy.current(config, flags)) !== "on-request") return
        if (yield* requested(event.sessionID)) return
        event.effect = "ask"
        const target = event.resources.length > 0 ? ` to ${event.resources.join(", ")}` : ""
        event.message =
          event.message ?? `Subagents are on request: the user did not ask to delegate. Allow delegation${target}?`
      }),
    )

    yield* ctx.tool
      .transform((editor) =>
        editor.add({
          name,
          options: { codemode: false },
          description: description(flags.current().subagent_join.enabled),
          input: Input,
          output: Output,
          execute: (input, context) =>
            Effect.gen(function* () {
              const fail = (error: Subagent.Failure) =>
                new ToolFailure({
                  message: error.message,
                  ...(error.cause instanceof Permission.BlockedError ||
                  error.cause instanceof Permission.CorrectedError
                    ? { error: error.cause }
                    : {}),
                })
              const prepared = yield* Subagent.prepare(deps, {
                sessionID: context.sessionID,
                agent: input.agent,
                model: input.model,
                existing: input.sessionID,
                invocation: context,
              }).pipe(Effect.mapError(fail))
              const child =
                prepared.existing ??
                (yield* Subagent.createChild(deps, {
                  parent: prepared.parent,
                  agent: prepared.agent,
                  model: prepared.model,
                  title: input.description,
                }).pipe(Effect.mapError(fail)))
              yield* context.progress({ sessionID: child.id, status: "running" })
              yield* Subagent.startBackground(deps, {
                parent: prepared.parent,
                child,
                agent: prepared.agent,
                prompt:
                  prepared.existing === undefined
                    ? ["You are a subagent spawned by another session.", input.prompt].join("\n")
                    : input.prompt,
                description: input.description,
              }).pipe(Effect.mapError(fail))
              return backgroundResult(child.id, flags.current().subagent_join.enabled)
            }).pipe(
              Effect.map((output) => ({
                output,
                content: output.output,
                metadata: { sessionID: output.sessionID, status: output.status },
              })),
            ),
        }),
      )
      .pipe(Effect.orDie)

    yield* ctx.tool.hook("execute.before", (event) =>
      Effect.sync(() => {
        if (event.tool !== name || !Predicate.isObject(event.input)) return
        if (event.input.model !== "" && event.input.sessionID !== "") return
        const input = { ...event.input }
        if (input.model === "") delete input.model
        if (input.sessionID === "") delete input.sessionID
        event.input = input
      }),
    )

    const hook = (event: SessionHooks["context"]) =>
      Effect.gen(function* () {
        const tool = event.tools[name]
        if (!tool) return
        const selected = yield* agents.resolve(event.agent)
        if (!selected) return
        const session = yield* sessions.get(event.sessionID).pipe(Effect.orElseSucceed(() => undefined))
        const available = (yield* agents.list())
          .filter(
            (agent) =>
              agent.mode !== "primary" &&
              !agent.hidden &&
              Permission.evaluate(name, agent.id, selected.permissions, session?.permissions ?? []).effect !==
                "deny",
          )
          .toSorted((a, b) => a.id.localeCompare(b.id))
        if (available.length === 0) return
        tool.description = [
          tool.description,
          "",
          `Up to ${yield* SubagentLimit.current(config)} subagents run at once per session; extra calls wait for a slot.`,
          "Available subagents:",
          ...available.map(
            (agent) =>
              `- ${agent.id}: ${agent.description ?? "This subagent should only be called when explicitly requested."}`,
          ),
        ].join("\n")
      })
    yield* ctx.session.hook("context", hook)
    yield* ctx.session.hook("compaction", hook)
    yield* ctx.session.hook("generate", hook)
  }),
}

/** A model a caller named as "providerID/modelID" or "providerID/modelID#variant", checked to be an available chat model. */
export const resolveModelRef = Effect.fn("SubagentTool.resolveModel")(function* (
  models: Model.Interface,
  input: string,
) {
  return yield* Model.resolveRef(models, input).pipe(
    Effect.mapError((error) => new ToolFailure({ message: error.reason })),
  )
})
