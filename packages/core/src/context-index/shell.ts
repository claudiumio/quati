export * as ContextIndexShell from "./shell.js"

import path from "node:path"
import { Cause, Effect } from "effect"
import type { Info } from "@quati/schema/shell"
import { Shell } from "../shell.js"
import type { Interface } from "./service.js"
import type { Chunk } from "./store.js"

/** How much of a large output's skeleton the index stores, regardless of the output's size. See `docs/adr/0002`. */
export const MaxProjectionBytes = 16 * 1024
/** Structural lines kept whole enough to search and identify; sampling spreads them across the whole output. */
export const SampleCapacity = 64
const MaxLineChars = 512
const MaxPreviewBytes = 512
const ChunkBytes = 256 * 1024

const Structural =
  /\b(?:error|errors|erro|erros|fatal|panic|fail|failed|failure|falh(?:a|as|ou)|exception|traceback|assert(?:ion)?|warning|warn|aviso|deprecated)\b|(?:Error|Exception)\b|\b(?:at|from)\s+\S+:\d+(?::\d+)?\b|^\s*(?:File\s+"|Caused by:|thread\s+'|goroutine\s+\d+\s)|(?:^|\s)\S+\.(?:ts|tsx|js|jsx|mjs|cjs|rs|go|py|java|kt|rb|php|c|cc|cpp|h|hpp|cs):\d+|^\s*(?:#{1,6}\s|={3,}|-{3,}|\*{3,}|\[[A-Za-z][^\]]*\]|PASS\b|FAIL\b|ok\s+\d+|not ok\b)|^\s*--\s|\s--\s/i

export type Marker = {
  readonly line: number
  readonly text: string
}

export type Skeleton = {
  readonly lineCount: number
  readonly first?: Marker
  readonly last?: Marker
  readonly firstMarker?: Marker
  readonly lastMarker?: Marker
  readonly markers: ReadonlyArray<Marker>
  readonly seenMarkers: number
}

/**
 * Keeps structural lines evenly sampled over an arbitrarily large stream: once the sample is full every other line is
 * dropped and the stride doubles, so memory and stored bytes stay bounded while the whole output remains represented.
 */
export function create(capacity = SampleCapacity) {
  let lineCount = 0
  let partial = ""
  let first: Marker | undefined
  let last: Marker | undefined
  let firstMarker: Marker | undefined
  let lastMarker: Marker | undefined
  let markers: Marker[] = []
  let seenMarkers = 0
  let stride = 1

  const ingest = (text: string, line: number) => {
    if (text === "") return
    const clipped = text.length > MaxLineChars ? text.slice(0, MaxLineChars) : text
    const marker = { line, text: clipped }
    if (first === undefined) first = marker
    last = marker
    // Test the clipped line before storing it: long minified lines cannot keep the whole payload in memory.
    if (!Structural.test(clipped)) return
    const ordinal = seenMarkers++
    if (firstMarker === undefined) firstMarker = marker
    lastMarker = marker
    if (ordinal % stride !== 0) return
    markers.push(marker)
    if (markers.length < capacity) return
    markers = markers.filter((_, index) => index % 2 === 0)
    stride *= 2
  }

  const flush = () => {
    lineCount += 1
    ingest(partial.endsWith("\r") ? partial.slice(0, -1) : partial, lineCount)
    partial = ""
  }

  const pushText = (text: string) => {
    let start = 0
    while (true) {
      const newline = text.indexOf("\n", start)
      if (newline === -1) {
        if (partial.length < MaxLineChars) {
          const rest = text.slice(start)
          partial += rest.slice(0, MaxLineChars - partial.length)
        }
        return
      }
      if (partial.length < MaxLineChars) {
        const rest = text.slice(start, newline)
        partial += rest.slice(0, MaxLineChars - partial.length)
      }
      flush()
      start = newline + 1
    }
  }

  return {
    pushText,
    finish: (): Skeleton => {
      if (partial !== "") flush()
      return {
        lineCount,
        ...(first === undefined ? {} : { first }),
        ...(last === undefined ? {} : { last }),
        ...(firstMarker === undefined ? {} : { firstMarker }),
        ...(lastMarker === undefined ? {} : { lastMarker }),
        markers,
        seenMarkers,
      }
    },
  }
}

/** Scans a complete text in one call. */
export function scan(text: string, capacity = SampleCapacity): Skeleton {
  const builder = create(capacity)
  builder.pushText(text)
  return builder.finish()
}

const compact = (text: string) => text.replaceAll(/\s+/g, " ").trim()

/** Truncates on a code point boundary, counting UTF-8 bytes so a non-Latin line cannot blow the byte budget. */
function preview(text: string, budget: number) {
  const flat = compact(text)
  if (Buffer.byteLength(flat) <= budget) return flat
  let used = 0
  let out = ""
  for (const character of flat) {
    const size = Buffer.byteLength(character)
    if (used + size > budget - 3) break
    out += character
    used += size
  }
  return out === "" ? "" : `${out}…`
}

/** Turns a scanned output into pointer chunks: every line keeps its exact 1-based range and the file stays the payload. */
export function chunks(file: string, skeleton: Skeleton): ReadonlyArray<Chunk> {
  const lines = new Map<number, string>()
  const add = (marker: Marker | undefined) => {
    if (marker === undefined || lines.has(marker.line)) return
    if (compact(marker.text) !== "") lines.set(marker.line, marker.text)
  }
  add(skeleton.first)
  add(skeleton.firstMarker)
  for (const marker of skeleton.markers) add(marker)
  add(skeleton.lastMarker)
  add(skeleton.last)
  const ordered = Array.from(lines.entries()).toSorted(([left], [right]) => left - right)
  if (ordered.length === 0) return []
  const perLine = Math.min(MaxPreviewBytes, Math.max(32, Math.floor(MaxProjectionBytes / ordered.length) - 3))
  return ordered.flatMap(([line, text]): Chunk[] => {
    const body = preview(text, perLine)
    if (body === "") return []
    return [{ title: `line ${line}`, body, pointer: { path: file, startLine: line, endLine: line } }]
  })
}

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
