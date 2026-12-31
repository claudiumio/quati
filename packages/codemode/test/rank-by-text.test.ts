import { expect, test } from "bun:test"
import { rankByText } from "../src/index.js"

const skills = [
  { id: "code-review", name: "code-review", description: "Review code changes for security and correctness" },
  { id: "review", name: "review", description: "Review a vendor agreement" },
  { id: "nda-review", name: "NDA check", description: "Check a confidentiality agreement before signing" },
  { id: "create-viz", name: "create-viz", description: "Create charts from data" },
]
const ids = (query: string) => rankByText(skills, query, (skill) => skill).map((skill) => skill.id)

test("ranks by relevance and accepts words that match nothing", () => {
  expect(ids("check an NDA for my startup")[0]).toBe("nda-review")
  expect(ids("make a chart")[0]).toBe("create-viz")
})

test("puts an exact ID first", () => expect(ids(" NDA-review ")[0]).toBe("nda-review"))

test("returns nothing without a matching word", () => {
  expect(ids("???")).toEqual([])
  expect(ids("kubernetes")).toEqual([])
})

const looseSkills = [
  { id: "improve-animations", name: "improve-animations", description: "Audit animation and motion code and plan improvements" },
  { id: "sandbox-stable", name: "sandbox-stable", description: "Build Cloudflare Sandbox apps on the stable package" },
]
const looseIds = (query: string, options?: Parameters<typeof rankByText>[3]) =>
  rankByText(looseSkills, query, (skill) => skill, options).map((skill) => skill.id)

test("cross-language matching finds cognates behind stopwords", () => {
  expect(looseIds("auditoria de animacoes no app")).toEqual(["sandbox-stable"])
  expect(
    looseIds("auditoria de animacoes no app", {
      stopwords: new Set(["de", "no"]),
      minWordLength: 2,
      crossLanguage: true,
    })[0],
  ).toBe("improve-animations")
})

test("cross-language matching accepts a word prefix and a close spelling", () => {
  expect(looseIds("documentacao", { crossLanguage: true })).toEqual([])
  const docs = [{ id: "docs", name: "docs", description: "Write documentation and guides" }]
  expect(rankByText(docs, "documentacao", (skill) => skill, { crossLanguage: true })[0]?.id).toBe("docs")
  expect(looseIds("animacoes", { crossLanguage: true })[0]).toBe("improve-animations")
})
