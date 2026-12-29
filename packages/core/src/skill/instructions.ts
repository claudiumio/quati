export * as SkillInstructions from "./instructions.js"

import { makeLocationNode } from "@quati/util/effect/app-node"
import { Context, Effect, Layer, Schema } from "effect"
import { Flag } from "../flag.js"
import type { PermissionPolicy } from "../permission/policy.js"
import { Skill } from "../skill.js"
import { Instructions } from "../instructions/index.js"
import { Token } from "../util/token.js"

const Summary = Schema.Struct({
  id: Skill.ID,
  name: Skill.Name,
  description: Schema.String,
})
type Summary = typeof Summary.Type

const userInvoked =
  "The user may also invoke a skill directly. When that happens, its instructions appear in the conversation as a <skill_content> block, the same shape the skill tool returns. A skill that is already present this way does not need to be invoked again."

const updateText = {
  replaced: "The available skills have changed. This list supersedes the previous available skills list.",
  added: "New skills are available in addition to those previously listed:",
  changed: "The following skills have changed. Each entry replaces the previously listed skill with the same ID:",
  removed: (ids: string) => `The following skill IDs are no longer available and must not be used: ${ids}.`,
}

const entries = (skills: ReadonlyArray<Summary>) =>
  skills.flatMap((skill) => [
    "  <skill>",
    `    <id>${skill.id}</id>`,
    `    <name>${skill.name}</name>`,
    `    <description>${skill.description}</description>`,
    "  </skill>",
  ])

const render = (skills: ReadonlyArray<Summary>) =>
  [
    "Skills provide specialized instructions and workflows for specific tasks, often written for this user or project.",
    "You MUST look through the skills below before you start on each new request from the user. When one fits, load it with the skill tool before you do anything else.",
    "Do not be lazy about this. Already knowing how to do the task, the task looking simple, or saving a step is never a reason to skip a skill that fits.",
    "Only small talk, a follow-up that continues the same work, and a skill already loaded in this conversation need no new look.",
    userInvoked,
    ...(skills.some((skill) => skill.id.includes(":")) ? [Skill.sharedNames] : []),
    ...(skills.length === 0
      ? ["No skills are currently available."]
      : ["<available_skills>", ...entries(skills), "</available_skills>"]),
  ].join("\n")

const update = Instructions.listUpdate<Summary>({
  key: (skill) => skill.id,
  changed: (before, after) => before.name !== after.name || before.description !== after.description,
  entries,
  render,
  text: updateText,
})

/** Tokens a list of IDs may take, at the start of a session and in each later announcement. */
const ID_LIST_TOKENS = 2_000

const idEntries = (ids: ReadonlyArray<Skill.ID>) => {
  const end = ids.findIndex((_, index) => Token.estimate(ids.slice(0, index + 1).join("\n")) > ID_LIST_TOKENS)
  if (end === -1) return ids
  return [...ids.slice(0, end), `(${ids.length - end} more skills are not listed. Search to find them.)`]
}

const renderIDs = (ids: ReadonlyArray<Skill.ID>) =>
  [
    "Skills provide specialized instructions and workflows for specific tasks, often written for this user or project.",
    "You MUST look for a skill before you start on each new request from the user, and load the one that fits before you do anything else:",
    "1. If an ID below clearly matches the request, load it with the skill tool.",
    "2. Otherwise, you MUST search for what the request needs with the skill tool's query. Use English keywords, such as \"review contract\", and search again in the user's language if nothing fits. Load the result that fits.",
    "3. Continue without a skill only after a search finds nothing that fits. A vague or missing ID below does not mean that no skill exists.",
    "Do not be lazy about this. Already knowing how to do the task, the task looking simple, or saving a step is never a reason to skip the search.",
    "Only small talk, a follow-up that continues the same work, and a skill already loaded in this conversation need no search.",
    userInvoked,
    ...(ids.some((id) => id.includes(":")) ? [Skill.sharedNames] : []),
    "Available skill IDs:",
    ...idEntries(ids),
  ].join("\n")

const updateIDs = Instructions.listUpdate<Skill.ID>({
  key: (id) => id,
  changed: () => false,
  entries: idEntries,
  render: renderIDs,
  text: updateText,
})

export interface Interface {
  /** Lists skills the given policy does not deny; callers pass the session's effective permission policy. */
  readonly load: (policy: PermissionPolicy.Policy) => Effect.Effect<Instructions.List>
}

export class Service extends Context.Service<Service, Interface>()("@quati/SkillInstructions") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const skills = yield* Skill.Service
    const flags = yield* Flag.Service

    return Service.of({
      load: Effect.fn("SkillInstructions.load")(function* (policy) {
        const available = Skill.available(yield* skills.list(), policy, yield* skills.aliases())
          .flatMap((skill) =>
            skill.description === undefined || skill.autoinvoke === false
              ? []
              : [{ id: skill.id, name: skill.name, description: skill.description }],
          )
          .toSorted((a, b) => a.id.localeCompare(b.id))
        const key = Instructions.Key.make("core/skill-guidance")
        const removed = () => "Skill guidance is no longer available. Do not use any previously listed skill."
        // Each format has its own codec under one key, so a session that changes format gets the whole list again.
        if (yield* flags.enabled("skill_lazy"))
          return Instructions.make<ReadonlyArray<Skill.ID>>({
            key,
            codec: Schema.toCodecJson(Schema.Array(Skill.ID)),
            read: Effect.succeed(available.length === 0 ? Instructions.removed : available.map((skill) => skill.id)),
            render: { initial: renderIDs, changed: updateIDs, removed },
          })
        return Instructions.make<ReadonlyArray<Summary>>({
          key,
          codec: Schema.toCodecJson(Schema.Array(Summary)),
          read: Effect.succeed(available.length === 0 ? Instructions.removed : available),
          render: {
            initial: render,
            changed: update,
            removed,
          },
        })
      }),
    })
  }),
)

export const node = makeLocationNode({ service: Service, layer, deps: [Skill.node, Flag.node] })
