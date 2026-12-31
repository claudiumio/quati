export * as ContextIndexProjection from "./projection.js"

import { TextBoundary } from "@quati/util/text-boundary"
import type { Chunk } from "./store.js"

/** How much of a large output's skeleton the index stores, regardless of the output's size. See `docs/adr/0002`. */
export const MaxProjectionBytes = 16 * 1024
/** Structural lines kept whole enough to search and identify; sampling spreads them across the whole output. */
export const SampleCapacity = 64
/** Outputs whose non-blank lines all fit the projection keep every line, up to this many. */
export const MaxDenseLines = 512
const MaxLineChars = 512
const MaxDenseLineBytes = 2048
const MaxPreviewBytes = 512
const MaxLineBufferChars = 2048

const Structural =
  /\b(?:error|errors|erro|erros|fatal|panic|fail|failed|failure|falh(?:a|as|ou)|exception|traceback|assert(?:ion)?|warning|warn|aviso|deprecated)\b|(?:Error|Exception)\b|\b(?:at|from)\s+\S+:\d+(?::\d+)?\b|^\s*(?:File\s+"|Caused by:|thread\s+'|goroutine\s+\d+\s)|(?:^|\s)\S+\.(?:ts|tsx|js|jsx|mjs|cjs|rs|go|py|java|kt|rb|php|c|cc|cpp|h|hpp|cs):\d+|^\s*(?:#{1,6}\s|={3,}|-{3,}|\*{3,}|\[A-Za-z][^\]]*\]|PASS\b|FAIL\b|ok\s+\d+|not ok\b)|^\s*--\s|\s--\s/i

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
  /** True when every non-blank line fit the projection, so `markers` holds the whole output. */
  readonly dense: boolean
}

/**
 * Keeps lines searchable over an arbitrarily large stream: small outputs keep every line, and once the projection is
 * full only structural lines are sampled with a doubling stride, so memory and stored bytes stay bounded while the
 * whole output remains represented.
 */
export function create(capacity = SampleCapacity, budget = MaxProjectionBytes) {
  let lineCount = 0
  let partial = ""
  let partialOverflow = false
  let first: Marker | undefined
  let last: Marker | undefined
  let firstMarker: Marker | undefined
  let lastMarker: Marker | undefined
  let markers: Marker[] = []
  let seenMarkers = 0
  let stride = 1
  let dense = true
  let denseLines: Marker[] = []
  let denseBytes = 0

  const ingest = (text: string, line: number, overflow: boolean) => {
    if (text === "") return
    const clipped = text.length > MaxLineChars ? TextBoundary.head(text, MaxLineChars) : text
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

  const keepDense = (text: string, line: number, overflow: boolean) => {
    if (!dense) return
    if (text.trim() === "") return
    const body = overflow ? clipHead(text, MaxDenseLineBytes) : clip(text, MaxDenseLineBytes)
    if (body === "") return
    const bytes = Buffer.byteLength(body)
    if (denseLines.length >= MaxDenseLines || denseBytes + bytes > budget) {
      dense = false
      denseLines = []
      denseBytes = 0
      return
    }
    denseLines.push({ line, text: body })
    denseBytes += bytes
  }

  const flush = () => {
    lineCount += 1
    const line = partial.endsWith("\r") ? partial.slice(0, -1) : partial
    ingest(line, lineCount, partialOverflow)
    keepDense(line, lineCount, partialOverflow)
    partial = ""
    partialOverflow = false
  }

  const pushText = (text: string) => {
    let start = 0
    while (true) {
      const newline = text.indexOf("\n", start)
      if (newline === -1) {
        const rest = text.slice(start)
        if (rest !== "") {
          const room = MaxLineBufferChars - partial.length
          if (room > 0) partial += rest.slice(0, room)
          if (rest.length > room) partialOverflow = true
        }
        return
      }
      const rest = text.slice(start, newline)
      if (rest !== "") {
        const room = MaxLineBufferChars - partial.length
        if (room > 0) partial += rest.slice(0, room)
        if (rest.length > room) partialOverflow = true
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
        markers: dense ? denseLines : markers,
        seenMarkers,
        dense,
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
function clip(text: string, budget: number) {
  if (Buffer.byteLength(text) <= budget) return text
  return clipHead(text, budget)
}

/** The longest prefix of `text` that fits `budget` bytes, ending with an ellipsis when it had to cut. */
function clipHead(text: string, budget: number) {
  let used = 0
  let out = ""
  for (const character of text) {
    const size = Buffer.byteLength(character)
    if (used + size > budget - 3) break
    out += character
    used += size
  }
  return out === "" ? "" : `${out}…`
}

/** Truncates on a code point boundary, counting UTF-8 bytes so a non-Latin line cannot blow the byte budget. */
function preview(text: string, budget: number) {
  const flat = compact(text)
  if (Buffer.byteLength(flat) <= budget) return flat
  return clipHead(flat, budget)
}

/** Turns a scanned output into pointer chunks: every line keeps its exact 1-based range and the file stays the payload. */
export function chunks(file: string, skeleton: Skeleton): ReadonlyArray<Chunk> {
  if (skeleton.dense)
    return skeleton.markers.flatMap((marker): Chunk[] =>
      marker.text === ""
        ? []
        : [
            {
              title: `line ${marker.line}`,
              body: marker.text,
              pointer: { path: file, startLine: marker.line, endLine: marker.line },
            },
          ],
    )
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
