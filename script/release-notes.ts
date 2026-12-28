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
    ? prNumbersFromCompare(previous, tag)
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
  const base = isZeroSha(before) ? parentOf(head) : before
  const numbers = prNumbersFromCompare(base, head)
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
    "## Install",
    "",
    "Download the `quati-dev-*` installer for your platform from the assets below. See the [README](https://github.com/" +
      repo +
      "/blob/main/README.en.md#development-channel) for first-time install steps. Development builds are unsigned.",
    "",
  ]
  await Bun.write(output, lines.join("\n"))
}

async function previousTag(tag: string) {
  const tags = await ghJson<string[]>("repos/" + repo + "/tags?per_page=100").then((items) =>
    items.map((item) => item.name).filter((name) => /^v\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(name)),
  )
  return tags
    .filter((name) => compareVersions(name, tag) < 0)
    .sort(compareVersions)
    .at(-1)
}

async function mergedPrNumbersUntil(tag: string) {
  const commit = await ghJson<{ commit: { committer: { date: string } } }>("repos/" + repo + "/commits/" + tag)
  const date = commit.commit.committer.date
  const prs = await ghJson<Array<{ number: number; merged_at: string | null }>>(
    "repos/" + repo + "/pulls?state=closed&base=main&per_page=100&sort=updated&direction=desc",
  )
  return prs
    .filter((pr) => pr.merged_at && pr.merged_at <= date)
    .map((pr) => pr.number)
    .sort((a, b) => a - b)
}

function prNumbersFromCompare(base: string, head: string) {
  if (!base) return []
  const data = ghJsonSync<{ commits?: Array<{ commit: { message: string } }> }>(
    "repos/" + repo + "/compare/" + base + "..." + head,
  )
  const numbers = new Set<number>()
  for (const commit of data.commits ?? []) {
    const message = commit.commit.message
    for (const match of message.matchAll(/Merge pull request #(\d+)/g)) numbers.add(Number(match[1]))
    const squash = message.match(/\(#(\d+)\)\s*$/m)
    if (squash) numbers.add(Number(squash[1]))
  }
  return [...numbers].sort((a, b) => a - b)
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
  const parse = (value: string) => value.replace(/^v/, "").split("-")
  const [aCore, aPre] = parse(a)
  const [bCore, bPre] = parse(b)
  const aParts = aCore!.split(".").map(Number)
  const bParts = bCore!.split(".").map(Number)
  for (let i = 0; i < 3; i++) {
    const diff = (aParts[i] ?? 0) - (bParts[i] ?? 0)
    if (diff) return diff
  }
  if (!aPre && bPre) return 1
  if (aPre && !bPre) return -1
  if (!aPre && !bPre) return 0
  return aPre! < bPre! ? -1 : aPre! > bPre! ? 1 : 0
}

async function ghJson<T>(endpoint: string): Promise<T> {
  const result = gh({ cmd: ["gh", "api", endpoint], stdout: "pipe", stderr: "pipe" })
  if (result.exitCode !== 0) throw new Error(`gh api ${endpoint} failed: ${result.stderr.toString()}`)
  return JSON.parse(result.stdout.toString()) as T
}

function ghJsonSync<T>(endpoint: string): T {
  const result = gh({ cmd: ["gh", "api", endpoint], stdout: "pipe", stderr: "pipe" })
  if (result.exitCode !== 0) throw new Error(`gh api ${endpoint} failed: ${result.stderr.toString()}`)
  return JSON.parse(result.stdout.toString()) as T
}

function gh(options: { cmd: string[]; stdout: "pipe" | "inherit"; stderr: "pipe" | "inherit" }) {
  return Bun.spawnSync({ ...options, env: process.env })
}
