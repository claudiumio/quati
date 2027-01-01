import { describe, expect, test } from "bun:test"
import { SkillOutline } from "@quati/core/skill/outline"

const filler = (label: string, lines: number) =>
  Array.from({ length: lines }, (_, index) => `${label} line ${index + 1}`).join("\n")

describe("SkillOutline", () => {
  test("loads a short body whole", () => {
    expect(SkillOutline.outline("# Guide\n\nShort body.", "skill://guide/SKILL.md")).toBeUndefined()
  })

  test("loads a long body without headings whole", () => {
    expect(SkillOutline.outline(filler("no headings", 2_000), "skill://guide/SKILL.md")).toBeUndefined()
  })

  test("lists each heading with its line range and the opening paragraph", () => {
    const body = [
      "# Guide",
      "",
      "Opening paragraph that says what the skill covers.",
      "",
      "## First",
      filler("first", 400),
      "",
      "## Second",
      filler("second", 400),
    ].join("\n")
    const result = SkillOutline.outline(body, "skill://guide/SKILL.md")!
    expect(result).toContain('read({ path: "skill://guide/SKILL.md", offset: <start>, limit: <count> })')
    expect(result).toContain("Opening paragraph that says what the skill covers.")
    expect(result).toContain("# Guide (lines 1-4)")
    expect(result).toContain("## First (lines 5-406)")
    expect(result).toContain("## Second (lines 407-807)")
    expect(result).not.toContain("first line 1")
  })

  test("ignores headings inside fenced code blocks and shifts ranges by the file lines before the body", () => {
    const body = [
      "# Guide",
      "",
      "```md",
      "## Not a heading",
      "```",
      "",
      "## Real",
      filler("real", 600),
    ].join("\n")
    const result = SkillOutline.outline(body, "/skills/guide/SKILL.md", 4)!
    expect(result).not.toContain("Not a heading")
    expect(result).toContain("# Guide (lines 5-10)")
    expect(result).toContain("## Real (lines 11-611)")
    expect(result).toContain("(611 lines)")
  })

  test("keeps an open code block open until a fence with nothing after it", () => {
    const body = ["# Guide", "", "```text", "```js", "# Not a heading", "```", "", "## Real", filler("real", 600)].join("\n")
    const result = SkillOutline.outline(body, "skill://guide/SKILL.md")!
    expect(result).not.toContain("Not a heading")
    expect(result).toContain("# Guide (lines 1-7)")
    expect(result).toContain("## Real (lines 8-608)")
  })

  test("gives the lines of text before the first heading", () => {
    const body = ["Opening paragraph.", "", "A rule with no heading.", "", "## First", filler("first", 600)].join("\n")
    const result = SkillOutline.outline(body, "/skills/guide/SKILL.md", 4)!
    expect(result).toContain("(before the first heading) (lines 5-8)")
    expect(result).toContain("## First (lines 9-609)")
  })
})
