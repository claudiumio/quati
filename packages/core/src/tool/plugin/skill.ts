export * as SkillTool from "./skill.js"

import type { Context } from "@quati/plugin/effect/plugin"
import { ToolFailure } from "@quati/ai/effect"
import { Effect, Schema } from "effect"
import { FSUtil } from "@quati/util/fs-util"
import { ContextIndex } from "../../context-index/service.js"
import { ContextIndexSkill } from "../../context-index/skill.js"
import { Flag } from "../../flag.js"
import { Skill } from "../../skill.js"
import { Permission } from "../../permission.js"

export const name = "skill"

export const Input = Schema.Struct({
  id: Skill.ID.annotate({ description: "The ID of an available skill or a skill explicitly referenced by the user" }),
})

export const Output = Schema.Struct({
  directory: Schema.String,
  content: Schema.String,
})
export const description = [
  "Load a specialized skill's instructions and resources into the current conversation when the task at hand matches its description.",
  "",
  "The skill ID must match an available skill or a skill explicitly referenced by the user.",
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
              if (!skill) return yield* unableToLoad(input.id)
              return yield* Effect.gen(function* () {
                const approval: {
                  readonly resources: string[]
                  readonly save: string[]
                  readonly aliases?: Permission.Aliases
                } = yield* skills.approval(skill.id)
                yield* permission.assert(
                  {
                    action: name,
                    resources: approval.resources,
                    save: approval.save,
                    ...Permission.invocation(context),
                  },
                  approval.aliases === undefined ? undefined : { aliases: approval.aliases },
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
              }).pipe(Effect.mapError((error) => unableToLoad(input.id, error)))
            }),
        }),
      )
      .pipe(Effect.orDie)
  }),
}
