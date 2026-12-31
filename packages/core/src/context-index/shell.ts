export * as ContextIndexShell from "./shell.js"

import path from "node:path"
import { Cause, Effect } from "effect"
import type { Info } from "@quati/schema/shell"
import { Shell } from "../shell.js"
import type { Interface } from "./service.js"
import { MaxProjectionBytes, SampleCapacity, chunks, create, scan } from "./projection.js"
import type { Marker, Skeleton } from "./projection.js"

export { MaxProjectionBytes, SampleCapacity, chunks, create, scan }
export type { Marker, Skeleton }

const ChunkBytes = 256 * 1024

const inside = (directory: string, file: string) => {
  const normalize = (value: string) => (process.platform === "win32" ? value.toLowerCase() : value)
  const base = normalize(path.resolve(directory))
  const resolved = normalize(path.resolve(file))
  return resolved === base || resolved.startsWith(base + path.sep)
}

const readLocal = (file: string, builder: ReturnType<typeof create>) =>
  Effect.tryPromise({
    try: async () => {
      const reader = Bun.file(file).stream().getReader()
      const decoder = new TextDecoder()
      while (true) {
        const chunk = await reader.read()
        if (chunk.done) break
        builder.pushText(decoder.decode(chunk.value, { stream: true }))
      }
      const rest = decoder.decode()
      if (rest !== "") builder.pushText(rest)
    },
    catch: (cause) => cause,
  })

const localStamp = (file: string) =>
  Effect.tryPromise({
    try: async () => {
      const info = await Bun.file(file).stat()
      return { size: info.size, mtimeMs: info.mtime?.getTime() ?? 0 }
    },
    catch: (cause) => cause,
  }).pipe(Effect.orElseSucceed(() => undefined))

const readRemote = Effect.fnUntraced(function* (
  shell: Shell.Interface,
  id: Info["id"],
  builder: ReturnType<typeof create>,
) {
  let cursor = 0
  while (true) {
    const page = yield* shell.output(id, { cursor, limit: ChunkBytes })
    if (page.output !== "") builder.pushText(page.output)
    if (page.cursor <= cursor || page.cursor >= page.size) return
    cursor = page.cursor
  }
})

/**
 * Projects an oversized shell output into pointer chunks and adds them to the Location's index. The full output stays at
 * `fullOutputPath`; the index receives only the bounded skeleton. Local files are read with Bun's streaming file API,
 * and outputs on another machine page through the Shell service.
 */
export const capture = Effect.fn("ContextIndexShell.capture")(function* (input: {
  readonly index: Interface
  readonly shell: Shell.Interface
  readonly info: Info
  readonly fullOutputPath: string
  readonly localDirectory?: string
}) {
  const builder = create()
  const local = input.localDirectory !== undefined && inside(input.localDirectory, input.fullOutputPath)
  const found = yield* (local
    ? readLocal(input.fullOutputPath, builder)
    : readRemote(input.shell, input.info.id, builder)
  ).pipe(
    Effect.as(true),
    Effect.catchCause((cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.interrupt
        : Effect.logWarning("failed to read shell output for the context index", {
            file: input.fullOutputPath,
            cause,
          }).pipe(Effect.as(false)),
    ),
  )
  if (!found) return { status: "refused", reason: "the output file could not be read" } as const
  const list = chunks(input.fullOutputPath, builder.finish())
  if (list.length === 0) return { status: "refused", reason: "no text to index" } as const
  const file = local ? yield* localStamp(input.fullOutputPath) : undefined
  return yield* input.index
    .add({
      source: `shell:${input.info.id}`,
      kind: "pointer",
      path: input.fullOutputPath,
      ...(file === undefined ? {} : { file }),
      chunks: list,
    })
    .pipe(
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.interrupt
          : Effect.logWarning("failed to write shell output to the context index", {
              shellID: input.info.id,
              cause,
            }).pipe(Effect.as({ status: "refused", reason: "the index write failed" } as const)),
      ),
    )
})
