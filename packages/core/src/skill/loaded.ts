export * as SkillLoaded from "./loaded.js"

import type { SessionRequestMessage } from "@quati/plugin/effect/session"
import { isRecord } from "@quati/util/record"
import type { SessionMessage } from "../session/message.js"

/** Skill names in `<skill_content name="...">` blocks, bare or JSON-escaped inside a Code Mode result. */
export const namesIn = (text: string) => {
  const names: string[] = []
  for (const match of text.matchAll(/<skill_content name=\\?"([^"\\]+)\\?"/g)) names.push(match[1]!)
  return names
}

/**
 * Skill names present in these messages, in order of first appearance: slash-invoked skills, skills attached to a
 * prompt, and skills a tool result loaded.
 */
export const names = (messages: ReadonlyArray<SessionMessage.Info>) => {
  const found = new Set<string>()
  const collect = (text: string) => {
    for (const name of namesIn(text)) found.add(name)
  }
  for (const message of messages) {
    if (message.type === "skill") {
      found.add(String(message.name))
      continue
    }
    if (message.type === "user") {
      for (const skill of message.skills ?? []) {
        found.add(String(skill.name))
        if (skill.text !== undefined) collect(skill.text)
      }
      continue
    }
    if (message.type !== "assistant") continue
    for (const part of message.content) {
      if (part.type !== "tool" || part.state.status !== "completed") continue
      for (const item of part.state.content) if (item.type === "text") collect(item.text)
    }
  }
  return [...found]
}

/**
 * Skill names present in request messages, including those a tool result loaded. A compaction checkpoint's recent
 * context holds truncated tool results, not the skill's instructions, so it is left out.
 */
export const requestNames = (messages: ReadonlyArray<SessionRequestMessage>) => {
  const found = new Set<string>()
  const collect = (text: string) => {
    for (const name of namesIn(text)) found.add(name)
  }
  for (let index = messages.length - 1; index >= 0; index--) {
    for (const part of messages[index]!.content) {
      if (part.type === "text") {
        collect(part.text.replace(/<recent-context>[\s\S]*?<\/recent-context>/g, ""))
        continue
      }
      if (part.type !== "tool-result") continue
      const value = part.result.type === "content" ? part.result.value : [part.result.value]
      for (const item of value) {
        if (typeof item === "string") collect(item)
        else if (isRecord(item) && typeof item.text === "string") collect(item.text)
      }
    }
  }
  return found
}
