// Gera o manifesto `schema: 1` do canal dev a partir dos arquivos baixados dos jobs do workflow,
// assinando cada alvo com Ed25519 (o app dev verifica a chave pública em DEV_SIGNING_PUBLIC_KEY).
//   bun script/dev-manifest.ts PASTA_DE_ARQUIVOS SAIDA.json VERSAO SEQUENCIA NOTAS COMMIT
import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto"
import { createReadStream } from "node:fs"
import { stat } from "node:fs/promises"
import path from "node:path"

const [assetsDir, output, version, sequence, notesArg, commitArg] = process.argv.slice(2)
if (!assetsDir || !output || !version || !sequence || !notesArg || !commitArg) {
  console.error(
    "usage: bun script/dev-manifest.ts <assets-dir> <output> <version> <sequence> <notes|@notes-file> <commit>",
  )
  process.exit(1)
}
const notes = notesArg.startsWith("@") ? await Bun.file(notesArg.slice(1)).text() : notesArg

const sequenceNumber = Number(sequence)
if (!Number.isSafeInteger(sequenceNumber) || sequenceNumber <= 0) {
  throw new Error(`sequence must be a positive integer, got ${sequence}`)
}

const repository = process.env.GITHUB_REPOSITORY ?? "claudiumio/quati"
const releaseBase = `https://github.com/${repository}/releases/download/dev`
// Keep in sync with packages/desktop/features/updater/src/config.rs (DEV_SIGNING_PUBLIC_KEY).
const DEV_SIGNING_PUBLIC_KEY = "7f1cc3a9d241727f1d4943607afc1fb28e24b328d15c216c784c113a367ac57e"
const signingKey = loadSigningKey()

const targets = [
  ["macos-arm64", `quati-dev-${version}-macos-arm64.zip`],
  ["macos-x64", `quati-dev-${version}-macos-x64.zip`],
  ["macos-arm64-dmg", `quati-dev-${version}-macos-arm64.dmg`],
  ["macos-x64-dmg", `quati-dev-${version}-macos-x64.dmg`],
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
      const signature = signTarget(signingKey, {
        targetKey: target,
        size: info.size,
        sha256,
        version,
        sequence: sequenceNumber,
      })
      return [target, { url: `${releaseBase}/${name}`, size: info.size, sha256, signature }]
    }),
  ),
)

const manifest = {
  schema: 1,
  app: "quati",
  artifact: "desktop-rune",
  channel: "dev",
  sequence: sequenceNumber,
  // Where the notes of the next build start; see lastPublishedCommit in release-notes.ts.
  commit: commitArg,
  release: {
    version,
    rollout_percent: 100,
    notes,
    targets: entries,
  },
}
await Bun.write(output, `${JSON.stringify(manifest, null, 2)}\n`)
console.log(`wrote ${output} for ${version} (${Object.keys(entries).length} signed targets)`)

function loadSigningKey() {
  const raw = process.env.QUATI_DEV_SIGNING_KEY?.trim()
  if (!raw) throw new Error("QUATI_DEV_SIGNING_KEY is not set")
  const seed = Buffer.from(raw, "base64")
  if (seed.length !== 32) throw new Error(`QUATI_DEV_SIGNING_KEY must decode to 32 bytes, got ${seed.length}`)
  // PKCS#8 wrapper around the raw RFC 8032 Ed25519 seed.
  const der = Buffer.concat([
    Buffer.from("302e020100300506032b657004220420", "hex"),
    seed,
  ])
  const key = createPrivateKey({ key: der, format: "der", type: "pkcs8" })
  const spki = createPublicKey(key).export({ format: "der", type: "spki" })
  const publicKeyHex = spki.subarray(spki.length - 32).toString("hex")
  if (publicKeyHex !== DEV_SIGNING_PUBLIC_KEY) {
    throw new Error(`QUATI_DEV_SIGNING_KEY does not match DEV_SIGNING_PUBLIC_KEY (${publicKeyHex})`)
  }
  return key
}

function signTarget(
  key: ReturnType<typeof loadSigningKey>,
  target: { targetKey: string; size: number; sha256: string; version: string; sequence: number },
) {
  // Same canonical 10-field NUL-delimited target tuple as rune_update::trust::target_signing_message.
  const fields = [
    "rune-update-v1",
    "target",
    "quati",
    "desktop-rune",
    "dev",
    String(target.sequence),
    target.version,
    target.targetKey,
    String(target.size),
    `sha256:${target.sha256}`,
  ]
  const message = Buffer.concat(fields.map((field) => Buffer.from(`${field}\0`, "utf8")))
  return sign(null, message, key).toString("base64")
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
