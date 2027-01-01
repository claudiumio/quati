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
 * IDs of the skills whose instructions these messages hold, in order of first appearance: slash-invoked skills, skills
 * attached to a prompt, and skills the skill tool loaded, directly or from a Code Mode script. Display names can repeat
 * and any tool can return a quoted `<skill_content>` tag, so neither counts as a load.
 */
export const ids = (messages: ReadonlyArray<SessionMessage.Info>) => [
  ...new Set(
    messages.flatMap((message): ReadonlyArray<string> => {
      if (message.type === "skill") return [message.skill]
      if (message.type === "user")
        return (message.skills ?? []).flatMap((skill) => (skill.text === undefined ? [] : [skill.id]))
      if (message.type !== "assistant") return []
      return message.content.flatMap((part) => {
        if (part.type !== "tool" || part.state.status !== "completed") return []
        if (part.name === "skill") return loadedID(part.state.metadata)
        const calls = part.name === "execute" ? part.state.metadata?.toolCalls : undefined
        if (!Array.isArray(calls)) return []
        // A script can load a skill without returning it, and then its instructions never reach the conversation.
        const returned = new Set(part.state.content.flatMap((item) => (item.type === "text" ? namesIn(item.text) : [])))
        return calls.flatMap((call) =>
          isRecord(call) && call.tool === "skill" && isRecord(call.metadata) && returned.has(String(call.metadata.name))
            ? loadedID(call.metadata)
            : [],
        )
      })
    }),
  ),
]

/** The ID the skill tool records on a load; a search or an "already loaded" answer has none. */
const loadedID = (metadata: Readonly<Record<string, unknown>> | undefined) =>
  typeof metadata?.id === "string" ? [metadata.id] : []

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
