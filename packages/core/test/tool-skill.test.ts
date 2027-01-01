import fs from "fs/promises"
import path from "path"
import { describe, expect } from "bun:test"
import { DateTime, Effect, Layer } from "effect"
import { AppNodeBuilder } from "@quati/core/effect/app-node-builder"
import { LayerNode } from "@quati/util/effect/layer-node"
import { Permission } from "@quati/core/permission"
import { AbsolutePath } from "@quati/core/schema"
import { Session } from "@quati/core/session"
import { Agent } from "@quati/core/agent"
import { Model } from "@quati/core/model"
import { Provider } from "@quati/core/provider"
import { SessionMessage } from "@quati/core/session/message"
import { SessionStore } from "@quati/core/session/store"
import { Skill } from "@quati/core/skill"
import { ContextIndex } from "@quati/core/context-index/service"
import { Flag } from "@quati/core/flag"
import { Config } from "@quati/core/config"
import { Bus } from "@quati/core/bus"
import { SkillLoaded } from "@quati/core/skill/loaded"
import { SkillTool } from "@quati/core/tool/plugin/skill"
import { Tool } from "@quati/core/tool"
import { tmpdirScoped } from "./fixture/tmpdir"
import { Image } from "@quati/core/image"
import { it } from "./lib/effect"
import { imagePassthrough } from "./lib/image"
import { permissionLayer } from "./lib/permission"
import { makeLocationNode } from "@quati/util/effect/app-node"
import { FSUtil } from "@quati/util/fs-util"
import { Global } from "@quati/util/global"
import { Location } from "@quati/core/location"
import { toolIdentity, executeTool, registerToolPlugin, toolDefinitions, toolNodeReplacements } from "./lib/tool"
import { registerIntegrationPolicy, setOrganizationPolicy } from "./fixture/policy"
import { tempGlobalLayer } from "./fixture/global"
import { tempLocationLayer } from "./fixture/location"

/** Skill messages the fake SessionStore holds for the conversation; tests fill and clear it. */
const conversation: Array<SessionMessage.Info> = []
const sessionStoreNode = makeLocationNode({
  name: "test/skill-tool-session-store",
  layer: Layer.mock(SessionStore.Service, { context: () => Effect.succeed(conversation) }),
  deps: [],
})

const skillToolNode = makeLocationNode({
  name: "test/skill-tool-plugin",
  layer: Layer.effectDiscard(registerToolPlugin(SkillTool.Plugin)),
  deps: [Tool.node, FSUtil.node, Skill.node, Permission.node, ContextIndex.node, Flag.node, sessionStoreNode],
})

const sessionID = Session.ID.make("ses_skill_tool_test")
const lazy = Flag.node.replace(Flag.testLayer([], { overrides: "skill_lazy,-full_codemode" }))
const eager = Flag.node.replace(Flag.testLayer([], { overrides: "-skill_lazy" }))

const virtual = (id: string, description?: string, extra?: { readonly name?: string; readonly autoinvoke?: boolean }) =>
  Skill.Info.make({
    id: Skill.ID.make(id),
    name: Skill.Name.make(extra?.name ?? id),
    ...(description === undefined ? {} : { description }),
    ...(extra?.autoinvoke === undefined ? {} : { autoinvoke: extra.autoinvoke }),
    path: AbsolutePath.make(`/virtual/${id}.md`),
    content: `${id} guidance`,
  })

/** The skill tool over in-memory skills; policy denies the ones whose ID contains "denied". `checked` records each check. */
const virtualLayer = (current: ReadonlyArray<Skill.Info>, flag: typeof lazy, checked: Array<string> = []) =>
  AppNodeBuilder.build(LayerNode.group([Tool.node, skillToolNode, ContextIndex.node]), [
    Location.node.replace(tempLocationLayer),
    Global.node.replace(tempGlobalLayer),
    ...toolNodeReplacements(
      permissionLayer({
        assert: () => Effect.void,
        assertNotDenied: (input) =>
          Effect.suspend(() => {
            checked.push(...input.resources)
            if (!input.resources.some((resource) => resource.includes("denied"))) return Effect.void
            return Effect.fail(
              new Permission.BlockedError({
                rules: [],
                permission: input.action,
                resources: input.resources,
                reason: "Denied by policy",
              }),
            )
          }),
      }),
    ),
    flag,
    Skill.node.replace(
      Layer.mock(Skill.Service, {
        get: (id) => Effect.succeed(current.find((skill) => skill.id === id)),
        resolve: (id) => Effect.succeed(current.find((skill) => skill.id === id)),
        instructions: (id) => Effect.succeed(current.find((skill) => skill.id === id)?.content ?? ""),
        files: () => Effect.undefined,
        approval: (id) => Effect.succeed({ resources: [id], save: [id], aliases: {} }),
        list: () => Effect.succeed([...current]),
        aliases: () => Effect.succeed(new Map()),
      }),
    ),
  ])

