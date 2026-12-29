export * as SkillTool from "./skill.js"

import type { Context } from "@quati/plugin/effect/plugin"
import { ToolFailure } from "@quati/ai/effect"
import { Effect, Schema } from "effect"
import { FSUtil } from "@quati/util/fs-util"
import { Skill } from "../../skill.js"
import { Permission } from "../../permission.js"
import type { Tool } from "../../tool.js"

export const name = "skill"

export const Input = Schema.Struct({
  id: Skill.ID.annotate({ description: "The ID of an available skill or a skill explicitly referenced by the user" }),
})

export const Output = Schema.Struct({
  directory: Schema.String,
  content: Schema.String,
})
export const description = [
  "Load a specialized skill's instructions and resources into the current conversation when the task at hand matches its description. You MUST load the skill that fits before you start on the task, even if you already know how to do it.",
  "",
  `The skill ID must match an available skill or a skill explicitly referenced by the user. ${Skill.sharedNames}`,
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

    /** Why no skill has this ID: when several share it as their name, the ones the agent may load. */
    const notFound = Effect.fnUntraced(function* (id: string, context: Tool.Context) {
      const aliases = yield* skills.aliases()
      const named = yield* Effect.filter(
        (yield* skills.list()).filter((skill) => aliases.get(skill.id)?.includes(id)),
        (skill) =>
          Effect.gen(function* () {
            const approval = yield* skills.approval(skill.id)
            yield* permission.assertNotDenied(
              { action: name, resources: approval.resources, ...Permission.invocation(context) },
              { aliases: approval.aliases },
            )
          }).pipe(Effect.isSuccess),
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
              const skill = yield* skills
                .resolve(input.id)
                .pipe(Effect.mapError((error) => unableToLoad(input.id, error)))
              if (!skill) return yield* yield* notFound(input.id, context)
              return yield* Effect.gen(function* () {
                const approval = yield* skills.approval(skill.id)
                yield* permission.assert(
                  {
                    action: name,
                    resources: approval.resources,
                    save: approval.save,
                    ...Permission.invocation(context),
                  },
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
              }).pipe(Effect.mapError((error) => unableToLoad(input.id, error)))
            }),
        }),
      )
      .pipe(Effect.orDie)
  }),
}
