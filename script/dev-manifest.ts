// Gera o manifesto `schema: 1` do canal dev a partir dos arquivos baixados dos jobs do workflow.
//   bun script/dev-manifest.ts PASTA_DE_ARQUIVOS SAIDA.json VERSAO SEQUENCIA NOTAS
import { createHash } from "node:crypto"
import { createReadStream } from "node:fs"
import { stat } from "node:fs/promises"
import path from "node:path"

const [assetsDir, output, version, sequence, notes = ""] = process.argv.slice(2)
if (!assetsDir || !output || !version || !sequence) {
  console.error("usage: bun script/dev-manifest.ts <assets-dir> <output> <version> <sequence> [notes]")
  process.exit(1)
}

const repository = process.env.GITHUB_REPOSITORY ?? "claudiumio/quati"
const releaseBase = `https://github.com/${repository}/releases/download/dev`

const targets = [
  ["macos-arm64", `quati-dev-${version}-macos-arm64.zip`],
  ["macos-x64", `quati-dev-${version}-macos-x64.zip`],
  ["macos-arm64-dmg", `quati-dev-${version}-macos-arm64.dmg`],
  ["macos-x64-dmg", `quati-dev-${version}-macos-x64.dmg`],
  ["windows-x64-zst", `quati-dev-${version}-windows-x64.tar.zst`],
  ["windows-x64", `quati-dev-${version}-windows-x64.zip`],
  ["windows-x64-setup", `quati-dev-${version}-windows-x64-setup.exe`],
  ["linux-x64-appimage", `quati-dev-${version}-linux-x64.AppImage`],
  ["linux-x64-deb", `quati-dev-${version}-linux-x64.deb`],
] as const

const entries = Object.fromEntries(
  await Promise.all(
    targets.map(async ([target, name]) => {
      const file = path.join(assetsDir, name)
      const [info, sha256] = await Promise.all([stat(file), hashFile(file)])
      if (!info.isFile() || info.size === 0) throw new Error(`${name} is missing or empty`)
      return [target, { url: `${releaseBase}/${name}`, size: info.size, sha256 }]
    }),
  ),
)

const manifest = {
  schema: 1,
  app: "quati",
  artifact: "desktop-rune",
  channel: "dev",
  sequence: Number(sequence),
  release: {
    version,
    rollout_percent: 100,
    notes,
    targets: entries,
  },
}

if (!Number.isSafeInteger(manifest.sequence) || manifest.sequence <= 0) {
  throw new Error(`sequence must be a positive integer, got ${sequence}`)
}
await Bun.write(output, `${JSON.stringify(manifest, null, 2)}\n`)
console.log(`wrote ${output} for ${version} (${Object.keys(entries).length} targets)`)

function hashFile(file: string) {
  return new Promise<string>((resolve, reject) => {
    const hash = createHash("sha256")
    createReadStream(file)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", reject)
      .on("end", () => resolve(hash.digest("hex")))
  })
}
