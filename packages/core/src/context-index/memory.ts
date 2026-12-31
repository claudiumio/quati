export * as ContextIndexMemory from "./memory.js"

import type { SessionMessage } from "../session/message.js"
import { SessionRecentText } from "../session/recent-text.js"
import { Cause, Effect } from "effect"
import type { Interface } from "./service.js"

/** How much of one message's text stays searchable in the index; the full message lives in session history. */
export const MaxProjectionBytes = 16 * 1024
const MaxLineChars = 512

export const prefix = (sessionID: string) => `memory:${sessionID}:`
export const source = (sessionID: string, messageID: string) => `${prefix(sessionID)}${messageID}`

const title = (message: SessionMessage.Info) => {
  switch (message.type) {
    case "user":
      return "User"
    case "assistant":
      return "Assistant"
    case "synthetic":
      return "Synthetic"
    case "shell":
      return "Shell"
    case "skill":
      return "Skill"
    case "location-switched":
      return "Location"
    case "compaction":
      return "Compaction summary"
    default:
      return "Message"
  }
}

/** Exact message text as the transcript shows it, used both for indexing and to resolve a hit unchanged. */
export const text = (message: SessionMessage.Info) => {
  if (message.type === "compaction")
    return message.status === "completed" && message.summary.trim() !== ""
      ? `[Previous compaction summary]:\n${message.summary}`
      : ""
  return SessionRecentText.messageToText(message, { full: true })
}

/** Bounds a message's searchable projection while sampling lines across its whole length. */
export function projection(input: string, budget = MaxProjectionBytes) {
  if (Buffer.byteLength(input) <= budget) return input
  let lines = input.split(/\r?\n/).map((line) => (line.length > MaxLineChars ? line.slice(0, MaxLineChars) : line))
  let stride = 2
  while (true) {
    const joined = lines.join("\n")
    if (Buffer.byteLength(joined) <= budget || lines.length <= 2) return clip(joined, budget)
    lines = lines.filter((_, index) => index % stride === 0 || index === lines.length - 1)
    stride *= 2
  }
}

function clip(input: string, budget: number) {
  if (Buffer.byteLength(input) <= budget) return input
  let used = 0
  let output = ""
  for (const character of input) {
    const size = Buffer.byteLength(character)
    if (used + size > budget - 3) break
    output += character
    used += size
  }
  return output === "" ? "" : `${output}…`
}

const unavailable = new Set([
  "the context index is turned off",
  "this SQLite cannot build a full-text index",
  "the index file could not be opened",
  "the index write failed",
])

export type CaptureResult =
  | { readonly status: "indexed"; readonly messages: number }
  | { readonly status: "unavailable"; readonly reason: string }

/**
 * Stores each discarded message as a pointer source: a bounded projection is searchable in the index, and the exact
 * text stays in session history. One source per message keeps re-indexing idempotent.
 */
export const capture = Effect.fn("ContextIndexMemory.capture")(function* (input: {
  readonly index: Interface
  readonly sessionID: string
  readonly messages: ReadonlyArray<SessionMessage.Info>
}): Effect.fn.Return<CaptureResult> {
  const run = Effect.gen(function* () {
    let count = 0
    for (const message of input.messages) {
      const body = text(message).trim()
      if (body === "") continue
      const result = yield* input.index.add({
        source: source(input.sessionID, message.id),
        kind: "pointer",
        chunks: [{ title: title(message), body: projection(body) }],
      })
      if (result.status === "added") {
        count++
        continue
      }
      if (unavailable.has(result.reason)) return { status: "unavailable", reason: result.reason } as const
    }
    return { status: "indexed", messages: count } as const
  })
  return yield* run.pipe(
    Effect.catchCause((cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.interrupt
        : Effect.logWarning("failed to store compacted transcript in the context index", { cause }).pipe(
            Effect.as({ status: "unavailable", reason: "the index write failed" } as const),
          ),
    ),
  )
})
