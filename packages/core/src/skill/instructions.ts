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

/** A skill may be loaded in any later step, not only when the request arrives. */
const LATER =
  "Later in the task, if it turns to another subject or you learn it needs a workflow, search with tools.skill({ query }) using that subject's words and load every match that fits."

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
    "Skills provide specialized instructions and workflows for specific tasks.",
    "Use the skill tool to load a skill when a task matches its description.",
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

const Line = Schema.Struct({ id: Skill.ID, summary: Schema.String })
type Line = typeof Line.Type

/** Tokens the list may take, at the start of a session and in each later announcement. */
const LIST_TOKENS = 20_000
/** Below this, full Code Mode shows the list instead of per-request suggestions. */
const SMALL_LIST_TOKENS = 1_500
const WHAT_CHARS = 40
const WHEN_CHARS = 60
/** Where a description turns from what the skill does to when to use it. */
const WHEN =
  /\b(?:should be used|use (?:(?:this|the|it) )?(?:skill |tool )?(?:only |proactively )?(?:when|whenever|for|if|after|before|to|quando|para|ao)|usar quando|triggers?|when (?:the )?user)\b/i

const cut = (text: string, length: number) => {
  const chars = Array.from(text)
  if (chars.length <= length) return text
  const head = chars.slice(0, length).join("")
  const space = head.lastIndexOf(" ")
  return `${space > 0 ? head.slice(0, space) : head}…`
}

/**
 * Most descriptions say when to use the skill only after a long account of what it does. Cutting them at the start alone
 * drops that part, and models then skip the skill.
 */
export const shortenDescription = (description: string) => {
  const text = description.replace(/\s+/g, " ").trim()
  if (text.length <= WHAT_CHARS + WHEN_CHARS) return text
  const when = text.search(WHEN)
  if (when === -1) return cut(text, WHAT_CHARS + WHEN_CHARS)
  return [cut(text.slice(0, when).trim(), WHAT_CHARS), cut(text.slice(when), WHEN_CHARS)].join(" ").trim()
}

/** Over the limit, descriptions go first, then the last skills: a skill that isn't listed is only found by searching. */
const lazyEntries = (skills: ReadonlyArray<Line>) => {
  const described = skills.map((skill) => `${skill.id}: ${skill.summary}`)
  if (Token.estimate(described.join("\n")) <= LIST_TOKENS) return described
  return idEntries(skills.map((skill) => skill.id))
}

const idEntries = (ids: ReadonlyArray<Skill.ID>) => {
  const end = ids.findIndex((_, index) => Token.estimate(ids.slice(0, index + 1).join("\n")) > LIST_TOKENS)
  if (end === -1) return ids
  return [...ids.slice(0, end), `(${ids.length - end} more skills are not listed. Search to find them.)`]
}

const renderLazy = (skills: ReadonlyArray<Line>) =>
  [
    "Skills provide specialized instructions and workflows for specific tasks, often written for this user or project.",
    "When a skill below may fit, your first tool call MUST be the skill tool, before you read, run or write anything:",
    "- Pass each skill's ID to load it. Several skills may apply; load each distinct skill once and never the same one twice.",
    "- When none of them fits, continue without a skill call; the list already names every skill.",
    "Each line is shortened, so a skill can cover more than its line says: when a line is close, load that skill instead of searching.",
    "Only small talk, a follow-up that continues the same work, and a skill already loaded in this conversation need no skill call.",
    LATER,
    userInvoked,
    ...(skills.some((skill) => skill.id.includes(":")) ? [Skill.sharedNames] : []),
    listHeading,
    ...lazyEntries(skills),
    "",
    "Reminder: on each new request, load the skills above that fit before any other tool.",
  ].join("\n")

const updateLazy = Instructions.listUpdate<Line>({
  key: (skill) => skill.id,
  changed: (before, after) => before.summary !== after.summary,
  entries: lazyEntries,
  render: renderLazy,
  text: updateText,
})

const guidanceKey = Instructions.Key.make("core/skill-guidance")

