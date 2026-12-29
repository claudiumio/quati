export * as SkillTool from "./skill.js"

import type { Context } from "@quati/plugin/effect/plugin"
import { ToolFailure } from "@quati/ai/effect"
import { rankByText } from "@quati/codemode"
import { Effect, Schema, Stream } from "effect"
import { FSUtil } from "@quati/util/fs-util"
import { Flag } from "../../flag.js"
import { Skill } from "../../skill.js"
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
  "Load a specialized skill's instructions and resources into the current conversation when the task at hand matches its description. You MUST load the skill that fits before you start on the task, even if you already know how to do it.",
  "",
  `The skill ID must match an available skill or a skill explicitly referenced by the user. ${Skill.sharedNames}`,
].join("\n")

const MATCH_LIMIT = 5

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
  "You MUST look for a skill before you start on each new request from the user, even if you already know how to do the task: load it by ID when a listed ID clearly matches, otherwise search with a query.",
  `- id: loads that skill's instructions and resources into the conversation. It must be an available skill or one the user explicitly referenced. ${Skill.sharedNames}`,
  `- query: returns up to ${MATCH_LIMIT} skills with their descriptions, most relevant first, without loading any. Say what the request needs in English keywords, such as "review contract". If nothing fits, search again in the user's language.`,
  "Pass one of them, not both.",
].join("\n")

export const toModelOutput = Skill.toModelOutput

const described = (skill: Skill.Info): skill is Skill.Info & { description: string } => skill.description !== undefined
/** Drops Latin accents so "revisao" finds "revisão". Marks of other scripts carry vowels and stay. */
const unaccented = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
const unableToLoad = (name: string, error?: unknown) =>
  new ToolFailure({ message: `Unable to load skill ${name}`, error })

export const Plugin = {
  id: "quati.tool.skill",
  effect: Effect.fn("SkillTool.Plugin")(function* (ctx: Context) {
    const fs = yield* FSUtil.Service
    const skills = yield* Skill.Service
    const permission = yield* Permission.Service
    const flags = yield* Flag.Service

    // Same visibility as the skill list and loading by ID: a policy-denied skill never surfaces.
    const visible = Effect.fnUntraced(function* (skill: Skill.Info, context: Tool.Context) {
      const approval = yield* skills.approval(skill.id)
      return yield* permission
        .assertNotDenied(
          { action: name, resources: approval.resources, ...Permission.invocation(context) },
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
          { action: name, resources: approval.resources, save: approval.save, ...Permission.invocation(context) },
          { aliases: approval.aliases },
        )
        const { directory, output: content } = yield* Skill.prepare(
          fs,
          { ...skill, content: yield* skills.instructions(skill.id) },
          yield* skills.files(skill.id),
        )
        return {
          output: { directory, content },
          content,
          metadata: { name: skill.name, directory },
        }
      }).pipe(Effect.mapError((error) => unableToLoad(id, error)))
    })

    const search = Effect.fnUntraced(function* (query: string, context: Tool.Context) {
      const found = yield* skills.list()
      const ranked = rankByText(
        found.filter(described).filter((skill) => skill.autoinvoke !== false),
        unaccented(query),
        (skill) => ({
          id: unaccented(skill.id),
          name: unaccented(skill.name),
          description: unaccented(skill.description),
        }),
      )
      // One at a time: a larger chunk has its permissions checked whole, even past the limit.
      const matches = yield* Stream.fromIterable(ranked, { chunkSize: 1 }).pipe(
        Stream.filterEffect((skill) => visible(skill, context)),
        Stream.take(MATCH_LIMIT),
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
