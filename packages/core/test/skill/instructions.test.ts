import path from "path"
import { describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { Agent } from "@quati/core/agent"
import { Flag } from "@quati/core/flag"
import { AppNodeBuilder } from "@quati/core/effect/app-node-builder"
import { PermissionPolicy } from "@quati/core/permission/policy"
import { AbsolutePath } from "@quati/core/schema"
import { Skill } from "@quati/core/skill"
import { SkillInstructions } from "@quati/core/skill/instructions"
import { it } from "../lib/effect"
import { readInitial, readUpdate } from "../lib/instructions"

const build = Agent.ID.make("build")
const effect = Skill.Info.make({
  id: Skill.ID.make("effect"),
  name: Skill.Name.make("Effect"),
  description: "Build applications with Effect",
  path: AbsolutePath.make(path.resolve("/skills/effect/SKILL.md")),
  content: "Effect guidance",
})
const hidden = Skill.Info.make({
  id: Skill.ID.make("hidden"),
  name: Skill.Name.make("Hidden"),
  path: AbsolutePath.make(path.resolve("/skills/hidden/SKILL.md")),
  content: "Undescribed guidance",
})
const denied = Skill.Info.make({
  id: Skill.ID.make("denied"),
  name: Skill.Name.make("Denied"),
  description: "Must not be advertised",
  path: AbsolutePath.make(path.resolve("/skills/denied/SKILL.md")),
  content: "Denied guidance",
})
const manual = Skill.Info.make({
  id: Skill.ID.make("manual"),
  name: Skill.Name.make("Manual"),
  description: "Load only when explicitly selected",
  autoinvoke: false,
  path: AbsolutePath.make(path.resolve("/skills/manual/SKILL.md")),
  content: "Manual guidance",
})

const layer = (list: () => Skill.Info[], overrides?: string, aliases: Skill.Aliases = new Map()) =>
  AppNodeBuilder.build(SkillInstructions.node, [
    Skill.node.replace(
      Layer.mock(Skill.Service, { list: () => Effect.succeed(list()), aliases: () => Effect.succeed(aliases) }),
    ),
    Flag.node.replace(Flag.testLayer([], { overrides })),
  ])

describe("SkillInstructions", () => {
  it.effect("guides the model without listing skills when the session omits the catalogue", () =>
    Effect.gen(function* () {
      const initialized = yield* readInitial(SkillInstructions.guidance())
      expect(initialized.text).toBe(SkillInstructions.lazyGuidance)
      expect(initialized.text).toContain("your first tool call MUST be the skill tool")
      expect(initialized.text).not.toContain("Do not be lazy about this")
      expect(initialized.text).not.toContain("Available skills:")
      expect(initialized.text).not.toContain("effect:")
    }),
  )

  it.effect("renders described agent skills and updates the complete available list", () => {
    const agent = Agent.Info.make({
      ...Agent.Info.default(build),
      permissions: [{ action: "skill", resource: "denied", effect: "deny" }],
    })
    let skills = [hidden, denied, manual, effect]
    return Effect.gen(function* () {
      const instructions = yield* SkillInstructions.Service
      const initialized = yield* instructions
        .load(PermissionPolicy.fromRules(agent.permissions))
        .pipe(Effect.flatMap(readInitial))

      expect(initialized.text).toBe(
        [
          "Skills provide specialized instructions and workflows for specific tasks.",
          "Use the skill tool to load a skill when a task matches its description.",
          "The user may also invoke a skill directly. When that happens, its instructions appear in the conversation as a <skill_content> block, the same shape the skill tool returns. A skill that is already present this way does not need to be invoked again.",
          "<available_skills>",
          "  <skill>",
          "    <id>effect</id>",
          "    <name>Effect</name>",
          "    <description>Build applications with Effect</description>",
          "  </skill>",
          "</available_skills>",
        ].join("\n"),
      )
      expect(initialized.text).not.toContain("manual")

      skills = []
      expect(
        yield* instructions
          .load(PermissionPolicy.fromRules(agent.permissions))
          .pipe(Effect.flatMap((context) => readUpdate(context, initialized))),
      ).toMatchObject({ text: "Skill guidance is no longer available. Do not use any previously listed skill." })
    }).pipe(Effect.provide(layer(() => skills)))
  })

  describe("with skill_lazy", () => {
    const intro = [
      "Skills provide specialized instructions and workflows for specific tasks, often written for this user or project.",
      "When a skill below may fit, your first tool call MUST be the skill tool, before you read, run or write anything:",
      "- Pass each skill's ID to load it. Several skills may apply; load each distinct skill once and never the same one twice.",
      "- When none of them fits, continue without a skill call; the list already names every skill.",
      "Each line is shortened, so a skill can cover more than its line says: when a line is close, load that skill instead of searching.",
      "Only small talk, a follow-up that continues the same work, and a skill already loaded in this conversation need no skill call.",
      "Later in the task, if it turns to another subject or you learn it needs a workflow, search with tools.skill({ query }) using that subject's words and load every match that fits.",
      "The user may also invoke a skill directly. When that happens, its instructions appear in the conversation as a <skill_content> block, the same shape the skill tool returns. A skill that is already present this way does not need to be invoked again.",
      "Available skills:",
    ]
    const reminder =
      "\n\nReminder: on each new request, load the skills above that fit before any other tool."
    const described = (id: string, description = `Description of ${id}`) =>
      Skill.Info.make({
        id: Skill.ID.make(id),
        name: Skill.Name.make(`Name of ${id}`),
        description,
        path: AbsolutePath.make(path.resolve(`/skills/${id}/SKILL.md`)),
        content: `${id} guidance`,
      })
    const many = (length: number) =>
      Array.from({ length }, (_, index) => described(`skill-${String(index).padStart(5, "0")}`))
    const load = Effect.gen(function* () {
      const instructions = yield* SkillInstructions.Service
      return yield* instructions.load(
        PermissionPolicy.fromRules([{ action: "skill", resource: "denied", effect: "deny" }]),
      )
    })

    const lines = (skills: Skill.Info[]) =>
      load.pipe(
        Effect.flatMap(readInitial),
        Effect.map((initialized) =>
          initialized.text.slice(initialized.text.indexOf("Available skills:\n") + 18, -reminder.length).split("\n"),
        ),
        Effect.provide(layer(() => skills, "skill_lazy")),
      )

    it.effect("lists each skill the model may invoke with its short description", () =>
      Effect.gen(function* () {
        const initialized = yield* load.pipe(Effect.flatMap(readInitial))
        expect(initialized.text).toBe(
          [...intro, "debugging: Description of debugging", "effect: Build applications with Effect"].join("\n") +
            reminder,
        )
      }).pipe(Effect.provide(layer(() => [hidden, denied, manual, effect, described("debugging")], "skill_lazy"))),
    )

    it.effect("shortens a long description to what the skill does and when to use it", () =>
      Effect.gen(function* () {
        const what =
          "The error format of our HTTP API, with the JSON envelope and the status code for each kind of failure."
        expect(
          yield* lines([
            described("a", `${what} Use when an endpoint has to return an error.`),
            described("b", `${what}\n  This skill should be used when the user asks to change how any endpoint reports errors.`),
            described("c", `${what} Use quando um endpoint precisa devolver um erro.`),
            described("d", what),
            described("e", `Use when an endpoint has to return an error. ${what}`),
            described("f", "🦫".repeat(120)),
          ]),
        ).toEqual([
          "a: The error format of our HTTP API, with… Use when an endpoint has to return an error.",
          "b: The error format of our HTTP API, with… should be used when the user asks to change how any…",
          "c: The error format of our HTTP API, with… Use quando um endpoint precisa devolver um erro.",
          "d: The error format of our HTTP API, with the JSON envelope and the status code for each kind of…",
          "e: Use when an endpoint has to return an error. The error…",
          `f: ${"🦫".repeat(100)}…`,
        ])
      }),
    )

    it.effect("shows the list in full Code Mode while it is short and guidance once it grows", () =>
      Effect.gen(function* () {
        const read = (skills: Skill.Info[], lazyCodeMode: boolean) =>
          Effect.gen(function* () {
            const instructions = yield* SkillInstructions.Service
            return yield* instructions
              .load(PermissionPolicy.empty, { lazyCodeMode })
              .pipe(Effect.flatMap(readInitial))
          }).pipe(Effect.provide(layer(() => skills, "skill_lazy")))

        const small = yield* read([effect, described("debugging")], true)
        expect(small.text).toContain("Available skills:")
        expect(small.text).toContain("debugging: Description of debugging")
        const large = yield* read(many(200), true)
        expect(large.text).toBe(SkillInstructions.lazyGuidance)
        expect(large.text).not.toContain("Available skills:")
      }),
    )

    it.effect("keeps every allowed ID in full Code Mode with skill_ids once the list grows", () => {
      let skills = [hidden, denied, manual, ...many(200)]
      return Effect.gen(function* () {
        const instructions = yield* SkillInstructions.Service
        const context = instructions.load(
          PermissionPolicy.fromRules([{ action: "skill", resource: "denied", effect: "deny" }]),
          { lazyCodeMode: true },
        )
        const initialized = yield* context.pipe(Effect.flatMap(readInitial))
        expect(initialized.text).toStartWith(SkillInstructions.lazyGuidance)
        expect(initialized.text.split("search to see what it covers:\n")[1]!.split("\n")).toEqual(
          many(200).map((skill) => skill.id),
        )

        skills = [...many(200).slice(1), described("added")]
        expect((yield* context.pipe(Effect.flatMap((next) => readUpdate(next, initialized)))).text).toBe(
          [
            "New skills are available in addition to those previously listed:",
            "added",
            "The following skill IDs are no longer available and must not be used: skill-00000.",
          ].join("\n"),
        )
      }).pipe(Effect.provide(layer(() => skills, "skill_lazy,skill_ids")))
    })

    it.effect("omits instructions in full Code Mode when every skill is denied", () =>
      Effect.gen(function* () {
        const instructions = yield* SkillInstructions.Service
        const policy = PermissionPolicy.fromRules([
          { action: "skill", resource: "effect", effect: "deny" },
          { action: "skill", resource: "debugging", effect: "deny" },
        ])
        const initialized = yield* instructions
          .load(policy, { lazyCodeMode: true })
          .pipe(Effect.flatMap(readInitial))
        expect(initialized.text).toBe("")
      }).pipe(Effect.provide(layer(() => [effect, described("debugging")], "skill_lazy"))),
    )

    it.effect("tells skills that share a name apart when the list has any", () =>
      Effect.gen(function* () {
        const initialized = yield* load.pipe(Effect.flatMap(readInitial))
        expect(initialized.text).toContain(
          [
            "",
            Skill.sharedNames,
            "Available skills:",
            "commercial-legal:customize: Description of commercial-legal:customize",
            "ip-legal:customize: Description of ip-legal:customize",
            "",
          ].join("\n"),
        )
      }).pipe(
        Effect.provide(
          layer(() => [described("ip-legal:customize"), described("commercial-legal:customize")], "skill_lazy"),
        ),
      ),
    )

    it.effect("drops the descriptions before it leaves out a skill", () =>
      Effect.gen(function* () {
        expect((yield* lines(many(1_000)))[999]).toBe("skill-00999: Description of skill-00999")

        const ids = yield* lines(many(3_000))
        expect(ids).toHaveLength(3_000)
        expect(ids[2_999]).toBe("skill-02999")

        const cut = yield* lines(many(10_000))
        expect(cut.slice(-2)).toEqual([
          "skill-06665",
          "(3334 more skills are not listed. Search to find them.)",
        ])
      }),
    )

    it.effect("applies the same limit to skills added during the session", () => {
      let skills = [effect]
      return Effect.gen(function* () {
        const initialized = yield* load.pipe(Effect.flatMap(readInitial))
        skills = [effect, described("debugging")]
        const one = yield* load.pipe(Effect.flatMap((context) => readUpdate(context, initialized)))
        expect(one.text).toBe(
          "New skills are available in addition to those previously listed:\ndebugging: Description of debugging",
        )

        skills = [effect, described("debugging"), ...many(3_000)]
        const added = yield* load.pipe(Effect.flatMap((context) => readUpdate(context, one)))
        expect(added.text).toStartWith(
          "New skills are available in addition to those previously listed:\nskill-00000\nskill-00001\n",
        )

        skills = [described("debugging"), ...many(3_000)]
        const removed = yield* load.pipe(Effect.flatMap((context) => readUpdate(context, added)))
        expect(removed.text).toBe("The following skill IDs are no longer available and must not be used: effect.")
      }).pipe(Effect.provide(layer(() => skills, "skill_lazy")))
    })

    it.effect("announces a changed description only when its short form changes", () => {
      const start = "Build applications with Effect, the TypeScript library for typed errors, services and concurrency."
      let skills = [described("effect", `${start} Use when a file imports effect. Covers v3.`)]
      return Effect.gen(function* () {
        const initialized = yield* load.pipe(Effect.flatMap(readInitial))
        skills = [
          Skill.Info.make({
            ...described("effect", `${start} Use when a file imports effect. Covers v3.`),
            name: Skill.Name.make("Effect 4"),
          }),
        ]
        expect(yield* load.pipe(Effect.flatMap((context) => readUpdate(context, initialized)))).toMatchObject({
          changed: false,
          text: "",
        })

        skills = [described("effect", `${start} Use when a file imports Schema.`)]
        expect((yield* load.pipe(Effect.flatMap((context) => readUpdate(context, initialized)))).text).toBe(
          [
            "The following skills have changed. Each entry replaces the previously listed skill with the same ID:",
            "effect: Build applications with Effect, the… Use when a file imports Schema.",
          ].join("\n"),
        )
      }).pipe(Effect.provide(layer(() => skills, "skill_lazy")))
    })

    it.effect("restates the whole list when skill_lazy changes during a session", () =>
      Effect.gen(function* () {
        const eager = yield* load.pipe(Effect.provide(layer(() => [effect], "-skill_lazy")))
        const lazy = yield* load.pipe(Effect.provide(layer(() => [effect], "skill_lazy")))
        const before = yield* readInitial(eager)
        const after = yield* readInitial(lazy)
        expect((yield* readUpdate(lazy, before)).text).toBe(after.text)
        expect((yield* readUpdate(eager, after)).text).toBe(before.text)
        expect(before.text).toContain("<available_skills>")
        expect(after.text).toBe([...intro, "effect: Build applications with Effect"].join("\n") + reminder)
      }),
    )
  })

  it.effect("keeps the full description when skill_lazy is off", () => {
    const long = Skill.Info.make({
      id: Skill.ID.make("long"),
      name: Skill.Name.make("Long"),
      description: "a".repeat(57) + " detail that belongs behind a query",
      path: AbsolutePath.make(path.resolve("/skills/long/SKILL.md")),
      content: "Long guidance",
    })
    return Effect.gen(function* () {
      const instructions = yield* SkillInstructions.Service
      const initialized = yield* instructions.load(PermissionPolicy.empty).pipe(Effect.flatMap(readInitial))
      expect(initialized.text).toContain(`<description>${long.description}</description>`)
    }).pipe(Effect.provide(layer(() => [long])))
  })

  it.effect("tells skills that share a name apart when the list has any", () => {
    const customize = Skill.Info.make({ ...effect, id: Skill.ID.make("ip-legal:customize") })
    const initial = (skills: Skill.Info[]) =>
      Effect.gen(function* () {
        const instructions = yield* SkillInstructions.Service
        return (yield* instructions.load(PermissionPolicy.empty).pipe(Effect.flatMap(readInitial))).text
      }).pipe(Effect.provide(layer(() => skills)))
    return Effect.gen(function* () {
      expect(yield* initial([effect, customize])).toContain(`${Skill.sharedNames}\n<available_skills>`)
      expect(yield* initial([effect])).not.toContain(Skill.sharedNames)
    })
  })

  it.effect("hides a skill denied by another of its names", () => {
    const customize = Skill.Info.make({ ...effect, id: Skill.ID.make("ip-legal:customize") })
    return Effect.gen(function* () {
      const instructions = yield* SkillInstructions.Service
      const policy = PermissionPolicy.fromRules([{ action: "skill", resource: "customize", effect: "deny" }])
      const initialized = yield* instructions.load(policy).pipe(Effect.flatMap(readInitial))
      expect(initialized.text).toContain("<id>effect</id>")
      expect(initialized.text).not.toContain("ip-legal")
    }).pipe(Effect.provide(layer(() => [effect, customize], undefined, new Map([[customize.id, ["customize"]]]))))
  })

  it.effect("keeps the standard guidance while still explaining repeated names", () => {
    const customize = Skill.Info.make({ ...effect, id: Skill.ID.make("ip-legal:customize") })
    return Effect.gen(function* () {
      const instructions = yield* SkillInstructions.Service
      const initialized = yield* instructions.load(PermissionPolicy.empty).pipe(Effect.flatMap(readInitial))
      expect(initialized.text).toContain(
        [
          "Skills provide specialized instructions and workflows for specific tasks.",
          "Use the skill tool to load a skill when a task matches its description.",
          "The user may also invoke a skill directly. When that happens, its instructions appear in the conversation as a <skill_content> block, the same shape the skill tool returns. A skill that is already present this way does not need to be invoked again.",
          Skill.sharedNames,
        ].join("\n"),
      )
      expect(initialized.text).not.toContain("You MUST look through the skills below")
    }).pipe(Effect.provide(layer(() => [effect, customize])))
  })

  it.effect("announces added and removed skills as deltas without restating the list", () => {
    const agent = Agent.Info.make(Agent.Info.default(build))
    const debugging = Skill.Info.make({
      id: Skill.ID.make("debugging"),
      name: Skill.Name.make("Debugging"),
      description: "Diagnose hard bugs",
      path: AbsolutePath.make(path.resolve("/skills/debugging/SKILL.md")),
      content: "Debugging guidance",
    })
    let skills = [effect]
    return Effect.gen(function* () {
      const instructions = yield* SkillInstructions.Service
      const initialized = yield* instructions
        .load(PermissionPolicy.fromRules(agent.permissions))
        .pipe(Effect.flatMap(readInitial))

      skills = [effect, debugging]
      const added = yield* instructions
        .load(PermissionPolicy.fromRules(agent.permissions))
        .pipe(Effect.flatMap((context) => readUpdate(context, initialized)))
      expect(added.text).toBe(
        [
          "New skills are available in addition to those previously listed:",
          "  <skill>",
          "    <id>debugging</id>",
          "    <name>Debugging</name>",
          "    <description>Diagnose hard bugs</description>",
          "  </skill>",
        ].join("\n"),
      )

      skills = [debugging]
      const removed = yield* instructions
        .load(PermissionPolicy.fromRules(agent.permissions))
        .pipe(Effect.flatMap((context) => readUpdate(context, added)))
      expect(removed.text).toBe("The following skill IDs are no longer available and must not be used: effect.")
    }).pipe(Effect.provide(layer(() => skills)))
  })

  it.effect("renders only the changed skill when a description changes", () => {
    const agent = Agent.Info.make(Agent.Info.default(build))
    let skills = [effect]
    return Effect.gen(function* () {
      const instructions = yield* SkillInstructions.Service
      const initialized = yield* instructions
        .load(PermissionPolicy.fromRules(agent.permissions))
        .pipe(Effect.flatMap(readInitial))

      skills = [Skill.Info.make({ ...effect, description: "Build applications with Effect v4" })]
      const changed = yield* instructions
        .load(PermissionPolicy.fromRules(agent.permissions))
        .pipe(Effect.flatMap((context) => readUpdate(context, initialized)))
      expect(changed.text).toBe(
        [
          "The following skills have changed. Each entry replaces the previously listed skill with the same ID:",
          "  <skill>",
          "    <id>effect</id>",
          "    <name>Effect</name>",
          "    <description>Build applications with Effect v4</description>",
          "  </skill>",
        ].join("\n"),
      )
    }).pipe(Effect.provide(layer(() => skills)))
  })

  it.effect("omits instructions when the selected agent denies all skills", () => {
    const agent = Agent.Info.make({
      ...Agent.Info.default(build),
      permissions: [{ action: "skill", resource: "*", effect: "deny" }],
    })
    return Effect.gen(function* () {
      const instructions = yield* SkillInstructions.Service
      expect(
        (yield* instructions.load(PermissionPolicy.fromRules(agent.permissions)).pipe(Effect.flatMap(readInitial)))
          .text,
      ).toBe("")
    }).pipe(Effect.provide(layer(() => [effect])))
  })

  it.effect("omits instructions when a resource-specific denial follows the global denial", () => {
    const agent = Agent.Info.make({
      ...Agent.Info.default(build),
      permissions: [
        { action: "skill", resource: "*", effect: "deny" },
        { action: "skill", resource: "hidden", effect: "deny" },
      ],
    })
    return Effect.gen(function* () {
      const instructions = yield* SkillInstructions.Service
      expect(
        (yield* instructions.load(PermissionPolicy.fromRules(agent.permissions)).pipe(Effect.flatMap(readInitial)))
          .text,
      ).toBe("")
    }).pipe(Effect.provide(layer(() => [effect])))
  })

  it.effect("retains specifically allowed skills after a global denial", () => {
    const agent = Agent.Info.make({
      ...Agent.Info.default(build),
      permissions: [
        { action: "skill", resource: "*", effect: "deny" },
        { action: "skill", resource: "effect", effect: "allow" },
      ],
    })
    return Effect.gen(function* () {
      const instructions = yield* SkillInstructions.Service
      expect(
        (yield* instructions.load(PermissionPolicy.fromRules(agent.permissions)).pipe(Effect.flatMap(readInitial)))
          .text,
      ).toContain("<name>Effect</name>")
    }).pipe(Effect.provide(layer(() => [effect])))
  })

  it.effect("omits instructions when a specifically allowed skill is denied again", () => {
    const agent = Agent.Info.make({
      ...Agent.Info.default(build),
      permissions: [
        { action: "skill", resource: "*", effect: "deny" },
        { action: "skill", resource: "effect", effect: "allow" },
        { action: "skill", resource: "effect", effect: "deny" },
      ],
    })
    return Effect.gen(function* () {
      const instructions = yield* SkillInstructions.Service
      expect(
        (yield* instructions.load(PermissionPolicy.fromRules(agent.permissions)).pipe(Effect.flatMap(readInitial)))
          .text,
      ).toBe("")
    }).pipe(Effect.provide(layer(() => [effect])))
  })
})
