import fs from "fs/promises"
import path from "path"
import { describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { AppNodeBuilder } from "@quati/core/effect/app-node-builder"
import { LayerNode } from "@quati/util/effect/layer-node"
import { Permission } from "@quati/core/permission"
import { AbsolutePath } from "@quati/core/schema"
import { Session } from "@quati/core/session"
import { Skill } from "@quati/core/skill"
import { Config } from "@quati/core/config"
import { Bus } from "@quati/core/bus"
import { SkillTool } from "@quati/core/tool/plugin/skill"
import { Tool } from "@quati/core/tool"
import { tmpdirScoped } from "./fixture/tmpdir"
import { Image } from "@quati/core/image"
import { it } from "./lib/effect"
import { imagePassthrough } from "./lib/image"
import { permissionLayer } from "./lib/permission"
import { makeLocationNode } from "@quati/util/effect/app-node"
import { FSUtil } from "@quati/util/fs-util"
import { toolIdentity, executeTool, registerToolPlugin, toolDefinitions, toolNodeReplacements } from "./lib/tool"
import { registerIntegrationPolicy, setOrganizationPolicy } from "./fixture/policy"

const skillToolNode = makeLocationNode({
  name: "test/skill-tool-plugin",
  layer: Layer.effectDiscard(registerToolPlugin(SkillTool.Plugin)),
  deps: [Tool.node, FSUtil.node, Skill.node, Permission.node],
})

const sessionID = Session.ID.make("ses_skill_tool_test")

describe("SkillTool", () => {
  it.effect("refuses a policy-blocked skill before authorization or content preparation", () =>
    Effect.gen(function* () {
      const skills = yield* Skill.Service
      const tools = yield* Tool.Service
      // This path does not exist; an attempted content scan would fail the test.
      yield* skills.transform((editor) =>
        editor.add(
          Skill.Info.make({
            id: Skill.ID.make("private"),
            name: Skill.Name.make("Private"),
            path: AbsolutePath.make("/unavailable/private/SKILL.md"),
            content: "Private instructions",
          }),
        ),
      )
      yield* setOrganizationPolicy([{ action: "integration.use", resource: "skill:private", effect: "deny" }])
      yield* registerIntegrationPolicy({ skill: skills })
      expect(
        yield* executeTool(tools, {
          sessionID,
          ...toolIdentity,
          call: { type: "tool-call", id: "call-policy-denied-skill", name: "skill", input: { id: "private" } },
        }),
      ).toEqual({ status: "error", error: { type: "tool.execution", message: "Unable to load skill private" } })
    }).pipe(
      Effect.provide(
        AppNodeBuilder.build(LayerNode.group([Tool.node, skillToolNode, Skill.node, Config.node, Bus.node]), [
          Config.node.replace(Config.testLayer()),
          Permission.node.replace(permissionLayer({ assert: () => Effect.die("Blocked skill reached authorization") })),
          Image.node.replace(imagePassthrough),
        ]),
      ),
    ),
  )

  it.live("lists available skills, authorizes the selected ID, and loads model-facing content", () =>
    tmpdirScoped().pipe(
      Effect.flatMap((tmp) =>
        Effect.gen(function* () {
          const directory = path.join(tmp.path, "effect")
          const location = path.join(directory, "SKILL.md")
          const reference = path.join(directory, "reference.md")
          yield* Effect.promise(() => fs.mkdir(directory, { recursive: true }))
          yield* Effect.promise(() =>
            Promise.all([fs.writeFile(location, "unused"), fs.writeFile(reference, "reference")]),
          )

          const info: Skill.Info = {
            id: Skill.ID.make("effect"),
            name: Skill.Name.make("Effect"),
            description: "Use Effect",
            path: AbsolutePath.make(location),
            content: "# Effect\n\nGuidance",
          }
          let current = [info]
          const assertions: Permission.AssertInput[] = []
          let deny = false
          const permission = permissionLayer({
            assert: (input) =>
              Effect.sync(() => assertions.push(input)).pipe(
                Effect.andThen(
                  deny
                    ? Effect.fail(
                        new Permission.BlockedError({
                          rules: [],
                          permission: input.action,
                          resources: input.resources,
                          reason: "Blocked by Acme's policy",
                        }),
                      )
                    : Effect.void,
                ),
              ),
          })
          const skills = Layer.mock(Skill.Service, {
            get: (id) => Effect.succeed(current.find((skill) => skill.id === id)),
            resolve: (id) => Effect.succeed(current.find((skill) => skill.id === id)),
            instructions: (id) => Effect.succeed(current.find((skill) => skill.id === id)?.content ?? ""),
            files: () => Effect.undefined,
            approval: (id) => Effect.succeed({ resources: [id], save: [id] }),
            list: () => Effect.succeed(current),
          })
          const skillToolLayer = AppNodeBuilder.build(LayerNode.group([Tool.node, skillToolNode]), [
            ...toolNodeReplacements(permission),
            Skill.node.replace(skills),
          ])

          return yield* Effect.gen(function* () {
            const registry = yield* Tool.Service
            expect((yield* toolDefinitions(registry))[0]).toMatchObject({
              name: "skill",
              description: SkillTool.description,
            })
            expect(
              yield* executeTool(registry, {
                sessionID,
                ...toolIdentity,
                call: { type: "tool-call", id: "call-skill", name: "skill", input: { id: "effect" } },
              }),
            ).toMatchObject({
              status: "completed",
              content: [{ type: "text", text: Skill.toModelOutput(info, [reference]) }],
            })
            expect(Skill.toModelOutput(info, [reference])).toContain(`Base directory for this skill: ${directory}`)
            expect(
              yield* executeTool(registry, {
                sessionID,
                ...toolIdentity,
                call: { type: "tool-call", id: "call-skill-overflow", name: "skill", input: { id: "effect" } },
              }),
            ).toEqual({
              status: "completed",
              output: { directory, content: Skill.toModelOutput(info, [reference]) },
              content: [{ type: "text", text: Skill.toModelOutput(info, [reference]) }],
              metadata: { name: "Effect", directory },
            })
            expect(assertions).toMatchObject([
              { sessionID, action: "skill", resources: ["effect"], save: ["effect"] },
              { sessionID, action: "skill", resources: ["effect"], save: ["effect"] },
            ])
            expect(
              yield* executeTool(registry, {
                sessionID,
                ...toolIdentity,
                call: { type: "tool-call", id: "call-missing-skill", name: "skill", input: { id: "missing" } },
              }),
            ).toEqual({
              status: "error",
              error: { type: "tool.execution", message: "Unable to load skill missing" },
            })
            deny = true
            const deniedCall = {
              sessionID,
              ...toolIdentity,
              call: { type: "tool-call" as const, id: "call-denied-skill", name: "skill", input: { id: "effect" } },
            }
            expect(yield* executeTool(registry, deniedCall)).toEqual({
              status: "error",
              error: { type: "permission.rejected", message: "Blocked by Acme's policy" },
            })
            const denied = yield* registry.snapshot().pipe(
              Effect.flatMap((tools) => tools.execute(deniedCall)),
              Effect.flip,
            )
            expect(denied.message).toBe("Blocked by Acme's policy")
            deny = false
            const flat = Skill.Info.make({
              id: Skill.ID.make("public"),
              name: Skill.Name.make("Public"),
              description: "Public guidance",
              path: AbsolutePath.make(path.join(tmp.path, "public.md")),
              content: "Public",
            })
            yield* Effect.promise(() =>
              Promise.all([
                fs.writeFile(flat.path, "public"),
                fs.writeFile(path.join(tmp.path, "secret.md"), "secret"),
              ]),
            )
            current = [flat]
            expect(
              yield* executeTool(registry, {
                sessionID,
                ...toolIdentity,
                call: { type: "tool-call", id: "call-flat-skill", name: "skill", input: { id: "public" } },
              }),
            ).toMatchObject({
              status: "completed",
              content: [{ type: "text", text: Skill.toModelOutput(flat, []) }],
            })
          }).pipe(Effect.provide(skillToolLayer))
        }),
      ),
    ),
  )
  it.effect("loads a skill from a Code Mode script", () => {
    const info = Skill.Info.make({
      id: Skill.ID.make("effect"),
      name: Skill.Name.make("Effect"),
      description: "Use Effect",
      path: AbsolutePath.make("/virtual/effect.md"),
      content: "# Effect\n\nGuidance",
    })
    const permission = permissionLayer({ assert: () => Effect.void })
    const skills = Layer.mock(Skill.Service, {
      get: (id) => Effect.succeed([info].find((skill) => skill.id === id)),
      resolve: (id) => Effect.succeed([info].find((skill) => skill.id === id)),
      instructions: (id) => Effect.succeed([info].find((skill) => skill.id === id)?.content ?? ""),
      files: () => Effect.undefined,
      approval: (id) => Effect.succeed({ resources: [id], save: [id] }),
      list: () => Effect.succeed([info]),
    })
    const layer = AppNodeBuilder.build(LayerNode.group([Tool.node, skillToolNode]), [
      ...toolNodeReplacements(permission),
      Skill.node.replace(skills),
    ])
    return Effect.gen(function* () {
      const tools = yield* Tool.Service
      const snapshot = yield* tools.snapshot()
      // Loading a skill is one call, not a script; Code Mode programs still reach it because a direct
      // tool stays in the program's reachable set.
      expect(snapshot.codeModeCatalog?.tools ?? []).not.toContainEqual(expect.objectContaining({ name: "skill" }))
      expect(snapshot.definitions.map((definition) => definition.name)).toContain("skill")
      const result = yield* executeTool(
        tools,
        {
          sessionID,
          ...toolIdentity,
          call: {
            type: "tool-call",
            id: "call-skill-script",
            name: "execute",
            input: { code: 'return await tools.skill({ id: "effect" })' },
          },
        },
        { mode: { full: false, agents: false } },
      )
      expect(result).toMatchObject({ status: "completed" })
      if (result.status !== "completed") return
      expect(JSON.parse(result.output.output)).toMatchObject({
        directory: "/virtual",
        content: Skill.toModelOutput(info, []),
      })
    }).pipe(Effect.provide(layer))
  })
  it.effect("searches full descriptions by query and hides skills the model may not invoke", () => {
    const info = (
      id: string,
      description: string | undefined,
      extra?: { readonly autoinvoke?: boolean },
    ): Skill.Info => ({
      id: Skill.ID.make(id),
      name: Skill.Name.make(id),
      ...(description === undefined ? {} : { description }),
      ...extra,
      path: AbsolutePath.make(`/virtual/${id}.md`),
      content: `${id} guidance`,
    })
    const effect = info(
      "effect",
      "Build applications with Effect, including layers and services that the short list cannot show",
    )
    const hidden = info("hidden", "Hidden Effect guidance", { autoinvoke: false })
    const denied = info("denied", "Denied Effect guidance")
    const undescribed = info("undescribed", undefined)
    const accented = info("accented", "Redação legislativa em português")
    const current = [effect, hidden, denied, undescribed, accented]
    const permission = permissionLayer({
      assert: () => Effect.void,
      assertNotDenied: (input) =>
        input.resources.includes("denied")
          ? Effect.fail(
              new Permission.BlockedError({
                rules: [],
                permission: input.action,
                resources: input.resources,
                reason: "Denied by policy",
              }),
            )
          : Effect.void,
    })
    const skills = Layer.mock(Skill.Service, {
      get: (id) => Effect.succeed(current.find((skill) => skill.id === id)),
      resolve: (id) => Effect.succeed(current.find((skill) => skill.id === id)),
      instructions: (id) => Effect.succeed(current.find((skill) => skill.id === id)?.content ?? ""),
      files: () => Effect.undefined,
      approval: (id) => Effect.succeed({ resources: [id], save: [id] }),
      list: () => Effect.succeed(current),
    })
    const layer = AppNodeBuilder.build(LayerNode.group([Tool.node, skillToolNode]), [
      ...toolNodeReplacements(permission),
      Skill.node.replace(skills),
    ])
    return Effect.gen(function* () {
      const tools = yield* Tool.Service
      const run = (id: string, input: { readonly id?: string; readonly query?: string }) =>
        executeTool(tools, {
          sessionID,
          ...toolIdentity,
          call: { type: "tool-call", id, name: "skill", input },
        })
      expect(yield* run("call-skill-query", { query: "EFFECT" })).toMatchObject({
        status: "completed",
        output: { matches: [{ id: "effect", description: effect.description, name: "effect" }] },
        content: [{ type: "text", text: `effect: ${effect.description}` }],
      })
      expect(yield* run("call-skill-query-words", { query: "layers   services" })).toMatchObject({
        status: "completed",
        output: { matches: [{ id: "effect" }] },
      })
      expect(yield* run("call-skill-query-accent", { query: "redacao legislativa" })).toMatchObject({
        status: "completed",
        output: { matches: [{ id: "accented", description: accented.description }] },
      })
      expect(yield* run("call-skill-query-hidden", { query: "hidden" })).toMatchObject({
        status: "completed",
        output: { matches: [] },
        content: [{ type: "text", text: 'No skill matches "hidden".' }],
      })
      expect(yield* run("call-skill-query-denied", { query: "denied" })).toMatchObject({
        status: "completed",
        output: { matches: [] },
      })
      expect(yield* run("call-skill-query-undescribed", { query: "undescribed" })).toMatchObject({
        status: "completed",
        output: { matches: [] },
      })
      expect(yield* run("call-skill-query-blank", { query: "  " })).toEqual({
        status: "error",
        error: { type: "tool.execution", message: "Pass words to match against skills" },
      })
    }).pipe(Effect.provide(layer))
  })
})
