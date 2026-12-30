export * as SkillSearch from "./search.js"

import { rankByText } from "@quati/codemode"
import type { Skill } from "../skill.js"

export const limit = 5

const unaccented = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
const clauses = (text: string) =>
  text
    .split(/[\n.;?!,]+|\s+(?:and|e)\s+/i)
    .map((clause) => clause.trim())
    .filter((clause) => clause.length > 0)

export const eligible = (skills: ReadonlyArray<Skill.Info>) =>
  skills.filter(
    (skill): skill is Skill.Info & { description: string } =>
      skill.description !== undefined && skill.autoinvoke !== false,
  )

export const rank = (skills: ReadonlyArray<Skill.Info>, query: string) =>
  rankByText(eligible(skills), unaccented(query), (skill) => ({
    id: unaccented(skill.id),
    name: unaccented(skill.name),
    description: unaccented(skill.description),
  }))

/** Ranks every clause of a multi-part request and interleaves the results, keeping each skill once. */
export const suggest = (skills: ReadonlyArray<Skill.Info>, text: string, max = Number.POSITIVE_INFINITY) => {
  const available = eligible(skills)
  const ranked = clauses(text).map((clause) =>
    rankByText(available, unaccented(clause), (skill) => ({
      id: unaccented(skill.id),
      name: unaccented(skill.name),
      description: unaccented(skill.description),
    })),
  )
  const seen = new Set<Skill.ID>()
  const result: Array<Skill.Info & { description: string }> = []
  const longest = Math.max(0, ...ranked.map((items) => items.length))
  for (let index = 0; index < longest && result.length < max; index++) {
    for (const items of ranked) {
      const skill = items[index]
      if (skill === undefined || seen.has(skill.id)) continue
      seen.add(skill.id)
      result.push(skill)
      if (result.length >= max) break
    }
  }
  return result
}
