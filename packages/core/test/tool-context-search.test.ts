import { describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { makeLocationNode } from "@quati/util/effect/app-node"
import { LayerNode } from "@quati/util/effect/layer-node"
import { Bus } from "@quati/core/bus"
import { ContextIndex } from "@quati/core/context-index/service"
import { ContextIndexSkill } from "@quati/core/context-index/skill"
import { AppNodeBuilder } from "@quati/core/effect/app-node-builder"
import { Flag } from "@quati/core/flag"
import { Location } from "@quati/core/location"
import { Permission } from "@quati/core/permission"
import { AbsolutePath } from "@quati/core/schema"
import { Session } from "@quati/core/session"
import { Skill } from "@quati/core/skill"
import { Tool } from "@quati/core/tool"
import { ContextSearchTools } from "@quati/core/tool/plugin/context-search"
import { Skill as SkillSchema } from "@quati/schema/skill"
import { Global } from "@quati/util/global"
import { tempGlobalLayer } from "./fixture/global"
import { tempLocationLayer } from "./fixture/location"
import { testEffect } from "./lib/effect"
import { permissionLayer } from "./lib/permission"
import { executeTool, registerToolPlugin, toolIdentity, toolNodeReplacements } from "./lib/tool"

const sessionID = Session.ID.make("ses_context_search_test")
const checked: Permission.AssertInput[] = []
let denySkill: string | undefined

const permission = permissionLayer({
  assertNotDenied: (input) =>
    Effect.sync(() => void checked.push(input)).pipe(
      Effect.andThen(
        denySkill !== undefined && input.resources.includes(denySkill)
          ? Effect.fail(
              new Permission.BlockedError({
                rules: [],
                permission: input.action,
                resources: input.resources,
                reason: "Blocked by policy",
              }),
            )
          : Effect.void,
      ),
    ),
})

const contextSearchNode = makeLocationNode({
  name: "test/context-search-tools",
  layer: Layer.effectDiscard(registerToolPlugin(ContextSearchTools.Plugin)),
  deps: [Tool.node, ContextIndex.node, Skill.node, Permission.node, Flag.node],
})

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([Tool.node, contextSearchNode, ContextIndex.node, Skill.node, Bus.node]), [
    ...toolNodeReplacements(permission),
    Location.node.replace(tempLocationLayer),
    Global.node.replace(tempGlobalLayer),
    Flag.node.replace(Flag.testLayer([], { overrides: "context_index" })),
  ]),
)

const info = (id: string, name: string) =>
  SkillSchema.Info.make({
    id: SkillSchema.ID.make(id),
    name: SkillSchema.Name.make(name),
    path: AbsolutePath.make("/skills/" + id + "/SKILL.md"),
    content: "",
  })

const call = (input: { query: string; source?: string; limit?: number }) => ({
  sessionID,
  ...toolIdentity,
  call: { type: "tool-call" as const, id: "call-context-search", name: "quati_context_search", input },
})

describe("ContextSearchTools", () => {
  it.effect("returns exact skill section text and hides denied or removed skills", () =>
    Effect.gen(function* () {
      const index = yield* ContextIndex.Service
      const skills = yield* Skill.Service
      yield* skills.transform((editor) => {
        editor.add(info("allowed", "Allowed"))
        editor.add(info("denied", "Denied"))
      })
      yield* ContextIndexSkill.capture({
        index,
        skill: info("allowed", "Allowed"),
        content: "# Allowed\n\nAllowed walrus instructions.\n",
      })
      yield* ContextIndexSkill.capture({
        index,
        skill: info("denied", "Denied"),
        content: "# Denied\n\nDenied walrus secret.\n",
      })
      yield* ContextIndexSkill.capture({
        index,
        skill: info("removed", "Removed"),
        content: "# Removed\n\nRemoved walrus instructions.\n",
      })

      denySkill = "denied"
      const result = yield* executeTool(yield* Tool.Service, call({ query: "walrus" }))
      expect(result.status).toBe("completed")
      const found = (result.output as { results: ReadonlyArray<{ source: string; title: string; content?: string }> })
        .results
      expect(found.map((hit) => hit.source)).toEqual(["skill:allowed"])
      expect(found[0]).toMatchObject({
        title: "Allowed",
        content: "# Allowed\n\nAllowed walrus instructions.",
      })
      expect(checked).toMatchObject([
        { action: "skill", resources: ["allowed"] },
        { action: "skill", resources: ["denied"] },
      ])

      const narrowed = yield* executeTool(yield* Tool.Service, call({ query: "walrus", source: "skill:denied" }))
      expect(narrowed.status).toBe("completed")
      expect((narrowed.output as { results: unknown[] }).results).toEqual([])

      denySkill = undefined
      const all = yield* executeTool(yield* Tool.Service, call({ query: "walrus", limit: 2 }))
      expect(all.status).toBe("completed")
      expect((all.output as { results: ReadonlyArray<{ source: string }> }).results.map((hit) => hit.source)).toEqual([
        "skill:allowed",
        "skill:denied",
      ])
    }),
  )
})
