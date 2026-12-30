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
      "You MUST look for a skill before you start on each new request from the user, and load the one that fits before you do anything else:",
      "1. If an ID below clearly matches the request, load it with the skill tool.",
      "2. Otherwise, you MUST search for what the request needs with the skill tool's query. Use English keywords, such as \"review contract\", and search again in the user's language if nothing fits. Load the result that fits.",
      "3. Continue without a skill only after a search finds nothing that fits. A vague or missing ID below does not mean that no skill exists.",
      "Do not be lazy about this. Already knowing how to do the task, the task looking simple, or saving a step is never a reason to skip the search.",
      "Only small talk, a follow-up that continues the same work, and a skill already loaded in this conversation need no search.",
      "The user may also invoke a skill directly. When that happens, its instructions appear in the conversation as a <skill_content> block, the same shape the skill tool returns. A skill that is already present this way does not need to be invoked again.",
      "Available skill IDs:",
    ]
    const described = (id: string) =>
      Skill.Info.make({
        id: Skill.ID.make(id),
        name: Skill.Name.make(`Name of ${id}`),
        description: `Description of ${id}`,
        path: AbsolutePath.make(path.resolve(`/skills/${id}/SKILL.md`)),
        content: `${id} guidance`,
      })
    const many = Array.from({ length: 1000 }, (_, index) => described(`skill-${String(index).padStart(4, "0")}`))
    const load = Effect.gen(function* () {
      const instructions = yield* SkillInstructions.Service
      return yield* instructions.load(
        PermissionPolicy.fromRules([{ action: "skill", resource: "denied", effect: "deny" }]),
      )
    })

    it.effect("lists only the IDs of skills the model may invoke", () =>
      Effect.gen(function* () {
        const initialized = yield* load.pipe(Effect.flatMap(readInitial))
        expect(initialized.text).toBe([...intro, "debugging", "effect"].join("\n"))
      }).pipe(Effect.provide(layer(() => [hidden, denied, manual, effect, described("debugging")], "skill_lazy"))),
    )

    it.effect("tells skills that share a name apart when the list has any", () =>
      Effect.gen(function* () {
        const initialized = yield* load.pipe(Effect.flatMap(readInitial))
        expect(initialized.text).toEndWith(
          `\n${Skill.sharedNames}\nAvailable skill IDs:\ncommercial-legal:customize\nip-legal:customize`,
        )
      }).pipe(
        Effect.provide(
          layer(() => [described("ip-legal:customize"), described("commercial-legal:customize")], "skill_lazy"),
        ),
      ),
    )

    it.effect("stops at 2,000 tokens and counts the skills left out", () =>
      Effect.gen(function* () {
        const initialized = yield* load.pipe(Effect.flatMap(readInitial))
        expect(initialized.text).toEndWith("\nskill-0726\n(273 more skills are not listed. Search to find them.)")
      }).pipe(Effect.provide(layer(() => many, "skill_lazy"))),
    )

    it.effect("applies the same limit to skills added during the session", () => {
      let skills = [effect]
      return Effect.gen(function* () {
        const initialized = yield* load.pipe(Effect.flatMap(readInitial))
        skills = [effect, ...many]
        const added = yield* load.pipe(Effect.flatMap((context) => readUpdate(context, initialized)))
        expect(added.text).toStartWith(
          "New skills are available in addition to those previously listed:\nskill-0000\nskill-0001\n",
        )
        expect(added.text).toEndWith("\nskill-0726\n(273 more skills are not listed. Search to find them.)")

        skills = many
        const removed = yield* load.pipe(Effect.flatMap((context) => readUpdate(context, added)))
        expect(removed.text).toBe("The following skill IDs are no longer available and must not be used: effect.")
      }).pipe(Effect.provide(layer(() => skills, "skill_lazy")))
    })

    it.effect("stays silent when only a name or description changes", () => {
      let skills = [effect]
      return Effect.gen(function* () {
        const initialized = yield* load.pipe(Effect.flatMap(readInitial))
        skills = [Skill.Info.make({ ...effect, name: Skill.Name.make("Effect 4"), description: "Build with v4" })]
        expect(yield* load.pipe(Effect.flatMap((context) => readUpdate(context, initialized)))).toMatchObject({
          changed: false,
          text: "",
        })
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
        expect(after.text).toBe([...intro, "effect"].join("\n"))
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
