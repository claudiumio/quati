export * as ToolLoop from "./tool-loop.js"

import { isDeepStrictEqual } from "node:util"
import type { SessionMessage } from "../message.js"

export const NOTICE_KIND = "tool-loop"
export const LOOP_NOTICE_KIND = "tool-loop-detected"
export const WARN_AT = 3
/** High enough for an agent that polls a slow job with one call per step. */
export const LOOP_AT = 25
const MAX_CYCLE = 4
/** Enough steps to count the longest cycle up to a loop. */
export const HISTORY_LIMIT = LOOP_AT * MAX_CYCLE

export const WARNING =
  "Your last tool calls repeat the same calls with the same input. Their results are already above. Do not make them again unless you expect a different result: use what you have, try a different approach, or tell the user what is blocking you."

export const LOOP_NOTICE = `Loop detected: the same tool calls ran ${LOOP_AT} times in a row, so you were interrupted. Decide whether this is intended. If the user or a skill asked for the repetition, or you are waiting on something, you may continue; prefer one call that waits or runs the whole loop. Otherwise change your approach, or tell the user what is blocking you. If another loop is detected before the next user message, your turn ends.`

/**
 * How many times in a row a turn's messages end with the same steps, for cycles of up to four steps. Fractional while
 * a cycle is under way. Compares calls only: results of the same call can differ in timings alone.
 */
export const repeats = (messages: ReadonlyArray<SessionMessage.Info>) => {
  const steps = messages.flatMap((message) => {
    if (message.type !== "assistant") return []
    const calls = message.content.flatMap((item) => (item.type === "tool" ? [[item.name, item.state.input]] : []))
    return calls.length > 0 ? [calls] : []
  })
  return Math.max(
    ...Array.from({ length: MAX_CYCLE }, (_, index) => {
      const cycle = index + 1
      const broken = steps.findLastIndex(
        (step, at) => at + cycle < steps.length && !isDeepStrictEqual(step, steps[at + cycle]),
      )
      return (steps.length - 1 - broken) / cycle
    }),
  )
}

/** Whether the latest tool calls already have their warning, as when a step is prepared again. */
export const warned = (messages: ReadonlyArray<SessionMessage.Info>) =>
  messages
    .slice(
      messages.findLastIndex(
        (message) => message.type === "assistant" && message.content.some((item) => item.type === "tool"),
      ) + 1,
    )
    .some((message) => message.type === "synthetic" && message.metadata?.notice === NOTICE_KIND)
