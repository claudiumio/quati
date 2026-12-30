export * as ContextIndexSkill from "./skill.js"

import type { Info } from "@quati/schema/skill"
import { Hash } from "@quati/util/hash"
import { Cause, Effect } from "effect"
import type { Interface } from "./service.js"
import type { Chunk } from "./store.js"

export type Section = {
  readonly title: string
  readonly body: string
}

const Heading = /^#{1,6}[ \t]+(.+?)\s*$/
const Fence = /^\s*(`{3,}|~{3,})/
const ClosingFence = /^\s*(`{3,}|~{3,})\s*$/

/** Splits a skill body into markdown sections by heading, without treating lines inside code fences as headings. */
export function sections(content: string, fallbackTitle: string): ReadonlyArray<Section> {
  const lines = content.replaceAll("\r\n", "\n").split("\n")
  const out: Section[] = []
  let title = fallbackTitle.trim() || "Skill"
  let current: string[] = []
  let fence: { readonly char: string; readonly length: number } | undefined
  const flush = () => {
    const body = current.join("\n").trim()
    if (body !== "") out.push({ title, body })
    current = []
  }
  for (const line of lines) {
    if (fence !== undefined) {
      current.push(line)
      const closing = ClosingFence.exec(line)
      if (closing && closing[1][0] === fence.char && closing[1].length >= fence.length) fence = undefined
      continue
    }
    const opening = Fence.exec(line)
    if (opening) {
      fence = { char: opening[1][0], length: opening[1].length }
      current.push(line)
      continue
    }
    const heading = Heading.exec(line)
    if (heading) {
      flush()
      const raw = heading[1].trimEnd()
      title = raw.replace(/[ \t]+#+$/, "").trim() || fallbackTitle.trim() || "Skill"
      current.push(line)
      continue
    }
    current.push(line)
  }
  flush()
  return out
}

/**
 * A skill's version or content identity, computed from data already loaded: an MCP version from approval resources,
 * otherwise a hash of its name and body. Hits keep this stamp so search rejects old sections without reloading bodies.
 */
export function identity(input: {
  readonly skill: { readonly id: string; readonly name: string; readonly content?: string }
  readonly content?: string
  readonly approval?: { readonly resources: readonly string[] }
}) {
  const version = input.approval?.resources.find((resource) => resource.startsWith(`${input.skill.id}@`))
  if (version !== undefined) return version
  const body = input.content ?? input.skill.content ?? ""
  if (body === "") return undefined
  return Hash.sha256(`${input.skill.name}\0${body}`)
}

/** Stores a loaded skill body as searchable content sections, replacing the same skill's previous sections. */
export const capture = Effect.fn("ContextIndexSkill.capture")(function* (input: {
  readonly index: Interface
  readonly skill: Pick<Info, "id" | "name" | "path">
  readonly content: string
  readonly approval?: {
    readonly resources: readonly string[]
    readonly save?: readonly string[]
    readonly aliases?: Readonly<Record<string, readonly string[]>>
  }
}) {
  const chunks: ReadonlyArray<Chunk> = sections(input.content, input.skill.name).map((section) => ({
    title: section.title,
    body: section.body,
  }))
  if (chunks.length === 0) return { status: "refused", reason: "no text to index" } as const
  const stamp = identity({ skill: input.skill, content: input.content, approval: input.approval })
  return yield* input.index
    .add({
      source: `skill:${input.skill.id}`,
      kind: "content",
      path: input.skill.path,
      ...(stamp === undefined ? {} : { stamp }),
      chunks,
    })
    .pipe(
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.interrupt
          : Effect.logWarning("failed to write skill sections to the context index", {
              skill: input.skill.id,
              cause,
            }).pipe(Effect.as({ status: "refused", reason: "the index write failed" } as const)),
      ),
    )
})
