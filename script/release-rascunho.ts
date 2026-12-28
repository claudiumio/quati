// Monta o release em rascunho de uma tag, com os instaladores e os checksums. Rodar de novo troca os
// arquivos, até publicar.
//   bun script/release-rascunho.ts TAG PASTA
import { createHash } from "node:crypto"
import { createReadStream, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { readdir, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

const [tag, dirArg] = process.argv.slice(2)
if (!tag || !dirArg) {
  console.error("usage: bun script/release-rascunho.ts TAG PASTA")
  process.exit(1)
}
const version = tag.replace(/^v/, "")
const dir = path.resolve(dirArg)
const files = (await readdir(dir))
  .filter((name) => !name.startsWith(".") && name !== "SHA256SUMS")
  .sort()
for (const name of files) {
  const file = path.join(dir, name)
  if (!(await stat(file)).isFile()) throw new Error(`${file} is not a file`)
}
const sums = await Promise.all(
  files.map(async (name) => `${await hashFile(path.join(dir, name))}  ${name}`),
)
const sumsText = `${sums.join("\n")}\n`
await Bun.write(path.join(dir, "SHA256SUMS"), sumsText)
console.log(sumsText.trimEnd())

const tmp = mkdtempSync(path.join(tmpdir(), "quati-release-"))
const notesPath = path.join(tmp, "notes.md")
try {
  const ghRepo = process.env.GH_REPO ?? ""
  writeFileSync(
    notesPath,
    `## Qual baixar

| Sistema | Arquivo |
| --- | --- |
| Mac com Apple silicon (M1 ou mais novo) | \`quati-code-${version}-mac-arm64.dmg\` |
| Mac com Intel | \`quati-code-${version}-mac-x64.dmg\` |
| Windows 10 ou 11 | \`quati-code-${version}-windows-x64.exe\` |
| Debian, Ubuntu e parecidos | \`quati-code-${version}-linux-x64.deb\` |
| Outras distribuições de Linux | \`quati-code-${version}-linux-x64.AppImage\` ou \`.tar.gz\` |

O [README](https://github.com/${ghRepo}#instalar) mostra como instalar e o que fazer se o sistema avisar que não conhece
o app. \`SHA256SUMS\` serve para conferir o download.
`,
  )
  if (run(["gh", "release", "view", tag], { quiet: true }).exitCode !== 0) {
    const args = ["gh", "release", "create", tag, "--draft", "--verify-tag"]
    if (version.includes("-")) args.push("--prerelease")
    args.push("--title", `Quati Code ${version}`, "--notes-file", notesPath)
    requireOk(run(args), "gh release create")
  }
  const draft = run(["gh", "release", "view", tag, "--json", "isDraft", "-q", ".isDraft"], { quiet: true })
  requireOk(draft, "gh release view")
  if (draft.stdout.toString().trim() !== "true") {
    console.error(`${tag} já foi publicado: os arquivos não mudam mais`)
    process.exit(1)
  }
  requireOk(
    run(["gh", "release", "upload", tag, "--clobber", ...files.map((name) => path.join(dir, name))]),
    "gh release upload",
  )
} finally {
  rmSync(tmp, { recursive: true, force: true })
}

function run(args: string[], options: { quiet?: boolean } = {}) {
  return Bun.spawnSync({
    cmd: args,
    stdout: options.quiet ? "pipe" : "inherit",
    stderr: options.quiet ? "ignore" : "inherit",
  })
}

function requireOk(result: ReturnType<typeof run>, label: string) {
  if (result.exitCode !== 0) throw new Error(`${label} failed with exit code ${result.exitCode}`)
  return result
}

function hashFile(file: string) {
  return new Promise<string>((resolve, reject) => {
    const hash = createHash("sha256")
    createReadStream(file)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", reject)
      .on("end", () => resolve(hash.digest("hex")))
  })
}
