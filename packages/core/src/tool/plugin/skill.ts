export * as SkillTool from "./skill.js"

import type { Context } from "@quati/plugin/effect/plugin"
import { SystemPart, ToolFailure } from "@quati/ai/effect"
import { Effect, Option, Schema, Stream } from "effect"
import { FSUtil } from "@quati/util/fs-util"
import { ContextIndex } from "../../context-index/service.js"
import { ContextIndexSkill } from "../../context-index/skill.js"
import { Flag } from "../../flag.js"
import { Skill } from "../../skill.js"
import { SkillSearch } from "../../skill/search.js"
import { SessionMessage } from "../../session/message.js"
import { Permission } from "../../permission.js"
import { Session } from "../../session.js"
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
  "Find and load skills: specialized instructions for specific kinds of work, often written for this user or project.",
  "",
  "This MUST be your first tool call on each new request from the user, even if you already know how to do the task: load a listed or suggested skill that may fit by its ID, otherwise search with a query.",
  `- id: loads that skill's instructions and resources into the conversation. It must be an available skill or one the user explicitly referenced. ${Skill.sharedNames}`,
  `- query: returns up to ${SkillSearch.limit} skills with their descriptions, most relevant first, without loading any. Say what the request needs in English keywords, such as "review contract". If nothing fits, search again in the user's language.`,
  "Pass one of them, not both.",
].join("\n")

export const toModelOutput = Skill.toModelOutput

const unableToLoad = (name: string, error?: unknown) =>
  new ToolFailure({ message: `Unable to load skill ${name}`, error })

export const Plugin = {
  id: "quati.tool.skill",
  effect: Effect.fn("SkillTool.Plugin")(function* (ctx: Context) {
    const fs = yield* FSUtil.Service
    const skills = yield* Skill.Service
    const permission = yield* Permission.Service
    const index = yield* ContextIndex.Service
    const flags = yield* Flag.Service
    const sessions = yield* Effect.serviceOption(Session.Service)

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

    const load = Effect.fnUntraced(function* (id: Skill.ID, context: Tool.Context) {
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
          { ...skill, content: body },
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
      const ranked = SkillSearch.suggest(all, query, all.length)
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
            ? `No skill matches ${JSON.stringify(query)}.`
            : matches.map((skill) => `${skill.id}: ${skill.description.replace(/\s+/g, " ").trim()}`).join("\n"),
      }
    })

    const hint = (skills: ReadonlyArray<Skill.Info & { description: string }>) =>
      [
        "Skills that may fit this new request (not loaded yet):",
        ...skills.map((skill) => {
          const summary = skill.description.replace(/\s+/g, " ").trim()
          return `- ${skill.id}: ${summary.length > 50 ? `${summary.slice(0, 49)}…` : summary}`
        }),
        `Load each that fits with tools.skill({ id }) in Code Mode. Load several at once with Promise.all when more than one applies. Search with tools.skill({ query }) when none fits.`,
      ].join("\n")

    yield* ctx.session.hook("context", (event) =>
      Effect.gen(function* () {
        if (!flags.current().skill_lazy.enabled) return
        if (event.tools.execute === undefined || event.tools.skill !== undefined) return
        if (Option.isNone(sessions)) return
        const recent = yield* sessions.value
          .messages({ sessionID: event.sessionID, type: "user", order: "desc", limit: 20 })
          .pipe(Effect.orElseSucceed((): SessionMessage.User[] => []))
        const texts: string[] = []
        const loaded = new Set<Skill.ID>()
        for (let index = event.messages.length - 1; index >= 0; index--) {
          const message = event.messages[index]!
          if (message.role !== "user" || message.id === undefined) break
          const stored = recent.find((item) => item.type === "user" && String(item.id) === String(message.id))
          if (stored?.type !== "user") continue
          texts.unshift(stored.text)
          for (const skill of stored.skills ?? []) loaded.add(skill.id)
        }
        const text = texts.join("\n")
        if (text.trim().length === 0) return
        const all = yield* skills.list()
        const suggestions = SkillSearch.suggest(all, text)
        const candidates = suggestions.filter((skill) => !loaded.has(skill.id))
        const matched = yield* Stream.fromIterable(candidates, { chunkSize: 1 }).pipe(
          Stream.filterEffect((skill) =>
            visible(skill, { sessionID: event.sessionID, agent: event.agent }).pipe(Effect.orElseSucceed(() => false)),
          ),
          Stream.take(3),
          Stream.runCollect,
        )
        if (matched.length === 0) {
          if (suggestions.length > 0) return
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
          event.system.push(
            SystemPart.make(
              "No skill matched this new request automatically. If a skill might help, call tools.skill({ query }) in Code Mode with English keywords before starting.",
            ),
          )
          return
        }
        event.system.push(SystemPart.make(hint(matched)))
      }),
    )

    yield* ctx.tool
      .transform((editor) => {
        if (!flags.current().skill_lazy.enabled)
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
          options: { codemode: false },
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
