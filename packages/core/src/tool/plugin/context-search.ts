export * as ContextSearchTools from "./context-search.js"

import { ToolFailure } from "@quati/ai/effect"
import type { Context } from "@quati/plugin/effect/plugin"
import { Effect, Schema, Stream } from "effect"
import { Bus } from "../../bus.js"
import { ContextIndex } from "../../context-index/service.js"
import { ContextIndexMemory } from "../../context-index/memory.js"
import { ContextIndexSkill } from "../../context-index/skill.js"
import { ContextIndexStore } from "../../context-index/store.js"
import { Flag } from "../../flag.js"
import { Location } from "../../location.js"
import { Permission } from "../../permission.js"
import { SessionEvent } from "../../session/event.js"
import { SessionMessage } from "../../session/message.js"
import { SessionStore } from "../../session/store.js"
import { Skill } from "../../skill.js"
import type { Tool } from "../../tool.js"

export const SearchInput = Schema.Struct({
  query: Schema.String.annotate({
    description:
      "Words or phrases to find in indexed output, skill sections, or compacted session memory. Any word may match; rarer words rank first. Accents are ignored.",
  }),
  source: Schema.optionalKey(Schema.String).annotate({
    description: "Limit the search to one source ID, such as the one a previous hit returned.",
  }),
  limit: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 32 }))).annotate({
    description: "Maximum hits to return. Default 8, at most 32.",
  }),
})

const Pointer = Schema.Struct({
  path: Schema.String.annotate({ description: "Backing file that holds the exact bytes." }),
  startLine: Schema.Int.annotate({ description: "First line of the matching range, 1-based." }),
  endLine: Schema.Int.annotate({ description: "Last line of the matching range, 1-based." }),
})

export const Hit = Schema.Struct({
  source: Schema.String.annotate({ description: "Stable source ID; pass it as source to search only this content." }),
  title: Schema.String,
  snippet: Schema.String.annotate({ description: "Short window around the match, not the full text." }),
  score: Schema.Number,
  pointer: Schema.optionalKey(Pointer).annotate({
    description: "Where the exact text lives. Read it with read({ path, offset: startLine, limit }).",
  }),
  content: Schema.optionalKey(Schema.String).annotate({
    description:
      "Exact stored text for a content hit, such as a skill section. Pointer hits omit it and give a pointer instead.",
  }),
  stale: Schema.optionalKey(Schema.Boolean).annotate({
    description:
      "True when the backing file changed or disappeared after indexing. Do not trust the snippet or range; rerun the source to index its current contents.",
  }),
})

export const SearchOutput = Schema.Struct({
  results: Schema.Array(Hit),
})

