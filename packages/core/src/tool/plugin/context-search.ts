export * as ContextSearchTools from "./context-search.js"

import { ToolFailure } from "@quati/ai/effect"
import type { Context } from "@quati/plugin/effect/plugin"
import { Effect, Schema } from "effect"
import { ContextIndex } from "../../context-index/service.js"
import { Flag } from "../../flag.js"

export const SearchInput = Schema.Struct({
  query: Schema.String.annotate({
    description:
      "Words or phrases to find in indexed output. Any word may match; rarer words rank first. Accents are ignored.",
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
    const flags = yield* Flag.Service
    yield* ctx.tool
      .transform((editor) => {
        if (!flags.current().context_index.enabled) return
        editor.namespace({
          name: "quati.context",
          description:
            "Search the project's context index of oversized tool output. Hits point to the backing file and exact line range.",
        })
        editor.add({
          name: "search",
          description:
            "Search the project's index of oversized tool output, such as a truncated shell command. Matches words anywhere in the indexed skeleton and returns snippets with pointers to the full file. A pointer gives path and startLine/endLine: read exact text with read({ path, offset: startLine, limit }). Use source to narrow to one item from a previous hit.",
          input: SearchInput,
          output: SearchOutput,
          options: { namespace: "quati.context", codemode: { idempotent: true } },
          execute: (input) => {
            const query = input.query.trim()
            if (query === "") return Effect.fail(new ToolFailure({ message: "Search query must not be empty" }))
            return index
              .search({
                query,
                ...(input.source === undefined ? {} : { source: input.source }),
                ...(input.limit === undefined ? {} : { limit: input.limit }),
              })
              .pipe(Effect.map((results) => ({ output: { results } })))
          },
        })
      })
      .pipe(Effect.orDie)
  }),
}