/** Heading of a rendered skill list; the skill tool looks for it to avoid adding per-request suggestions over it. */
export const listHeading = "Available skills:"

/** The rule and the search, without any skills: for sessions that suggest skills per request instead of listing them. */
export const lazyGuidance = [
  "Skills provide specialized instructions and workflows for specific tasks, often written for this user or project.",
  "When the user's message lists skills that may fit, your first tool call MUST be the skill tool to load them, before you read, run or write anything:",
  "- Pass each skill's ID to load it. Several skills may apply; load each distinct skill once and never the same one twice.",
  "- When the message says no skill fits, continue without a skill call; the matcher already checked every skill, in several languages.",
  "- Search with a query when the user names a skill that was not listed; use the user's words, since the search matches other languages too.",
  "Only small talk, a follow-up that continues the same work, and a skill already loaded in this conversation need no skill call.",
  LATER,
  userInvoked,
].join("\n")

/** Guidance-only source for sessions that offer matched skills per request in Code Mode instead of a list. */
export const guidance = () =>
  Instructions.make({
    key: guidanceKey,
    codec: Schema.toCodecJson(Schema.String),
    read: Effect.succeed(lazyGuidance),
    render: {
      initial: (text) => text,
      changed: (_previous, text) => text,
    },
  })

const renderIDs = (ids: ReadonlyArray<Skill.ID>) =>
  [
    lazyGuidance,
    "These are the IDs of the available skills. At any step, load one whose ID clearly fits, or search to see what it covers:",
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
  /**
   * Lists skills the given policy does not deny; callers pass the session's effective permission policy.
   * With `lazyCodeMode`, a short list is still shown; a long one gives way to guidance and per-request suggestions,
   * with the bare IDs when `skill_ids` is on.
   */
  readonly load: (
    policy: PermissionPolicy.Policy,
    options?: { readonly lazyCodeMode?: boolean },
  ) => Effect.Effect<Instructions.List>
}

export class Service extends Context.Service<Service, Interface>()("@quati/SkillInstructions") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const skills = yield* Skill.Service
    const flags = yield* Flag.Service

    return Service.of({
      load: Effect.fn("SkillInstructions.load")(function* (policy, options) {
        const available = Skill.available(yield* skills.list(), policy, yield* skills.aliases())
          .flatMap((skill) =>
            skill.description === undefined || skill.autoinvoke === false
              ? []
              : [{ id: skill.id, name: skill.name, description: skill.description }],
          )
          .toSorted((a, b) => a.id.localeCompare(b.id))
        const removed = () => "Skill guidance is no longer available. Do not use any previously listed skill."
        const lines = available.map((skill) => ({ id: skill.id, summary: shortenDescription(skill.description) }))
        const lazyList = (read: ReadonlyArray<Line> | typeof Instructions.removed) =>
          Instructions.make<ReadonlyArray<Line>>({
            key: guidanceKey,
            codec: Schema.toCodecJson(Schema.Array(Line)),
            read: Effect.succeed(read),
            render: { initial: renderLazy, changed: updateLazy, removed },
          })
        // Each format has its own codec under one key, so a session that changes format gets the whole list again.
        if (yield* flags.enabled("skill_lazy")) {
          if (options?.lazyCodeMode === true) {
            if (available.length === 0) return lazyList(Instructions.removed)
            if (Token.estimate(lazyEntries(lines).join("\n")) <= SMALL_LIST_TOKENS) return lazyList(lines)
            if (!(yield* flags.enabled("skill_ids"))) return guidance()
            return Instructions.make<ReadonlyArray<Skill.ID>>({
              key: guidanceKey,
              codec: Schema.toCodecJson(Schema.Array(Skill.ID)),
              read: Effect.succeed(lines.map((skill) => skill.id)),
              render: { initial: renderIDs, changed: updateIDs, removed },
            })
          }
          return lazyList(available.length === 0 ? Instructions.removed : lines)
        }
        return Instructions.make<ReadonlyArray<Summary>>({
          key: guidanceKey,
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
