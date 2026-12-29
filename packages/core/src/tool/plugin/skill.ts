export * as SkillTool from "./skill.js"

import type { Context } from "@quati/plugin/effect/plugin"
import { ToolFailure } from "@quati/ai/effect"
import { Effect, Schema } from "effect"
import { FSUtil } from "@quati/util/fs-util"
import { Skill } from "../../skill.js"
import { Permission } from "../../permission.js"

export const name = "skill"

export const Input = Schema.Struct({
  id: Schema.optional(
    Skill.ID.annotate({ description: "The ID of an available skill or a skill explicitly referenced by the user" }),
  ),
  query: Schema.optional(
    Schema.String.annotate({
      description:
        "Words to match against the name and full description of every available skill. Returns the matching skills instead of loading one.",
    }),
  ),
})

export const Loaded = Schema.Struct({
  directory: Schema.String,
  content: Schema.String,
})
export const Match = Schema.Struct({
  id: Skill.ID,
  name: Skill.Name,
  description: Schema.String,
})
export const Output = Schema.Union([Loaded, Schema.Struct({ matches: Schema.Array(Match) })])
export const description = [
  "Load a specialized skill's instructions and resources into the current conversation when the task at hand matches its description.",
  "",
  "The skill ID must match an available skill or a skill explicitly referenced by the user.",
  "Pass a query instead of an ID to match words against every skill's name and full description: the list a session shows may shorten them, and this one is never shortened.",
].join("\n")

export const toModelOutput = Skill.toModelOutput

const MATCH_LIMIT = 10

const described = (skill: Skill.Info): skill is Skill.Info & { description: string } => skill.description !== undefined
const fold = (text: string) => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "")
const unableToLoad = (name: string, error?: unknown) =>
  new ToolFailure({ message: `Unable to load skill ${name}`, error })

export const Plugin = {
  id: "quati.tool.skill",
  effect: Effect.fn("SkillTool.Plugin")(function* (ctx: Context) {
    const fs = yield* FSUtil.Service
    const skills = yield* Skill.Service
    const permission = yield* Permission.Service
    yield* ctx.tool
      .transform((editor) =>
        editor.add({
          name,
          options: { codemode: false },
          description,
          input: Input,
          output: Output,
          execute: (input, context) =>
            Effect.gen(function* () {
              if (input.query !== undefined) {
                const words = fold(input.query).split(/\s+/).filter(Boolean)
                if (words.length === 0) return yield* new ToolFailure({ message: "Pass words to match against skills" })
                const found = yield* skills.list()
                const candidates = found
                  .filter(described)
                  .filter((skill) => skill.autoinvoke !== false)
                  .filter((skill) => words.every((word) => fold(`${skill.name} ${skill.description}`).includes(word)))
                  .toSorted((a, b) => a.id.localeCompare(b.id))
                // Same visibility as the skill list and loading by ID: a policy-denied skill never surfaces.
                const allowed = yield* Effect.forEach(candidates, (skill) =>
                  Effect.gen(function* () {
                    const visible = yield* permission
                      .assertNotDenied({
                        action: name,
                        ...(yield* skills.approval(skill.id)),
                        ...Permission.invocation(context),
                      })
                      .pipe(
                        Effect.as(true),
                        Effect.catchTag("Permission.BlockedError", () => Effect.succeed(false)),
                        Effect.mapError((error) => unableToLoad(skill.id, error)),
                      )
                    return visible ? { id: skill.id, name: skill.name, description: skill.description } : undefined
                  }),
                )
                const matches = allowed
                  .filter((match): match is NonNullable<typeof match> => match !== undefined)
                  .slice(0, MATCH_LIMIT)
                const text =
                  matches.length === 0
                    ? `No skill matches ${JSON.stringify(input.query)}.`
                    : matches.map((skill) => `${skill.id}: ${skill.description}`).join("\n")
                return { output: { matches }, content: text }
              }
              const id = input.id
              if (id === undefined)
                return yield* new ToolFailure({ message: "Pass a skill ID to load, or a query to search" })
              const skill = yield* skills.resolve(id).pipe(Effect.mapError((error) => unableToLoad(id, error)))
              if (!skill) return yield* unableToLoad(id)
              return yield* Effect.gen(function* () {
                yield* permission.assert({
                  action: name,
                  ...(yield* skills.approval(skill.id)),
                  ...Permission.invocation(context),
                })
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
            }),
        }),
      )
      .pipe(Effect.orDie)
  }),
}
