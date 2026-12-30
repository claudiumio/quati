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
