export * as SkillOutline from "./outline.js"

/** Bodies up to this many characters load whole; longer ones load as an outline the model reads sections from. */
export const THRESHOLD = 8_000
const INTRO_CHARS = 400

interface Heading {
  readonly level: number
  readonly title: string
  readonly line: number
}

/** Markdown headings outside fenced code blocks, with the 1-based line each starts on. */
const headings = (lines: ReadonlyArray<string>): Array<Heading> => {
  const found: Array<Heading> = []
  let fence: { readonly char: string; readonly length: number } | undefined
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!
    const marker = /^\s*(`{3,}|~{3,})(.*)$/.exec(line)
    if (marker) {
      const run = marker[1]!
      if (fence === undefined) fence = { char: run[0]!, length: run.length }
      // A closing fence has nothing after it: "```js" inside an open block is that block's text.
      else if (run[0] === fence.char && run.length >= fence.length && marker[2]!.trim() === "") fence = undefined
      continue
    }
    if (fence !== undefined) continue
    const match = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
    if (match) found.push({ level: match[1]!.length, title: match[2]!, line: index + 1 })
  }
  return found
}

/**
 * An outline of a long skill body: its opening paragraph and every heading with the lines it covers, so the model can
 * read the sections it needs from `path` instead of holding the whole body in the conversation. `lineOffset` is how
 * many lines the file has before the body, so the ranges match what the read tool sees. Undefined when the body is
 * short enough to load whole or has no headings to navigate.
 */
export const outline = (body: string, path: string, lineOffset = 0): string | undefined => {
  if (body.length <= THRESHOLD) return undefined
  const lines = body.replaceAll("\r\n", "\n").split("\n")
  const found = headings(lines)
  if (found.length === 0) return undefined
  // The opening paragraph is the first run of text that is not a heading, so a title line doesn't hide it.
  const headingLines = new Set(found.map((heading) => heading.line - 1))
  const intro: Array<string> = []
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!
    if (/^\s*(`{3,}|~{3,})/.test(line)) break
    if (intro.length === 0) {
      if (line.trim() === "" || headingLines.has(index)) continue
      intro.push(line.trim())
      continue
    }
    if (line.trim() === "" || headingLines.has(index)) break
    intro.push(line.trim())
  }
  const paragraph = intro.join(" ").replace(/\s+/g, " ")
  const first = paragraph.length > INTRO_CHARS ? `${paragraph.slice(0, INTRO_CHARS).trimEnd()}…` : paragraph
  const opening = found[0]!.line - 1
  return [
    `This skill's full text is at ${path} (${lines.length + lineOffset} lines) and is not in the conversation yet. Read only the sections you need with read({ path: ${JSON.stringify(path)}, offset: <start>, limit: <count> }), using the line ranges below.`,
    ...(first.length > 0 ? ["", first] : []),
    "",
    ...(lines.slice(0, opening).some((line) => line.trim() !== "")
      ? [`(before the first heading) (lines ${1 + lineOffset}-${opening + lineOffset})`]
      : []),
    ...found.map((heading, index) => {
      const start = heading.line + lineOffset
      const end = (index + 1 < found.length ? found[index + 1]!.line - 1 : lines.length) + lineOffset
      return `${"#".repeat(heading.level)} ${heading.title} (lines ${start}-${end})`
    }),
  ].join("\n")
}