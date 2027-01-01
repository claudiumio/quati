export * as SkillTool from "./skill.js"

import type { Context } from "@quati/plugin/effect/plugin"
import type { SessionRequestMessage } from "@quati/plugin/effect/session"
import { Message, ToolFailure } from "@quati/ai/effect"
import { Effect, Option, Schema, Stream } from "effect"
import { FSUtil } from "@quati/util/fs-util"
import { isRecord } from "@quati/util/record"
import { ContextIndex } from "../../context-index/service.js"
import { ContextIndexSkill } from "../../context-index/skill.js"
import { Flag } from "../../flag.js"
import { Skill } from "../../skill.js"
import { lazyGuidance, listHeading, shortenDescription } from "../../skill/instructions.js"
import { SkillOutline } from "../../skill/outline.js"
import { SkillSearch } from "../../skill/search.js"
import { SessionStore } from "../../session/store.js"
import { Permission } from "../../permission.js"
import type { Tool } from "../../tool.js"

export const name = "skill"

const ID = Skill.ID.annotate({
  description: "The ID of an available skill or a skill explicitly referenced by the user",
})

export const Input = Schema.Struct({ id: ID })

export const Output = Schema.Struct({
  directory: Schema.String,
  content: Schema.String,
})
export const description = [
  "Load a specialized skill's instructions and resources into the current conversation when the task at hand matches its description.",
  "",
  `The skill ID must match an available skill or a skill explicitly referenced by the user. ${Skill.sharedNames}`,
].join("\n")

export const LazyInput = Schema.Struct({
  id: Schema.optional(ID),
  query: Schema.optional(
    Schema.String.annotate({
      description: "What the request needs, in keywords. Returns the skills that fit instead of loading one.",
    }),
  ),
})

export const Match = Schema.Struct({
  id: Skill.ID,
  name: Skill.Name,
  description: Schema.String,
})
export const LazyOutput = Schema.Union([Output, Schema.Struct({ matches: Schema.Array(Match) })])
export const lazyDescription = [
  "Find and load skills: When the message after the user's request lists skills that may fit, your first tool call MUST be the skill tool, before you read, run or write anything, even if you already know how to do the task. Load every listed skill that may fit by its ID (several may apply). If the message says no skill fits, continue without a skill call.",
  `- id: loads that skill's instructions and resources into the conversation. It must be an available skill or one the user explicitly referenced. ${Skill.sharedNames}`,
  `- query: returns up to ${SkillSearch.limit} skills with their descriptions, most relevant first, without loading any. Use it only when the user names a skill that was not listed. Say what the request needs in keywords, such as "review contract"; the search matches other languages too, so use the user's words. If nothing fits, continue without a skill. Load every match that fits by its ID, each distinct skill once.`,
  "Pass one of them, not both.",
].join("\n")

export const toModelOutput = Skill.toModelOutput

const unableToLoad = (name: string, error?: unknown) =>
  new ToolFailure({ message: `Unable to load skill ${name}`, error })

const FIRST_CALL = "Your first tool call on this new request MUST be the skill tool."

const messageText = (message: SessionRequestMessage) =>
  message.content
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n")

/** The last contiguous user messages of a request, without inline skill bodies; empty on continuation steps. */
const freshRequestText = (messages: ReadonlyArray<SessionRequestMessage>) => {
  const texts: string[] = []
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]!
    if (message.role !== "user") break
    const text = messageText(message)
      .replace(/<skill_content\b[^>]*>[\s\S]*?<\/skill_content>/g, "")
      .trim()
    if (text.length > 0) texts.unshift(text)
  }
  return texts.join("\n")
}

/** Skill names already present in the conversation, including those a tool result loaded. */
const loadedSkillNames = (messages: ReadonlyArray<SessionRequestMessage>) => {
  const names = new Set<string>()
  // A skill's own block has bare quotes; inside a Code Mode script result it arrives as JSON, with escaped ones.
  const regex = /<skill_content name=\\?"([^"\\]+)\\?"/g
  const collect = (text: string) => {
    for (const match of text.matchAll(regex)) names.add(match[1]!)
  }
  for (let index = messages.length - 1; index >= 0; index--) {
    for (const part of messages[index]!.content) {
      if (part.type === "text") {
        collect(part.text)
        continue
      }
      if (part.type !== "tool-result") continue
      const value = part.result.type === "content" ? part.result.value : [part.result.value]
      for (const item of value) {
        if (typeof item === "string") collect(item)
        else if (isRecord(item) && typeof item.text === "string") collect(item.text)
      }
    }
  }
  return names
}

