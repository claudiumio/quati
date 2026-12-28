// Gera as notas de release em inglês com o resumo e os PRs mergeados.
//   bun script/release-notes.ts stable TAG SAIDA
//   bun script/release-notes.ts dev ANTES DEPOIS SAIDA
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"

const repo = process.env.GITHUB_REPOSITORY ?? "claudiumio/quati"
const [mode, ...args] = process.argv.slice(2)
const metadata = loadMetadata()

if (mode === "stable" && args.length === 2) {
  await stableNotes(args[0]!, args[1]!)
} else if (mode === "dev" && args.length === 3) {
  await devNotes(args[0]!, args[1]!, args[2]!)
} else {
  console.error("usage: bun script/release-notes.ts stable TAG SAIDA | dev ANTES DEPOIS SAIDA")
  process.exit(1)
}

async function stableNotes(tag: string, output: string) {
  const version = tag.replace(/^v/, "")
  const previous = await previousTag(tag)
  const numbers = previous
    ? await prNumbersFromCompare(previous, tag)
    : await mergedPrNumbersUntil(tag)
  const prs = await loadPullRequests(numbers)
  const highlights = prs.filter((pr) => metadata[String(pr.number)]?.highlight).slice(0, 5)
  const displayHighlights = highlights.length ? highlights : prs.slice(0, 5)
  const lines = [
    `# Quati Code ${version}`,
    "",
    ...(displayHighlights.length
      ? ["### Highlights", ...displayHighlights.map((pr) => highlightLine(pr)), ""]
      : []),
    "## What changed",
    "",
    previous
      ? `This release includes ${prs.length} merged pull request${prs.length === 1 ? "" : "s"} since \`${previous}\`.`
      : `This is the first Quati Code release, with ${prs.length} merged pull request${prs.length === 1 ? "" : "s"}.`,
    ...(prs.length ? ["", ...prs.map((pr) => descriptionLine(pr))] : []),
    "",
    ...prList(prs),
    "## Downloads",
    "",
    "| Platform | File |",
    "| --- | --- |",
    `| macOS (Apple silicon) | \`quati-code-${version}-mac-arm64.dmg\` |`,
    `| macOS (Intel) | \`quati-code-${version}-mac-x64.dmg\` |`,
    `| Windows 10 or 11 | \`quati-code-${version}-windows-x64.exe\` |`,
    `| Debian, Ubuntu and similar | \`quati-code-${version}-linux-x64.deb\` |`,
    `| Other Linux distributions | \`quati-code-${version}-linux-x64.AppImage\` or \`.tar.gz\` |`,
    "",
    `The [README](https://github.com/${repo}/blob/main/README.en.md#install) explains how to install and what to do if your system warns about an unsigned app. \`SHA256SUMS\` verifies each download.`,
    "",
  ]
  await Bun.write(output, lines.join("\n"))
}

async function devNotes(before: string, head: string, output: string) {
  const published = await lastPublishedCommit()
  const base = published || (isZeroSha(before) ? await parentOf(head) : before)
  const numbers = base
    ? await prNumbersFromCompare(base, head)
    : await mergedPrNumbersUntil(head)
  const prs = await loadPullRequests(numbers)
  const subject = await commitSubject(head)
  const lines = [
    "## What changed",
    "",
    `Automatic development build from \`main\` at \`${head.slice(0, 7)}\`${subject ? ` — ${subject}` : ""}.`,
    "",
    ...(prs.length
      ? prs.map((pr) => descriptionLine(pr))
      : [`This build contains no new merged pull requests since \`${base.slice(0, 7)}\`.`]),
    "",
    ...(prs.length ? prList(prs) : []),
  ]
  await Bun.write(output, lines.join("\n"))
}

// Commit of the last build published on the dev channel, read from the manifest in `updates`.
// The notes start there, not at the push's `before`: GitHub keeps a single pending run per
// concurrency group, so every new merge cancels the previous queued run and the pull requests
// merged while it waited would never appear in any note. Without a manifest yet, the caller's
// `before` still applies.
async function lastPublishedCommit() {
  const result = gh(
    ["gh", "api", "repos/" + repo + "/contents/quati/desktop-rune/dev.json?ref=updates", "--jq", ".content"],
    false,
  )
  const errors = result.stderr.toString()
  if (result.exitCode !== 0) {
    // Only a missing manifest (first build) falls back to `before`. Any other failure stops the run
    // instead: publishing would save the current commit with notes missing the pull requests it
    // could not read, and every later build would start after them.
    if (/HTTP 404|"status":\s*"404"/.test(errors)) return ""
    throw new Error(`reading the dev manifest failed: ${errors.trim()}`)
  }
  const manifest = JSON.parse(
    Buffer.from(result.stdout.toString(), "base64").toString("utf8"),
  ) as { commit?: unknown }
  return typeof manifest.commit === "string" ? manifest.commit : ""
}

async function previousTag(tag: string) {
  const tags = await ghJsonPages<{ name: string }>("repos/" + repo + "/tags?per_page=100")
  return tags
    .map((item) => item.name)
    .filter((name) => /^v\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(name) && compareVersions(name, tag) < 0)
    .sort(compareVersions)
    .at(-1)
}

