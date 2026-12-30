import { afterAll, describe, expect, it } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { Effect, Layer } from "effect"
import { AppNodeBuilder } from "@quati/core/effect/app-node-builder"
import { ContextIndex } from "@quati/core/context-index/service"
import { ContextIndexSkill } from "@quati/core/context-index/skill"
import { Flag } from "@quati/core/flag"
import { Location } from "@quati/core/location"
import { AbsolutePath } from "@quati/core/schema"
import { Skill as SkillSchema } from "@quati/schema/skill"
import { Global } from "@quati/util/global"
import { LayerNode } from "@quati/util/effect/layer-node"
import { location } from "./fixture/location"
import { testEffect } from "./lib/effect"

describe("ContextIndexSkill.sections", () => {
  it("splits markdown headings into sections and keeps the preamble under the fallback title", () => {
    const parsed = ContextIndexSkill.sections(
      "Intro line\n\n# Overview\nBody one\n\n## Rollback procedure ##\nRun the rollback\n",
      "Deploy",
    )
    expect(parsed).toEqual([
      { title: "Deploy", body: "Intro line" },
      { title: "Overview", body: "# Overview\nBody one" },
      { title: "Rollback procedure", body: "## Rollback procedure ##\nRun the rollback" },
    ])
  })

  it("ignores headings inside code fences and handles CRLF and empty input", () => {
    const parsed = ContextIndexSkill.sections(
      "# Setup\r\n\r\n```bash\r\n# not a heading\r\n```\r\n\r\n~~~md\r\n## also not\r\n~~~\r\n\r\n## Usage\r\nUse it\r\n",
      "Skill",
    )
    expect(parsed.map((section) => section.title)).toEqual(["Setup", "Usage"])
    expect(parsed[0]!.body).toContain("# not a heading")
    expect(parsed[0]!.body).toContain("## also not")
    expect(parsed[1]!.body).toBe("## Usage\nUse it")
  })

  it("falls back to one section when the skill has no heading", () => {
    expect(ContextIndexSkill.sections("Just instructions\nSecond line", "Plain")).toEqual([
      { title: "Plain", body: "Just instructions\nSecond line" },
    ])
    expect(ContextIndexSkill.sections("   \n", "Plain")).toEqual([])
  })
})

const data = mkdtempSync(path.join(os.tmpdir(), "quati-context-index-skill-"))
afterAll(() => rmSync(data, { recursive: true, force: true }))

const project = location({ directory: AbsolutePath.make("/project-skill-indexed") })
const indexed = testEffect(
  AppNodeBuilder.build(LayerNode.group([ContextIndex.node]), [
    Global.node.replace(
      Layer.succeed(Global.Service, Global.Service.of(Global.make({ data, config: data, tmp: data }))),
    ),
    Location.node.replace(Layer.succeed(Location.Service, Location.Service.of(project))),
    Flag.node.replace(Flag.testLayer([], { overrides: "context_index" })),
  ]) as unknown as Layer.Layer<unknown, never>,
)

const skill = (id: string, name = id) =>
  SkillSchema.Info.make({
    id: SkillSchema.ID.make(id),
    name: SkillSchema.Name.make(name),
    path: AbsolutePath.make("/skills/" + id + "/SKILL.md"),
    content: "",
  })

describe("ContextIndexSkill.capture", () => {
  indexed.effect("stores sections as content and search returns the exact section text", () =>
    Effect.gen(function* () {
      const index = yield* ContextIndex.Service
      const body = "# Deploy\n\nUse the blue rollout.\n\n## Rollback\n\nRun rollback_walrus when the canary fails.\n"
      const captured = yield* ContextIndexSkill.capture({ index, skill: skill("deploy", "Deploy guide"), content: body })
      expect(captured).toMatchObject({ status: "added", chunks: 2 })

      const hits = yield* index.search({ query: "rollback_walrus" })
      expect(hits).toHaveLength(1)
      expect(hits[0]).toMatchObject({
        source: "skill:deploy",
        title: "Rollback",
        content: "## Rollback\n\nRun rollback_walrus when the canary fails.",
      })
      expect(hits[0]?.pointer).toBeUndefined()
      expect(hits[0]?.snippet).toContain("rollback_walrus")

      yield* ContextIndexSkill.capture({
        index,
        skill: skill("deploy", "Deploy guide"),
        content: "# Deploy\n\nUse the green rollout only.\n",
      })
      expect(yield* index.search({ query: "rollback_walrus" })).toEqual([])
      const updated = yield* index.search({ query: "green" })
      expect(updated[0]).toMatchObject({
        source: "skill:deploy",
        content: "# Deploy\n\nUse the green rollout only.",
      })
    }),
  )

  indexed.effect("refuses a skill from a generated or vendored path", () =>
    Effect.gen(function* () {
      const index = yield* ContextIndex.Service
      const before = yield* index.stats()
      const vendored = { ...skill("vendored"), path: AbsolutePath.make("/project/vendor/skills/deploy/SKILL.md") }
      expect(yield* ContextIndexSkill.capture({ index, skill: vendored, content: "# Deploy\nVendor text" })).toMatchObject({
        status: "refused",
      })
      expect(yield* index.stats()).toEqual(before)
    }),
  )

  indexed.effect("refuses an empty skill without touching the index", () =>
    Effect.gen(function* () {
      const index = yield* ContextIndex.Service
      const before = yield* index.stats()
      expect(
        yield* ContextIndexSkill.capture({ index, skill: skill("blank", "Blank"), content: "   \n" }),
      ).toEqual({ status: "refused", reason: "no text to index" })
      expect(yield* index.stats()).toEqual(before)
    }),
  )
})
