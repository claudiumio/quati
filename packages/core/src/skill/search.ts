export * as SkillSearch from "./search.js"

import { rankByText } from "@quati/codemode"
import type { Skill } from "../skill.js"

export const limit = 5

const unaccented = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "")

export const rank = (skills: ReadonlyArray<Skill.Info>, query: string) =>
  rankByText(
    skills.filter(
      (skill): skill is Skill.Info & { description: string } =>
        skill.description !== undefined && skill.autoinvoke !== false,
    ),
    unaccented(query),
    (skill) => ({
      id: unaccented(skill.id),
      name: unaccented(skill.name),
      description: unaccented(skill.description),
    }),
  )
