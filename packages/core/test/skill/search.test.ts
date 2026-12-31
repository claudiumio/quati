import { describe, expect, test } from "bun:test"
import { AbsolutePath } from "@quati/core/schema"
import { Skill } from "@quati/core/skill"
import { SkillSearch } from "@quati/core/skill/search"

const info = (id: string, description: string) =>
  Skill.Info.make({
    id: Skill.ID.make(id),
    name: Skill.Name.make(id),
    description,
    path: AbsolutePath.make(`/skills/${id}/SKILL.md`),
    content: `# ${id}`,
  })

const skills = [
  info(
    "improve-animations",
    "Survey a codebase's animation and motion code and produce a prioritized audit and implementation plans",
  ),
  info("sandbox-stable", "Build Cloudflare Sandbox apps on the stable package"),
  info("security-review", "Security code review for vulnerabilities"),
  info("code-review", "Review code changes for security and correctness"),
  info("docs", "Write documentation and guides for users"),
  info("migrations", "Plan database migrations safely"),
  info("contracts", "Review legal contracts"),
]

const ids = (text: string) => SkillSearch.suggest(skills, text, 5).map((skill) => String(skill.id))

describe("SkillSearch.suggest", () => {
  test("ranks a Portuguese request against English descriptions", () => {
    expect(
      ids(
        "Faça uma auditoria de animações e movimento no app desktop em packages/desktop e me dê um plano priorizado de melhorias.",
      )[0],
    ).toBe("improve-animations")
    expect(ids("Faça uma revisão de segurança procurando vulnerabilidades neste código.").slice(0, 2)).toEqual([
      "security-review",
      "code-review",
    ])
  })

  test("matches a whole multi-part request instead of interleaving short clauses", () => {
    expect(ids("Write documentation and plan database migrations").slice(0, 2)).toEqual(["migrations", "docs"])
  })

  test("matches cognates and ignores function words", () => {
    expect(ids("documentacao")[0]).toBe("docs")
    expect(ids("Say hello without a skill")).toEqual([])
  })
})
