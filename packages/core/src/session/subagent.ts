export * as Subagent from "./subagent.js"

import { Effect, Schema } from "effect"
import { Agent } from "../agent.js"
import { Config } from "../config.js"
import { Flag } from "../flag.js"
import { Job } from "../job.js"
import { Model } from "../model.js"
import { Permission } from "../permission.js"
import { Session } from "../session.js"
import type { Tool } from "../tool.js"
import type { SessionSchema } from "./schema.js"
import { SubagentAutonomy } from "./subagent-autonomy.js"
import { SubagentDepth } from "./subagent-depth.js"
import { SubagentJob } from "./subagent-job.js"

/** A failure preparing, creating or starting a subagent child, with a message the model can act on. */
export class Failure extends Schema.TaggedError<Failure>()("Subagent.Failure", {
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

export type Deps = {
  readonly sessions: Session.Interface
  readonly agents: Agent.Interface
  readonly config: Config.Interface
  readonly permission: Permission.Interface
  readonly models: Model.Interface
  readonly jobs: Job.Interface
  readonly subagents: SubagentJob.Interface
  readonly flags: Pick<Flag.Interface, "current">
}

type Invocation = Pick<Tool.Context, "sessionID" | "agent" | "messageID" | "id">

export type Prepared = {
  readonly parent: SessionSchema.Info
  readonly agent: Agent.Info
  /** For a new child, the model it starts with; for an existing one, the override to apply, or undefined to keep it. */
  readonly model: Model.Ref | undefined
  readonly existing: SessionSchema.Info | undefined
}

const inheritedModel = (parent: SessionSchema.Info) =>
  parent.model?.variant === "persistent"
    ? Model.Ref.make({ id: parent.model.id, providerID: parent.model.providerID })
    : parent.model

/**
 * Validates depth, role, permission and model for a subagent call and switches an existing child to the requested
 * role and model. The single preparation step behind Code Mode agent() and the direct subagent tool.
 */
export const prepare = Effect.fn("Subagent.prepare")(function* (
  deps: Deps,
  input: {
    readonly sessionID: SessionSchema.ID
    readonly agent?: string
    readonly model?: string
    readonly defaultAgent?: string
    readonly existing?: SessionSchema.ID
    readonly invocation: Invocation
  },
): Effect.fn.Return<Prepared, Failure> {
  // Autonomy wraps every subagent path, including background children, continuation and workers.
  if ((yield* SubagentAutonomy.current(deps.config, deps.flags)) === "off")
    return yield* new Failure({ message: 'Subagents are disabled by configuration (subagents.autonomy = "off").' })
  const parent = yield* deps.sessions.get(input.sessionID).pipe(
    Effect.mapError((error) => new Failure({ message: `Parent session not found: ${input.sessionID}`, cause: error })),
  )
  const limit = yield* SubagentDepth.reached(parent, deps.sessions, deps.config).pipe(
    Effect.mapError((error) => new Failure({ message: `Parent session not found: ${error.sessionID}`, cause: error })),
  )
  if (limit !== undefined)
    return yield* new Failure({
      message: `Subagent depth limit reached (${limit}). Increase "experimental.subagent_depth" to allow nested subagents.`,
    })
  const existing =
    input.existing === undefined
      ? undefined
      : yield* deps.sessions.get(input.existing).pipe(
          Effect.mapError(
            (error) => new Failure({ message: `Subagent session not found: ${input.existing}`, cause: error }),
          ),
        )
  if (existing !== undefined && existing.parentID !== parent.id)
    return yield* new Failure({ message: `Session ${existing.id} is not a child of the current session` })
  const agentID = input.agent ?? existing?.agent ?? input.defaultAgent
  if (agentID === undefined) return yield* new Failure({ message: "An agent is required." })
  const agent = yield* deps.agents.resolve(agentID)
  if (agent === undefined) return yield* new Failure({ message: `Unknown agent: ${agentID}` })
  if (agent.mode === "primary") return yield* new Failure({ message: `Agent ${agent.id} cannot run as a subagent` })
  yield* deps.permission
    .assert({
      action: "subagent",
      resources: [agent.id],
      save: [agent.id],
      ...Permission.invocation(input.invocation),
    })
    .pipe(
      Effect.mapError(
        (error) =>
          new Failure({
            // Keep the user's feedback or policy reason when the permission system supplied one.
            message:
              error instanceof Permission.BlockedError
                ? error.message
                : error instanceof Permission.CorrectedError
                  ? error.feedback
                  : `Subagent denied: ${agent.id}`,
            cause: error,
          }),
      ),
    )
  const override =
    input.model === undefined
      ? undefined
      : yield* Model.resolveRef(deps.models, input.model).pipe(
          Effect.mapError((error) => new Failure({ message: error.reason, cause: error })),
        )
  if (existing === undefined) {
    return { parent, agent, model: override ?? agent.model ?? inheritedModel(parent), existing: undefined }
  }
  // Continuing with a different agent switches the child, mirroring create semantics: an explicit model wins over
  // the agent's configured model, which wins over the child's current model.
  const switched = existing.agent !== agent.id
  const model = override ?? (switched ? agent.model : undefined)
  if (switched || model !== undefined)
    yield* Effect.all([
      switched ? deps.sessions.switchAgent({ sessionID: existing.id, agent: agent.id }) : Effect.void,
      model === undefined ? Effect.void : deps.sessions.switchModel({ sessionID: existing.id, model }),
    ]).pipe(
      Effect.mapError(
        (error) => new Failure({ message: `Failed to switch subagent session: ${existing.id}`, cause: error }),
      ),
    )
  return { parent, agent, model, existing }
})

/** Creates a child session under `parent`, inheriting its permissions and metadata unless given. */
export const createChild = Effect.fn("Subagent.create")(function* (
  deps: Deps,
  input: {
    readonly parent: SessionSchema.Info
    readonly agent: Agent.Info
    readonly model?: Model.Ref
    readonly title?: string
    readonly id?: SessionSchema.ID
    readonly metadata?: SessionSchema.Metadata
    readonly permissions?: Permission.Ruleset
  },
): Effect.fn.Return<SessionSchema.Info, Failure> {
  return yield* deps.sessions
    .create({
      ...(input.id === undefined ? {} : { id: input.id }),
      parentID: input.parent.id,
      ...(input.title === undefined ? {} : { title: input.title }),
      agent: input.agent.id,
      ...(input.model === undefined ? {} : { model: input.model }),
      ...(input.metadata === undefined ? {} : { metadata: input.metadata }),
      ...(input.permissions === undefined ? {} : { permissions: input.permissions }),
    })
    .pipe(
      Effect.mapError(
        (error) =>
          new Failure({
            message:
              error._tag === "Session.FolderNotFoundError"
                ? error.message
                : `Parent session not found: ${input.parent.id}`,
            cause: error,
          }),
      ),
    )
})

/** Admits the child's prompt and starts the subagent job that reports its final message to the parent. */
export const startBackground = Effect.fn("Subagent.startBackground")(function* (
  deps: Deps,
  input: {
    readonly parent: SessionSchema.Info
    readonly child: SessionSchema.Info
    readonly agent: Agent.Info
    readonly prompt: string
    readonly description: string
  },
): Effect.fn.Return<void, Failure> {
  // A child that is not draining yet must be admitted without waking: the job's resume owns the start, so the
  // period cannot run before its boundary is registered.
  const running =
    (yield* deps.sessions.active).has(input.child.id) ||
    (yield* deps.jobs.get(input.child.id))?.status === "running"
  yield* deps.sessions
    .prompt({
      sessionID: input.child.id,
      text: input.prompt,
      ...(running ? {} : { resume: false }),
    })
    .pipe(
      Effect.mapError(
        (error) => new Failure({ message: `Failed to prompt subagent: ${input.child.id}`, cause: error }),
      ),
    )
  yield* deps.subagents.start({
    kind: "subagent",
    parentSessionID: input.parent.id,
    childSessionID: input.child.id,
    agent: input.agent.name,
    description: input.description,
  })
})