async function prNumbersFromCompare(base: string, head: string) {
  if (!base) return []
  const numbers = new Set<number>()
  for (let page = 1; page <= 100; page++) {
    const data = await ghJson<{ commits?: Array<{ commit: { message: string } }> }>(
      "repos/" + repo + "/compare/" + base + "..." + head + "?per_page=100&page=" + page,
    )
    const commits = data.commits ?? []
    for (const commit of commits) {
      const message = commit.commit.message
      for (const match of message.matchAll(/Merge pull request #(\d+)/g)) numbers.add(Number(match[1]))
      const squash = message.match(/\(#(\d+)\)\s*$/m)
      if (squash) numbers.add(Number(squash[1]))
    }
    if (commits.length < 100) break
  }
  return [...numbers].sort((a, b) => a - b)
}

async function mergedPrNumbersUntil(ref: string) {
  const date = await commitDate(ref)
  const prs = await ghJsonPages<{ number: number; merged_at: string | null }>(
    "repos/" + repo + "/pulls?state=closed&base=main&per_page=100&sort=updated&direction=desc",
  )
  return prs
    .filter((pr) => pr.merged_at && pr.merged_at <= date)
    .map((pr) => pr.number)
    .sort((a, b) => a - b)
}

async function loadPullRequests(numbers: number[]) {
  return Promise.all(
    numbers.map(async (number) => {
      const pr = await ghJson<{ number: number; title: string; html_url: string; user: { login: string } }>(
        "repos/" + repo + "/pulls/" + number,
      )
      return {
        number: pr.number,
        title: pr.title,
        url: pr.html_url,
        author: pr.user.login,
        english: metadata[String(pr.number)],
      }
    }),
  )
}

function highlightLine(pr: Awaited<ReturnType<typeof loadPullRequests>>[number]) {
  const title = pr.english?.title ?? pr.title
  const body = pr.english?.body ?? pr.title
  return `- **${title}**: ${body} ([#${pr.number}](${pr.url}))`
}

function descriptionLine(pr: Awaited<ReturnType<typeof loadPullRequests>>[number]) {
  const title = pr.english?.title ?? pr.title
  const body = pr.english?.body ?? pr.title
  return `- **${title}** — ${body} ([#${pr.number}](${pr.url}))`
}

function prList(prs: Awaited<ReturnType<typeof loadPullRequests>>) {
  if (!prs.length) return []
  return [
    "### Merged pull requests",
    "",
    ...prs.map((pr) => `- [#${pr.number}](${pr.url}) — ${pr.title} (@${pr.author})`),
    "",
  ]
}

async function commitDate(ref: string) {
  const data = await ghJson<{ commit: { committer: { date: string } } }>("repos/" + repo + "/commits/" + ref)
  return data.commit.committer.date
}

async function parentOf(head: string) {
  const data = await ghJson<{ parents: Array<{ sha: string }> }>("repos/" + repo + "/commits/" + head)
  return data.parents[0]?.sha ?? ""
}

async function commitSubject(head: string) {
  try {
    const data = await ghJson<{ commit: { message: string } }>("repos/" + repo + "/commits/" + head)
    return data.commit.message.split("\n")[0]
  } catch {
    return ""
  }
}

function isZeroSha(sha: string) {
  return !sha || /^0+$/.test(sha)
}

function loadMetadata(): Record<string, { title?: string; body?: string; highlight?: boolean }> {
  const file = path.resolve(import.meta.dirname, "../release-notes/prs.json")
  if (!existsSync(file)) return {}
  return JSON.parse(readFileSync(file, "utf8"))
}

function compareVersions(a: string, b: string) {
  const parse = (value: string) => {
    const stripped = value.replace(/^v/, "")
    const dash = stripped.indexOf("-")
    return {
      core: (dash === -1 ? stripped : stripped.slice(0, dash)).split(".").map(Number),
      pre: dash === -1 ? undefined : stripped.slice(dash + 1),
    }
  }
  const aVersion = parse(a)
  const bVersion = parse(b)
  for (let index = 0; index < 3; index++) {
    const diff = (aVersion.core[index] ?? 0) - (bVersion.core[index] ?? 0)
    if (diff) return diff
  }
  if (!aVersion.pre && bVersion.pre) return 1
  if (aVersion.pre && !bVersion.pre) return -1
  if (!aVersion.pre && !bVersion.pre) return 0
  const aIds = aVersion.pre!.split(".")
  const bIds = bVersion.pre!.split(".")
  for (let index = 0; index < Math.max(aIds.length, bIds.length); index++) {
    const aId = aIds[index]
    const bId = bIds[index]
    if (aId === undefined) return -1
    if (bId === undefined) return 1
    const aNumber = /^\d+$/.test(aId)
    const bNumber = /^\d+$/.test(bId)
    if (aNumber && bNumber) {
      const diff = Number(aId) - Number(bId)
      if (diff) return diff
    } else if (aNumber !== bNumber) {
      return aNumber ? -1 : 1
    } else if (aId !== bId) {
      return aId < bId ? -1 : 1
    }
  }
  return 0
}

async function ghJson<T>(endpoint: string): Promise<T> {
  const result = gh(["gh", "api", endpoint], false)
  if (result.exitCode !== 0) throw new Error(`gh api ${endpoint} failed: ${result.stderr.toString()}`)
  return JSON.parse(result.stdout.toString()) as T
}

async function ghJsonPages<T>(endpoint: string): Promise<T[]> {
  const result = gh(["gh", "api", "--paginate", "--slurp", endpoint], false)
  if (result.exitCode !== 0) throw new Error(`gh api ${endpoint} failed: ${result.stderr.toString()}`)
  const pages = JSON.parse(result.stdout.toString()) as T[][]
  return pages.flat()
}

function gh(cmd: string[], inherit: boolean) {
  return Bun.spawnSync({
    cmd,
    stdout: inherit ? "inherit" : "pipe",
    stderr: inherit ? "inherit" : "pipe",
    env: process.env,
  })
}