export const Plugin = {
  id: "quati.tool.skill",
  effect: Effect.fn("SkillTool.Plugin")(function* (ctx: Context) {
    const fs = yield* FSUtil.Service
    const skills = yield* Skill.Service
    const permission = yield* Permission.Service
    const index = yield* ContextIndex.Service
    const flags = yield* Flag.Service
    const store = Option.getOrUndefined(yield* Effect.serviceOption(SessionStore.Service))
    // Loading or searching never repeats a skill already in this conversation.
    const loadedSkills = (sessionID: Tool.Context["sessionID"]) =>
      store === undefined
        ? Effect.succeed(new Set<string>())
        : store.messages({ sessionID, order: "asc", type: "skill" }).pipe(
            Effect.orElseSucceed(() => []),
            Effect.map(
              (messages) =>
                new Set(messages.flatMap((message) => (message.type === "skill" ? [String(message.skill)] : []))),
            ),
          )

    // Same visibility as the skill list and loading by ID: a policy-denied skill never surfaces.
    const invocation = (context: Pick<Tool.Context, "sessionID" | "agent"> & Partial<Tool.Context>) => ({
      sessionID: context.sessionID,
      agent: context.agent,
      ...(context.messageID === undefined || context.id === undefined
        ? {}
        : { source: { type: "tool" as const, messageID: context.messageID, id: context.id } }),
    })

    const visible = Effect.fnUntraced(function* (
      skill: Skill.Info,
      context: Pick<Tool.Context, "sessionID" | "agent">,
    ) {
      const approval = yield* skills.approval(skill.id)
      return yield* permission
        .assertNotDenied(
          { action: name, resources: approval.resources, ...invocation(context) },
          { aliases: approval.aliases },
        )
        .pipe(
          Effect.as(true),
          Effect.catchTag("Permission.BlockedError", () => Effect.succeed(false)),
          Effect.mapError((error) => unableToLoad(skill.id, error)),
        )
    })

    /** Why no skill has this ID: when several share it as their name, the ones the agent may load. */
    const notFound = Effect.fnUntraced(function* (id: string, context: Tool.Context) {
      const aliases = yield* skills.aliases()
      const named = yield* Effect.filter(
        (yield* skills.list()).filter((skill) => aliases.get(skill.id)?.includes(id)),
        (skill) => visible(skill, context),
      )
      if (named.length === 0) return unableToLoad(id)
      return new ToolFailure({
        message: [
          `${id} is the name of several different skills. Load the one that fits the subject of the request, by its whole ID:`,
          ...named.map((skill) =>
            [`- ${skill.id}`, skill.description?.replace(/\s+/g, " ").trim()].filter(Boolean).join(": "),
          ),
        ].join("\n"),
      })
    })

    /** An outline for a long body, with the file lines before the body so its ranges match what read returns. */
    const outlineOf = Effect.fnUntraced(function* (skill: Skill.Info, instructions: string) {
      if (instructions.length <= SkillOutline.THRESHOLD) return undefined
      // Ranges count the lines read returns, which leave out where an MCP skill came from.
      const body = yield* skills.content(skill.id)
      let lineOffset = 0
      if (Skill.locate(skill)._tag === "disk") {
        const raw = yield* fs.readFileStringSafe(skill.path).pipe(Effect.orElseSucceed(() => undefined))
        if (raw !== undefined) {
          const rawLines = raw.replaceAll("\r\n", "\n").split("\n")
          const bodyLines = body.replaceAll("\r\n", "\n").split("\n")
          const tail = rawLines.slice(Math.max(0, rawLines.length - bodyLines.length))
          if (tail.length === bodyLines.length && tail.join("\n").trimEnd() === bodyLines.join("\n").trimEnd())
            lineOffset = rawLines.length - bodyLines.length
        }
      }
      const outline = SkillOutline.outline(body, String(skill.path), lineOffset)
      return outline && instructions.slice(0, instructions.length - body.length) + outline
    })

    const load = Effect.fnUntraced(function* (id: Skill.ID, context: Tool.Context) {
      if ((yield* loadedSkills(context.sessionID)).has(String(id))) {
        return {
          output: { directory: "", content: "" },
          content: `Skill ${id} is already loaded in this conversation. Use the instructions already present; do not load it again.`,
          metadata: { name: String(id), directory: "", alreadyLoaded: true },
        }
      }
      const skill = yield* skills.resolve(id).pipe(Effect.mapError((error) => unableToLoad(id, error)))
      if (!skill) return yield* yield* notFound(id, context)
      return yield* Effect.gen(function* () {
        const approval = yield* skills.approval(skill.id)
        yield* permission.assert(
          { action: name, resources: approval.resources, save: approval.save, ...invocation(context) },
          { aliases: approval.aliases },
        )
        const body = yield* skills.instructions(skill.id)
        const { directory, output: content } = yield* Skill.prepare(
          fs,
          { ...skill, content: (yield* outlineOf(skill, body)) ?? body },
          yield* skills.files(skill.id),
        )
        if (flags.current().context_index.enabled) {
          yield* ContextIndexSkill.capture({ index, skill, content: body, approval }).pipe(Effect.asVoid)
        }
        return {
          output: { directory, content },
          content,
          metadata: { name: skill.name, directory },
        }
      }).pipe(Effect.mapError((error) => unableToLoad(id, error)))
    })

    const search = Effect.fnUntraced(function* (query: string, context: Tool.Context) {
      const all = yield* skills.list()
      const loaded = yield* loadedSkills(context.sessionID)
      const ranked = SkillSearch.suggest(all, query, all.length).filter(
        (skill) => !loaded.has(String(skill.id)) && !loaded.has(skill.name),
      )
      // One at a time: a larger chunk has its permissions checked whole, even past the limit.
      const matches = yield* Stream.fromIterable(ranked, { chunkSize: 1 }).pipe(
        Stream.filterEffect((skill) => visible(skill, context)),
        Stream.take(SkillSearch.limit),
        Stream.map((skill) => ({ id: skill.id, name: skill.name, description: skill.description })),
        Stream.runCollect,
      )
      return {
        output: { matches },
        content:
          matches.length === 0
            ? `No skill matches ${JSON.stringify(query)}. Continue without loading a skill; do not search again.`
            : matches.map((skill) => `${skill.id}: ${skill.description.replace(/\s+/g, " ").trim()}`).join("\n"),
      }
    })

    const addHint = (messages: Array<SessionRequestMessage>, text: string) => {
      const index = messages.findLastIndex((message) => message.role === "user")
      const hint = Message.transient(text)
      if (index === -1) messages.push(hint)
      else messages.splice(index + 1, 0, hint)
    }

    const hint = (skills: ReadonlyArray<Skill.Info & { description: string }>) =>
      [
        "Skills that may fit this new request (not loaded yet):",
        ...skills.map((skill) => `- ${skill.id}: ${shortenDescription(skill.description)}`),
        `Load each that fits with tools.skill({ id }) in Code Mode, each distinct skill once; never load the same skill twice. Load several at once with Promise.all when more than one applies. If none of them fits, continue without a skill.`,
        FIRST_CALL,
      ].join("\n")

    yield* ctx.session.hook("context", (event) =>
      Effect.gen(function* () {
        if (!flags.current().skill_lazy.enabled) return
        if (event.tools.execute === undefined || event.tools.skill !== undefined) return
        // A listed catalogue already names the skills; suggestions would only repeat it. An instruction update that
        // switches between the list and guidance supersedes the initial baseline in `event.system`.
        const switched = event.messages.findLast((message) => {
          if (message.role !== "system") return false
          const text = messageText(message)
          return text.includes(listHeading) || text === lazyGuidance
        })
        const listed = switched
          ? messageText(switched).includes(listHeading)
          : event.system.some((part) => part.text.includes(listHeading))
        if (listed) return
        const text = freshRequestText(event.messages)
        if (text.trim().length === 0) return
        const loaded = loadedSkillNames(event.messages)
        const all = yield* skills.list()
        const suggestions = SkillSearch.suggest(all, text)
        const candidates = suggestions.filter((skill) => !loaded.has(skill.id) && !loaded.has(skill.name))
        const matched = yield* Stream.fromIterable(candidates, { chunkSize: 1 }).pipe(
          Stream.filterEffect((skill) =>
            visible(skill, { sessionID: event.sessionID, agent: event.agent }).pipe(Effect.orElseSucceed(() => false)),
          ),
          Stream.take(SkillSearch.limit),
          Stream.runCollect,
        )
        if (matched.length === 0) {
          // Every match is already loaded, so there is nothing new to suggest.
          if (candidates.length === 0 && suggestions.length > 0) return
          const available = yield* Stream.fromIterable(SkillSearch.eligible(all), { chunkSize: 1 }).pipe(
            Stream.filterEffect((skill) =>
              visible(skill, { sessionID: event.sessionID, agent: event.agent }).pipe(
                Effect.orElseSucceed(() => false),
              ),
            ),
            Stream.take(1),
            Stream.runCollect,
          )
          if (available.length === 0) return
          addHint(
            event.messages,
            "No skill fits this new request. Continue without a skill call: the matcher already checked every skill, in several languages. Search with a query only if the user names a skill that was not listed.",
          )
          return
        }
        addHint(event.messages, hint(matched))
      }),
    )

    yield* ctx.tool
      .transform((editor) => {
        const current = flags.current()
        if (!current.skill_lazy.enabled)
          return editor.add({
            name,
            options: { codemode: false },
            description,
            input: Input,
            output: Output,
            execute: (input, context) => load(input.id, context),
          })
        return editor.add({
          name,
          // Full Code Mode pins it at the top of the catalogue with its whole description and signature.
          options: current.full_codemode.enabled ? { codemode: { pinned: true } } : { codemode: false },
          description: lazyDescription,
          input: LazyInput,
          output: LazyOutput,
          execute: (input, context) =>
            Effect.gen(function* () {
              // Some models fill both fields and leave the unused one blank.
              if (input.id?.trim()) return yield* load(input.id, context)
              if (input.query?.trim()) return yield* search(input.query, context)
              return yield* new ToolFailure({ message: "Pass a skill ID to load, or a query to search" })
            }),
        })
      })
      .pipe(Effect.orDie)
  }),
}
