import { describe, expect, it } from "bun:test"
import { ContextIndexShell } from "@quati/core/context-index/shell"

describe("ContextIndexShell", () => {
  it("keeps exact line ranges and includes the first and last lines", () => {
    const lines = Array.from({ length: 200 }, (_, index) =>
      index + 1 === 77 ? "error: unique failure at src/main.ts:77" : `line ${index + 1} ${"x".repeat(40)}`,
    )
    const skeleton = ContextIndexShell.scan(lines.join("\n") + "\n")
    const chunks = ContextIndexShell.chunks("/logs/build.txt", skeleton)
    expect(skeleton.lineCount).toBe(200)
    expect(chunks[0]?.pointer).toEqual({ path: "/logs/build.txt", startLine: 1, endLine: 1 })
    expect(chunks.at(-1)?.pointer).toEqual({ path: "/logs/build.txt", startLine: 200, endLine: 200 })
    expect(chunks.find((chunk) => chunk.body.includes("unique failure"))?.pointer).toEqual({
      path: "/logs/build.txt",
      startLine: 77,
      endLine: 77,
    })
    expect(chunks.reduce((total, chunk) => total + Buffer.byteLength(chunk.body), 0)).toBeLessThanOrEqual(
      ContextIndexShell.MaxProjectionBytes,
    )
  })

  it("keeps every line of an output that fits the projection", () => {
    const lines = Array.from({ length: 100 }, (_, index) => `value_${index + 1} = ${"x".repeat(40)}`)
    const skeleton = ContextIndexShell.scan(lines.join("\n"))
    const chunks = ContextIndexShell.chunks("/logs/medium.txt", skeleton)
    expect(skeleton.dense).toBe(true)
    expect(chunks).toHaveLength(100)
    expect(chunks.find((chunk) => chunk.body.includes("value_42"))?.pointer).toEqual({
      path: "/logs/medium.txt",
      startLine: 42,
      endLine: 42,
    })
    expect(chunks.reduce((total, chunk) => total + Buffer.byteLength(chunk.body), 0)).toBeLessThanOrEqual(
      ContextIndexShell.MaxProjectionBytes,
    )
  })

  it("samples structural lines across a huge output instead of keeping only the first", () => {
    const lines = Array.from({ length: 10_000 }, (_, index) =>
      index % 2 === 0 ? `error: repeated failure ${index + 1}` : `noise ${index + 1}`,
    )
    const skeleton = ContextIndexShell.scan(lines.join("\n") + "\n")
    const chunks = ContextIndexShell.chunks("/logs/huge.txt", skeleton)
    expect(skeleton.seenMarkers).toBe(5_000)
    expect(chunks.length).toBeLessThanOrEqual(ContextIndexShell.SampleCapacity + 3)
    expect(chunks.reduce((total, chunk) => total + Buffer.byteLength(chunk.body), 0)).toBeLessThanOrEqual(
      ContextIndexShell.MaxProjectionBytes,
    )
    const covered = chunks.map((chunk) => chunk.pointer!.startLine)
    expect(covered).toContain(1)
    expect(covered.at(-1)).toBe(10_000)
    expect(covered.some((line) => line > 5_000 && line < 9_000)).toBe(true)
  })

  it("truncates long high-byte previews inside the byte budget on code point boundaries", () => {
    const line = "😀".repeat(1_000)
    const skeleton = ContextIndexShell.scan(line)
    const chunks = ContextIndexShell.chunks("/logs/emoji.txt", skeleton)
    expect(chunks).toHaveLength(1)
    expect(Buffer.byteLength(chunks[0]!.body)).toBeLessThanOrEqual(ContextIndexShell.MaxProjectionBytes)
    expect(chunks[0]!.body).toEndWith("…")
    expect(chunks[0]!.body.toWellFormed()).toBe(chunks[0]!.body)
  })
})
