export * as SubagentCompletion from "./subagent-completion.js"

import { Effect } from "effect"
import { BackgroundResult } from "./background-result.js"
import type { Job } from "../job.js"
import type { SessionBackground } from "./background.js"
import type { SessionMessage } from "./message.js"
import type { SessionSchema } from "./schema.js"

export const NO_TEXT = "Subagent completed without a text response."

/** A report longer than this is cut to head and tail around a pointer to the child session's transcript. */
export const MAX_REPORT_BYTES = 8 * 1024

const size = (bytes: number) => (bytes >= 1024 ? `${Math.round(bytes / 1024)} KB` : `${bytes} bytes`)

function headBytes(text: string, budget: number) {
  let used = 0
  let out = ""
  for (const character of text) {
    const bytes = Buffer.byteLength(character)
    if (used + bytes > budget) break
    out += character
    used += bytes
  }
  return out
}

function tailBytes(text: string, budget: number) {
  const chars = Array.from(text)
  let used = 0
  const out: string[] = []
  for (let index = chars.length - 1; index >= 0; index--) {
    const character = chars[index]!
    const bytes = Buffer.byteLength(character)
    if (used + bytes > budget) break
    out.push(character)
    used += bytes
  }
  return out.reverse().join("")
}

/** Keeps a large report's start and end and points at where the exact text lives. */
export function boundReport(body: string, childSessionID: SessionSchema.ID, path?: string) {
  const bytes = Buffer.byteLength(body)
  if (bytes <= MAX_REPORT_BYTES) return body
  const note =
    path === undefined
      ? `[Report cut (${size(bytes)} total); full text is in session ${childSessionID}. Read it with quati.session.read({ sessionID: "${childSessionID}" }).]`
      : `[Report cut (${size(bytes)} total); full text saved to ${path}. Read it with read({ path }), or search it with quati.context.search. Full text also stays in session ${childSessionID}.]`
  const half = Math.floor((MAX_REPORT_BYTES - Buffer.byteLength(note) - 4) / 2)
  return `${headBytes(body, half)}\n\n${note}\n\n${tailBytes(body, half)}`
}

export type RunningBackgroundItem = SessionBackground.OutstandingItem

/** A Session handle narrow enough for both Session.Service and SessionExecution to deliver a report. */
export interface SyntheticSession<E = never> {
  readonly synthetic: (input: {
    readonly id?: SessionMessage.ID
    readonly sessionID: SessionSchema.ID
    readonly text: string
    readonly description?: string
    readonly metadata?: SessionSchema.Metadata
  }) => Effect.Effect<unknown, E>
}

export function text(message: SessionMessage.Info | undefined) {
  if (message?.type !== "assistant") return NO_TEXT
  return texts([message])
}

/** Joins the text of one or more assistant messages in order with a blank line, or NO_TEXT when none has text. */
export function texts(messages: ReadonlyArray<SessionMessage.Info>) {
  return (
    messages
      .flatMap((message) =>
        message.type === "assistant"
          ? message.content
              .filter((part) => part.type === "text")
              .map((part) => part.text)
              .filter((text) => text.length > 0)
          : [],
      )
      .join("\n\n") || NO_TEXT
  )
}

/** `value` on one line, with runs of whitespace collapsed. */
export const clean = (value: string) => value.replace(/\s+/g, " ").trim()

/** `value` cut to at most `max` characters, ending with an ellipsis when cut, never splitting a surrogate pair. */
export const truncate = (value: string, max: number) => {
  const chars = Array.from(value)
  return chars.length <= max ? value : `${chars.slice(0, max - 1).join("")}…`
}

const STILL_RUNNING = "\n\nBackground work still running:\n"

export function formatBody(
  body: string,
  childSessionID: SessionSchema.ID,
  background?: ReadonlyArray<RunningBackgroundItem>,
): string {
  if (!background || background.length === 0) return body
  return `${body}${STILL_RUNNING}${background.map((item) => line(item, childSessionID)).join("\n")}`
}

/** One running background item as a list line, naming the session it runs in when that is not `owner`. */
export function line(item: RunningBackgroundItem, owner: SessionSchema.ID) {
  const location = item.sessionID !== owner ? `, in ${item.sessionID}` : ""
  if (item.kind === "codemode") return `- Code Mode script (${item.jobID}${location})`
  if (item.kind === "shell") return `- shell (${item.shellID}${location}): ${clean(item.command)}`
  if (item.kind === "image") return `- image (${item.model}${location}): ${item.path}`
  if (item.kind === "video") return `- video (${item.path}${location})`
  return `- subagent (${item.agent}, sessionID: ${item.childSessionID}): ${clean(item.description)}`
}

export const deliver = Effect.fnUntraced(function* <E>(
  sessions: SyntheticSession<E>,
  jobs: Pick<Job.Interface, "completeBackground">,
  input: Pick<Job.Info, "status" | "output" | "error" | "notificationID"> & {
    recovery: Extract<Job.Recovery, { kind: "subagent" }>
  },
  options?: {
    readonly join?: boolean
    /** Saves a report too large for the message and returns the path that holds the exact text. */
    readonly archive?: (body: string) => Effect.Effect<string | undefined>
  },
) {
  if (input.status === "running") return
  const recovery = input.recovery
  const body =
    input.status === "completed"
      ? (input.output ?? NO_TEXT)
      : input.status === "error"
        ? (input.error ?? "Subagent failed")
        : (input.output ?? input.error ?? "Subagent cancelled")
  // Under subagent_join reports list nothing, ever: no still-running list and no state="running".
  const outstanding = options?.join ? [] : recovery.outstanding
  // Older rows lack the snapshot. Replay their recorded job status and preserve the full report body.
  const state = input.status === "completed" && outstanding?.length ? "running" : input.status
  const path =
    options?.archive !== undefined && Buffer.byteLength(body) > MAX_REPORT_BYTES ? yield* options.archive(body) : undefined
  const formatted = formatBody(boundReport(body, recovery.childSessionID, path), recovery.childSessionID, outstanding)
  yield* sessions.synthetic({
    ...(input.notificationID ? { id: input.notificationID } : {}),
    sessionID: recovery.parentSessionID,
    description: recovery.description,
    text: BackgroundResult.render(
      `kind="subagent" sessionID="${recovery.childSessionID}" state="${state}" description="${recovery.description}"`,
      formatted,
    ),
    metadata: { source: "subagent", childID: recovery.childSessionID, agent: recovery.agent, state: input.status },
  })
  if (input.notificationID) yield* jobs.completeBackground(input.notificationID)
})
