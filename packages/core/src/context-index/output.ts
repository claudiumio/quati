export * as ContextIndexOutput from "./output.js"

import path from "node:path"
import { Cause, Effect } from "effect"
import type { Interface } from "./service.js"
import { chunks, scan } from "./projection.js"
import type { FileStamp } from "./store.js"

/** Tells the model how to find a specific line in output it only sees the preview of. */
export const SearchHint =
  'Search this output with quati.context.search({ query: "..." }); each hit gives the file and line range to read.'

/** Stable identity of a saved tool output, keyed by its retained file name. */
export const source = (file: string) => `output:${path.basename(file)}`

/**
 * Projects a saved tool output into pointer chunks and adds them to the Location's index. The exact bytes stay in the
 * retained file at `file`; the index receives only the bounded projection.
 */
export const capture = Effect.fn("ContextIndexOutput.capture")(function* (input: {
  readonly index: Interface
  readonly file: string
  readonly text: string
  readonly stamp?: FileStamp
}) {
  const list = chunks(input.file, scan(input.text))
  if (list.length === 0) return { status: "refused", reason: "no text to index" } as const
  return yield* input.index
    .add({
      source: source(input.file),
      kind: "pointer",
      path: input.file,
      ...(input.stamp === undefined ? {} : { file: input.stamp }),
      chunks: list,
    })
    .pipe(
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.interrupt
          : Effect.logWarning("failed to write tool output to the context index", {
              file: input.file,
              cause,
            }).pipe(Effect.as({ status: "refused", reason: "the index write failed" } as const)),
      ),
    )
})
