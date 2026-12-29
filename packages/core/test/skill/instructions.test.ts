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

const layer = (list: () => Skill.Info[], overrides?: string) =>
  AppNodeBuilder.build(SkillInstructions.node, [
    Skill.node.replace(Layer.mock(Skill.Service, { list: () => Effect.succeed(list()) })),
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

  it.effect("shortens a description to one line when skill_lazy is on", () => {
    const long = Skill.Info.make({
      id: Skill.ID.make("long"),
      name: Skill.Name.make("Long"),
      description: "a".repeat(57) + " detail that belongs behind a query",
      path: AbsolutePath.make(path.resolve("/skills/long/SKILL.md")),
      content: "Long guidance",
    })
    const endless = Skill.Info.make({
      id: Skill.ID.make("endless"),
      name: Skill.Name.make("Endless"),
      description: "x".repeat(160),
      path: AbsolutePath.make(path.resolve("/skills/endless/SKILL.md")),
      content: "Endless guidance",
    })
    const emoji = Skill.Info.make({
      id: Skill.ID.make("emoji"),
      name: Skill.Name.make("Emoji"),
      description: "e".repeat(59) + "😀 tail",
      path: AbsolutePath.make(path.resolve("/skills/emoji/SKILL.md")),
      content: "Emoji guidance",
    })
    return Effect.gen(function* () {
      const instructions = yield* SkillInstructions.Service
      const initialized = yield* instructions.load(PermissionPolicy.empty).pipe(Effect.flatMap(readInitial))
      expect(initialized.text).toContain(`<description>${"a".repeat(57)}…</description>`)
      expect(initialized.text).toContain(`<description>${"x".repeat(60)}…</description>`)
      expect(initialized.text).toContain(`<description>${"e".repeat(59)}😀…</description>`)
      expect(initialized.text).not.toContain("belongs behind a query")
      expect(initialized.text).not.toContain("tail")
    }).pipe(Effect.provide(layer(() => [long, endless, emoji], "skill_lazy")))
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