export const Plugin = {
  id: "quati.tool.context-search",
  effect: Effect.fn("ContextSearchTools.Plugin")(function* (ctx: Context) {
    const index = yield* ContextIndex.Service
    const skills = yield* Skill.Service
    const permission = yield* Permission.Service
    const flags = yield* Flag.Service
    const bus = yield* Bus.Service
    const store = yield* SessionStore.Service
    const location = yield* Location.Service

    // Compacted memory lives in the Location's own index file. The Bus routes session.moved to both the source and the
    // destination; only the Location the session left holds memory to drop.
    yield* bus.subscribe([SessionEvent.Deleted, SessionEvent.Moved]).pipe(
      Stream.runForEach((event) =>
        (event.type === SessionEvent.Moved.type &&
        event.data.location.directory === location.directory &&
        event.data.location.workspaceID === location.workspaceID
          ? Effect.void
          : index.purgePrefix(ContextIndexMemory.prefix(event.data.sessionID))
        ).pipe(Effect.ignore),
      ),
      Effect.forkScoped({ startImmediately: true }),
    )

    /** Same policy as skill loading: a denied skill never surfaces through the index, in any source or mode. */
    const allowed = Effect.fnUntraced(function* (
      id: Skill.ID,
      approval: {
        readonly resources: readonly string[]
        readonly save: readonly string[]
        readonly aliases?: Permission.Aliases
      },
      context: Tool.Context,
    ) {
      const denied = yield* permission
        .assertNotDenied(
          { action: "skill", resources: approval.resources, save: approval.save, ...Permission.invocation(context) },
          approval.aliases === undefined ? undefined : { aliases: approval.aliases },
        )
        .pipe(
          Effect.as(false),
          Effect.catchTag("Permission.BlockedError", () => Effect.succeed(true)),
          Effect.mapError(
            (error) => new ToolFailure({ message: "Unable to check the skill permission for " + id, error }),
          ),
        )
      return !denied
    })

    yield* ctx.tool
      .transform((editor) => {
        if (!flags.current().context_index.enabled) return
        editor.namespace({
          name: "quati.context",
          description:
            "Search the project's context index of oversized tool output, skill sections, and this session's compacted memory. Pointer hits name the backing file and exact line range; stored-content hits return the exact text.",
        })
        editor.add({
          name: "search",
          description:
            "Search the project's index of oversized tool output, loaded skill sections, and this session's compacted memory. Matches words anywhere in the indexed skeleton and returns snippets with pointers to the full file, or the exact stored text of a skill section or compacted message. A pointer gives path and startLine/endLine: read exact text with read({ path, offset: startLine, limit }). Use source to narrow to one item from a previous hit.",
          input: SearchInput,
          output: SearchOutput,
          options: { namespace: "quati.context", codemode: { idempotent: true } },
          execute: (input, context) => {
            const query = input.query.trim()
            if (query === "") return Effect.fail(new ToolFailure({ message: "Search query must not be empty" }))
            return Effect.gen(function* () {
              const limit = input.limit ?? 8
              const results: ContextIndex.Hit[] = []
              const prefix = ContextIndexMemory.prefix(context.sessionID)
              // Page past hits that policy, removal or a changed skill reject, so they cannot hide permitted results.
              for (let offset = 0; results.length < limit; offset += 32) {
                const hits = yield* index.search({
                  query,
                  ...(input.source === undefined ? {} : { source: input.source }),
                  limit: 32,
                  offset,
                })
                if (hits.length === 0) break
                const checked = yield* Effect.forEach(hits, (hit) =>
                  Effect.gen(function* () {
                    const { stamp: _stamp, ...publicHit } = hit
                    if (hit.source.startsWith("memory:")) {
                      if (!hit.source.startsWith(prefix)) return undefined
                      const messageID = SessionMessage.ID.make(hit.source.slice(prefix.length))
                      const found = yield* store.message(messageID)
                      if (found === undefined || found.sessionID !== context.sessionID) {
                        return { ...publicHit, stale: true as const, snippet: "Stale: the session message was not found." }
                      }
                      // A skill body kept in the compacted transcript follows the same policy as a skill source.
                      const skillIDs =
                        found.message.type === "skill"
                          ? [found.message.skill]
                          : found.message.type === "user"
                            ? (found.message.skills ?? []).flatMap((skill) =>
                                skill.text === undefined ? [] : [skill.id],
                              )
                            : []
                      const permitted = yield* Effect.forEach(skillIDs, (id) =>
                        Effect.flatMap(skills.approval(id), (approval) => allowed(id, approval, context)),
                      )
                      if (!permitted.every(Boolean)) return undefined
                      return {
                        ...publicHit,
                        content: ContextIndexStore.excerpt(ContextIndexMemory.text(found.message), query),
                      }
                    }
                    if (!hit.source.startsWith("skill:")) return publicHit
                    const id = Skill.ID.make(hit.source.slice("skill:".length))
                    const skill = yield* skills.get(id)
                    if (skill === undefined) return undefined
                    const approval = yield* skills.approval(id)
                    const current = ContextIndexSkill.identity({ skill, approval })
                    if (current === undefined || hit.stamp !== current) return undefined
                    if (!(yield* allowed(id, approval, context))) return undefined
                    const content = publicHit.content
                    if (content === undefined || Buffer.byteLength(content) <= ContextIndexStore.MaxHitContentBytes)
                      return publicHit
                    return {
                      ...publicHit,
                      content: `${ContextIndexStore.excerpt(content, query)}\n\n[Section clipped; read the full skill at ${skill.path}]`,
                    }
                  }),
                )
                for (const hit of checked) {
                  if (hit === undefined) continue
                  results.push(hit)
                  if (results.length >= limit) break
                }
                if (hits.length < 32) break
              }
              return { output: { results } }
            })
          },
        })
      })
      .pipe(Effect.orDie)
  }),
}
