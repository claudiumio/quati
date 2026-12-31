import { expect, test } from "bun:test"
import path from "node:path"
import { SkillPlugin } from "@quati/core/plugin/skill"

const MAX = 8 * 1024

test("shipped skill bodies stay within the 8 KB authoring budget", async () => {
  expect(Buffer.byteLength(SkillPlugin.QuatiContent)).toBeLessThanOrEqual(MAX)
  expect(Buffer.byteLength(SkillPlugin.ReportContent)).toBeLessThanOrEqual(MAX)
  const desktop = await Bun.file(path.join(import.meta.dir, "../../desktop/skills/rune-ui/SKILL.md")).bytes()
  expect(desktop.byteLength).toBeLessThanOrEqual(MAX)
})

test("the quati skill explains the authoring policy and context index configuration", () => {
  expect(SkillPlugin.QuatiContent).toContain("8 KB")
  expect(SkillPlugin.QuatiContent).toContain("references/")
  expect(SkillPlugin.QuatiContent).toContain("compaction.mode")
  expect(SkillPlugin.QuatiContent).toContain("quati.context.search")
})