const run = (input: { readonly id?: string; readonly query?: string }) =>
  Effect.gen(function* () {
    const tools = yield* Tool.Service
    return yield* executeTool(tools, {
      sessionID,
      ...toolIdentity,
      call: { type: "tool-call", id: "call-skill", name: "skill", input },
    })
  })

const matchIDs = (input: { readonly id?: string; readonly query?: string }) =>
  run(input).pipe(
    Effect.map((result) => (result.output.matches as ReadonlyArray<{ readonly id: string }>).map((match) => match.id)),
  )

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
        AppNodeBuilder.build(
          LayerNode.group([Tool.node, skillToolNode, Skill.node, ContextIndex.node, Config.node, Bus.node]),
          [
            Config.node.replace(Config.testLayer()),
            Location.node.replace(tempLocationLayer),
            Global.node.replace(tempGlobalLayer),
            Permission.node.replace(
              permissionLayer({ assert: () => Effect.die("Blocked skill reached authorization") }),
            ),
            Image.node.replace(imagePassthrough),
          ],
        ),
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
          const skillToolLayer = AppNodeBuilder.build(LayerNode.group([Tool.node, skillToolNode, ContextIndex.node]), [
            ...toolNodeReplacements(permission),
            eager,
            Skill.node.replace(skills),
            Location.node.replace(tempLocationLayer),
            Global.node.replace(tempGlobalLayer),
            Flag.node.replace(Flag.testLayer([], { overrides: "context_index" })),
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
            const index = yield* ContextIndex.Service
            expect(yield* index.search({ query: "Guidance" })).toMatchObject([
              { source: "skill:effect", title: "Effect", content: "# Effect\n\nGuidance" },
            ])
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
              metadata: { id: "effect", name: "Effect", directory, hash: SkillLoaded.hash(info.content) },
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
      approval: (id) => Effect.succeed({ resources: [id], save: [id], aliases: {} }),
      list: () => Effect.succeed([info]),
      aliases: () => Effect.succeed(new Map()),
    })
    const layer = AppNodeBuilder.build(LayerNode.group([Tool.node, skillToolNode, ContextIndex.node]), [
      ...toolNodeReplacements(permission),
      Skill.node.replace(skills),
      Location.node.replace(tempLocationLayer),
      Global.node.replace(tempGlobalLayer),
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

  it.effect("keeps the tool unchanged when skill_lazy is off", () =>
    Effect.gen(function* () {
      const tools = yield* Tool.Service
      const [definition] = yield* toolDefinitions(tools)
      expect(definition).toMatchObject({ name: "skill", description: SkillTool.description })
      expect(Object.keys(definition.inputSchema.properties ?? {})).toEqual(["id"])
      expect(definition.inputSchema.required).toEqual(["id"])
      expect(yield* run({ query: "effect" })).toMatchObject({ status: "error" })
      expect(yield* run({ id: "effect" })).toMatchObject({ status: "completed", metadata: { name: "effect" } })
    }).pipe(Effect.provide(virtualLayer([virtual("effect", "Use Effect")], eager))),
  )

  describe("with skill_lazy", () => {
    it.effect("tells the model to look for a skill on each request", () =>
      Effect.gen(function* () {
        const tools = yield* Tool.Service
        const [definition] = yield* toolDefinitions(tools)
        expect(definition.description).toBe(SkillTool.lazyDescription)
        expect(definition.description).toContain("your first tool call MUST be the skill tool")
        expect(definition.description).toContain(Skill.sharedNames)
        expect(Object.keys(definition.inputSchema.properties ?? {})).toEqual(["id", "query"])
        expect(definition.inputSchema.required ?? []).toEqual([])
      }).pipe(Effect.provide(virtualLayer([], lazy))),
    )

    it.effect("searches full descriptions and hides skills the model may not invoke", () => {
      const effect = virtual("effect", "Build applications with Effect, including layers and services")
      return Effect.gen(function* () {
        expect(yield* run({ query: "EFFECT" })).toMatchObject({
          status: "completed",
          output: { matches: [{ id: "effect", description: effect.description, name: "effect" }] },
          content: [{ type: "text", text: `effect: ${effect.description}` }],
        })
        expect(yield* matchIDs({ query: "layers   services" })).toEqual(["effect"])
        expect(yield* run({ query: "hidden" })).toMatchObject({
          status: "completed",
          output: { matches: [] },
          content: [
            { type: "text", text: 'No skill matches "hidden". Continue without loading a skill; do not repeat this same query.' },
          ],
        })
        expect(yield* matchIDs({ query: "denied" })).toEqual([])
        expect(yield* matchIDs({ query: "undescribed" })).toEqual([])
      }).pipe(
        Effect.provide(
          virtualLayer(
            [
              effect,
              virtual("hidden", "Hidden Effect guidance", { autoinvoke: false }),
              virtual("denied", "Denied Effect guidance"),
              virtual("undescribed"),
            ],
            lazy,
          ),
        ),
      )
    })

    it.effect("finds a skill from a natural-language request", () =>
      Effect.gen(function* () {
        expect((yield* matchIDs({ query: "look over an NDA for my startup" }))[0]).toBe("nda-review")
      }).pipe(
        Effect.provide(
          virtualLayer(
            [
              virtual("code-review", "Review code changes for security and correctness"),
              virtual("nda-review", "Check a confidentiality agreement before signing"),
            ],
            lazy,
          ),
        ),
      ),
    )

    it.effect("finds plugin skills that share a name by subject, except one denied by its bare name", () =>
      Effect.gen(function* () {
        const skills = yield* Skill.Service
        yield* skills.transform((editor) => {
          for (const plugin of ["ip-legal", "commercial-legal", "hidden-legal"])
            editor.add(virtual("customize", `Adapt the ${plugin} playbook`), undefined, {
              type: "plugin",
              name: plugin,
            })
        })
        expect((yield* matchIDs({ query: "ip playbook" }))[0]).toBe("ip-legal:customize")
        expect((yield* matchIDs({ query: "customize" })).toSorted()).toEqual([
          "commercial-legal:customize",
          "ip-legal:customize",
        ])
        expect(yield* run({ id: "customize" })).toMatchObject({
          status: "error",
          error: { message: expect.stringContaining("- ip-legal:customize: Adapt the ip-legal playbook") },
        })
      }).pipe(
        Effect.provide(
          AppNodeBuilder.build(LayerNode.group([Tool.node, skillToolNode, Skill.node, ContextIndex.node, Bus.node]), [
            Location.node.replace(tempLocationLayer),
            Global.node.replace(tempGlobalLayer),
            ...toolNodeReplacements(
              permissionLayer({
                assert: () => Effect.void,
                assertNotDenied: (input, options) =>
                  options?.aliases?.["hidden-legal:customize"]?.includes("customize")
                    ? Effect.fail(
                        new Permission.BlockedError({
                          rules: [],
                          permission: input.action,
                          resources: input.resources,
                        }),
                      )
                    : Effect.void,
              }),
            ),
            lazy,
          ]),
        ),
      ),
    )

    it.effect("ignores accents in both directions", () =>
      Effect.gen(function* () {
        expect((yield* matchIDs({ query: "revisao de contratos" }))[0]).toBe("revisar-contrato")
        expect((yield* matchIDs({ query: "résumé" }))[0]).toBe("resume")
      }).pipe(
        Effect.provide(
          virtualLayer(
            [
              virtual("revisar-contrato", "Revisão de contratos em português"),
              virtual("resume", "Write a resume"),
              virtual("effect", "Use Effect"),
            ],
            lazy,
          ),
        ),
      ),
    )

    it.effect("uses the filled field when the other is blank, and the ID when both are filled", () =>
      Effect.gen(function* () {
        const loaded = { status: "completed", metadata: { name: "effect", directory: "/virtual" } }
        expect(yield* run({ id: "effect", query: "" })).toMatchObject(loaded)
        expect(yield* run({ id: "effect", query: "layers" })).toMatchObject(loaded)
        expect(yield* matchIDs({ id: "", query: "effect" })).toEqual(["effect"])
        const missing = {
          status: "error" as const,
          error: { type: "tool.execution", message: "Pass a skill ID to load, or a query to search" },
        }
        expect(yield* run({ id: "", query: " " })).toEqual(missing)
        expect(yield* run({})).toEqual(missing)
      }).pipe(Effect.provide(virtualLayer([virtual("effect", "Use Effect")], lazy))),
    )

    it.effect("limits results after removing denied skills", () =>
      Effect.gen(function* () {
        const ids = yield* matchIDs({ query: "report" })
        expect(ids).toHaveLength(5)
        expect(ids.filter((id) => id.includes("denied"))).toEqual([])
      }).pipe(
        Effect.provide(
          virtualLayer(
            Array.from({ length: 6 }, (_, index) => [
              virtual(`report-denied-${index}`, "Report"),
              virtual(`finance-${index}`, "Prepare the quarterly status report for the finance team"),
            ]).flat(),
            lazy,
          ),
        ),
      ),
    )

    it.effect("puts each result on one line", () =>
      Effect.gen(function* () {
        expect(yield* run({ query: "effect" })).toMatchObject({
          content: [{ type: "text", text: "effect: Use Effect. Trigger: any service or layer." }],
        })
      }).pipe(
        Effect.provide(virtualLayer([virtual("effect", "Use Effect.\n\nTrigger:\n  any service or layer.\n")], lazy)),
      ),
    )

    it.effect("stops checking permissions once it has enough results", () => {
      const checked: Array<string> = []
      return Effect.gen(function* () {
        expect(yield* matchIDs({ query: "report" })).toHaveLength(5)
        expect(checked).toHaveLength(6)
      }).pipe(
        Effect.provide(
          virtualLayer(
            [
              virtual("report-denied", "Report"),
              ...Array.from({ length: 50 }, (_, index) => virtual(`finance-${index}`, "Prepare the quarterly report")),
            ],
            lazy,
            checked,
          ),
        ),
      )
    })

    it.effect("loads a long skill as an outline of its sections", () => {
      const long = Skill.Info.make({
        id: Skill.ID.make("long"),
        name: Skill.Name.make("Long"),
        description: "A long skill",
        path: AbsolutePath.make("skill://long/SKILL.md"),
        content: [
          "# Long",
          "",
          "Opening paragraph of the long skill.",
          "",
          "## First",
          ...Array.from({ length: 300 }, (_, index) => `first body line ${index + 1}`),
          "",
          "## Second",
          ...Array.from({ length: 300 }, (_, index) => `second body line ${index + 1}`),
        ].join("\n"),
      })
      return Effect.gen(function* () {
        const result = yield* run({ id: "long" })
        expect(result.status).toBe("completed")
        const text = result.content?.map((part) => (part.type === "text" ? part.text : "")).join("") ?? ""
        expect(text).toContain("Opening paragraph of the long skill.")
        expect(text).toContain("## First (lines 5-306)")
        expect(text).toContain("## Second (lines 307-607)")
        expect(text).toContain('read({ path: "skill://long/SKILL.md"')
        expect(text).not.toContain("first body line 1")
      }).pipe(Effect.provide(virtualLayer([long], lazy)))
    })

    it.effect("never searches for or loads a skill already in the conversation", () =>
      Effect.gen(function* () {
        conversation.push(
          SessionMessage.Skill.make({
            id: SessionMessage.ID.create(),
            type: "skill",
            skill: Skill.ID.make("effect"),
            name: Skill.Name.make("effect"),
            text: "effect guidance",
            time: { created: DateTime.makeUnsafe(0) },
          }),
        )
        expect(yield* matchIDs({ query: "layers services" })).toEqual([])
        expect(yield* run({ id: "effect" })).toMatchObject({
          status: "completed",
          metadata: { name: "effect", alreadyLoaded: true },
          output: { directory: "", content: expect.stringContaining("already loaded") },
          content: [{ type: "text", text: expect.stringContaining("already loaded") }],
        })
      }).pipe(
        Effect.ensuring(Effect.sync(() => void conversation.splice(0))),
        Effect.provide(
          virtualLayer([virtual("effect", "Build applications with Effect, including layers and services")], lazy),
        ),
      ),
    )

    it.effect("treats a skill a tool result loaded as already loaded, even when its name differs from its id", () =>
      Effect.gen(function* () {
        conversation.push(
          SessionMessage.Assistant.make({
            id: SessionMessage.ID.create(),
            type: "assistant",
            agent: Agent.defaultID,
            model: { id: Model.ID.make("model"), providerID: Provider.ID.make("provider") },
            content: [
              SessionMessage.AssistantTool.make({
                type: "tool",
                id: "call-codemode",
                name: "execute",
                state: {
                  status: "completed",
                  input: {},
                  content: [
                    {
                      type: "text",
                      text: JSON.stringify({
                        content: '<skill_content name="Docs">\n# Skill: Docs\n</skill_content>',
                      }),
                    },
                  ],
                  metadata: { toolCalls: [{ tool: "skill", status: "completed", metadata: { id: "docs", name: "Docs" } }] },
                },
                time: { created: DateTime.makeUnsafe(0) },
              }),
            ],
            time: { created: DateTime.makeUnsafe(0) },
          }),
        )
        expect(yield* matchIDs({ query: "documentation guides" })).toEqual([])
        expect(yield* run({ id: "docs" })).toMatchObject({
          status: "completed",
          metadata: { name: "docs", alreadyLoaded: true },
          output: { directory: "", content: expect.stringContaining("already loaded") },
          content: [{ type: "text", text: expect.stringContaining("already loaded") }],
        })
      }).pipe(
        Effect.ensuring(Effect.sync(() => void conversation.splice(0))),
        Effect.provide(
          virtualLayer([virtual("docs", "Write documentation and guides for users", { name: "Docs" })], lazy),
        ),
      ),
    )

    it.effect("loads a skill that only shares its display name with a loaded one, or is only quoted", () =>
      Effect.gen(function* () {
        const tool = (name: string, text: string, metadata?: SessionMessage.ToolStateCompleted["metadata"]) =>
          SessionMessage.AssistantTool.make({
            type: "tool",
            id: `call-${name}`,
            name,
            state: { status: "completed", input: {}, content: [{ type: "text", text }], ...(metadata ? { metadata } : {}) },
            time: { created: DateTime.makeUnsafe(0) },
          })
        conversation.push(
          SessionMessage.Assistant.make({
            id: SessionMessage.ID.create(),
            type: "assistant",
            agent: Agent.defaultID,
            model: { id: Model.ID.make("model"), providerID: Provider.ID.make("provider") },
            content: [
              tool("skill", '<skill_content name="Docs">\npublic\n</skill_content>', { id: "docs-public", name: "Docs" }),
              tool("read", 'The wrapper is <skill_content name="effect">.'),
            ],
            time: { created: DateTime.makeUnsafe(0) },
          }),
        )
        expect(yield* run({ id: "docs-public" })).toMatchObject({ metadata: { alreadyLoaded: true } })
        expect(yield* run({ id: "docs-internal" })).toMatchObject({ metadata: { id: "docs-internal" } })
        expect(yield* run({ id: "effect" })).toMatchObject({ metadata: { id: "effect" } })
        expect(yield* matchIDs({ query: "documentation" })).toEqual(["docs-internal"])
      }).pipe(
        Effect.ensuring(Effect.sync(() => void conversation.splice(0))),
        Effect.provide(
          virtualLayer(
            [
              virtual("docs-public", "Public documentation", { name: "Docs" }),
              virtual("docs-internal", "Internal documentation", { name: "Docs" }),
              virtual("effect", "Use Effect"),
            ],
            lazy,
          ),
        ),
      ),
    )

    it.effect("answers a query without words", () =>
      Effect.gen(function* () {
        expect(yield* run({ query: "???" })).toMatchObject({
          status: "completed",
          output: { matches: [] },
          content: [
            {
              type: "text",
              text: 'No skill matches "???". Continue without loading a skill; do not repeat this same query.',
            },
          ],
        })
      }).pipe(Effect.provide(virtualLayer([virtual("effect", "Use Effect")], lazy))),
    )
  })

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
      expect(description).toContain(
        "Load a specialized skill's instructions and resources into the current conversation",
      )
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
        AppNodeBuilder.build(LayerNode.group([Tool.node, skillToolNode, Skill.node, ContextIndex.node, Bus.node]), [
          Location.node.replace(tempLocationLayer),
          Global.node.replace(tempGlobalLayer),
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
