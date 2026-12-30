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
            approval: (id) => Effect.succeed({ resources: [id], save: [id], aliases: {} }),
            list: () => Effect.succeed(current),
            aliases: () => Effect.succeed(new Map()),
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

  it.effect("tells skills that share a name apart, and asks which one a bare name means", () => {
    const asserted: (Permission.AssertOptions | undefined)[] = []
    return Effect.gen(function* () {
      const skills = yield* Skill.Service
      const tools = yield* Tool.Service
      const add = (editor: Skill.Editor, plugin: string, description: string) =>
        editor.add(
          Skill.Info.make({
            id: Skill.ID.make("customize"),
            name: Skill.Name.make("customize"),
            description,
            path: AbsolutePath.make(`/unavailable/${plugin}/customize.md`),
            content: `Customize ${plugin}`,
          }),
          undefined,
          { type: "plugin", name: plugin },
        )
      yield* skills.transform((editor) => {
        add(editor, "ip-legal", "Trademarks\n  and patents")
        add(editor, "commercial-legal", "Vendor contracts")
        add(editor, "hidden-legal", "Hidden")
      })
      const load = (id: string) =>
        executeTool(tools, {
          sessionID,
          ...toolIdentity,
          call: { type: "tool-call", id: "call-shared-skill", name: "skill", input: { id } },
        })

      const description = (yield* toolDefinitions(tools))[0]?.description
      expect(description).toContain(Skill.sharedNames)
      expect(description).toContain("Load a specialized skill's instructions and resources into the current conversation")
      expect(yield* load("customize")).toEqual({
        status: "error",
        error: {
          type: "tool.execution",
          message: [
            "customize is the name of several different skills. Load the one that fits the subject of the request, by its whole ID:",
            "- ip-legal:customize: Trademarks and patents",
            "- commercial-legal:customize: Vendor contracts",
          ].join("\n"),
        },
      })
      const loaded = yield* load("ip-legal:customize")
      expect(loaded).toMatchObject({
        status: "completed",
        output: {
          content: expect.stringContaining(`<skill_content name="ip-legal:customize">`),
        },
      })
      // A rule written for the bare name still applies.
      expect(asserted).toEqual([{ aliases: { "ip-legal:customize": ["customize"] } }])
    }).pipe(
      Effect.provide(
        AppNodeBuilder.build(LayerNode.group([Tool.node, skillToolNode, Skill.node, Bus.node]), [
          ...toolNodeReplacements(
            permissionLayer({
              assert: (_input, options) => Effect.sync(() => void asserted.push(options)),
              assertNotDenied: (input, options) =>
                options?.aliases?.["hidden-legal:customize"]?.includes("customize")
                  ? Effect.fail(
                      new Permission.BlockedError({ rules: [], permission: input.action, resources: input.resources }),
                    )
                  : Effect.void,
            }),
          ),
        ]),
      ),
    )
  })

  it.effect("uses the standard tool description while explaining repeated names", () =>
    Effect.sync(() => {
      expect(SkillTool.description).toBe(
        [
          "Load a specialized skill's instructions and resources into the current conversation when the task at hand matches its description.",
          "",
          `The skill ID must match an available skill or a skill explicitly referenced by the user. ${Skill.sharedNames}`,
        ].join("\n"),
      )
    }),
  )

  it.effect("checks a plugin skill's permission under all its names", () =>
    Effect.gen(function* () {
      const skills = yield* Skill.Service
      yield* skills.transform((editor) => {
        for (const plugin of ["ip-legal", "commercial-legal"])
          editor.add(
            Skill.Info.make({
              id: Skill.ID.make("customize"),
              name: Skill.Name.make("customize"),
              description: plugin,
              path: AbsolutePath.make(`/unavailable/${plugin}/customize.md`),
              content: plugin,
            }),
            undefined,
            { type: "plugin", name: plugin },
          )
      })
      expect(yield* skills.approval(Skill.ID.make("ip-legal:customize"))).toEqual({
        resources: ["ip-legal:customize"],
        save: ["ip-legal:customize"],
        aliases: { "ip-legal:customize": ["customize"] },
      })
    }).pipe(Effect.provide(AppNodeBuilder.build(Skill.node))),
  )
})
