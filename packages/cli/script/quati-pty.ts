import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import { createRequire } from "node:module"
import path from "node:path"

export type QuatiPtyAsset = {
  readonly source: string
  readonly version: string
  readonly sha256: string
}

type Target = {
  readonly platform: string
  readonly arch: string
  readonly libc?: "glibc" | "musl"
}

/**
 * O binário vem de packages/process-daemon, compilado na própria máquina. Por isso cada sistema gera o seu servidor:
 * não há binário pronto para embutir numa versão de outro sistema.
 */
export async function resolveQuatiPty(target: Target): Promise<QuatiPtyAsset | undefined> {
  if (target.platform !== process.platform || target.arch !== process.arch || target.libc === "musl") {
    console.warn(`quati-pty: sem binário para ${target.platform}-${target.arch}; terminais guardados ficam desligados`)
    return undefined
  }
  const core = createRequire(path.resolve(import.meta.dirname, "../../core/package.json"))
  const { binaryPath } = (await import(core.resolve("@quati/pty"))) as { binaryPath: string | undefined }
  if (!binaryPath) throw new Error("Falta o quati-pty. Compile com: bun run --cwd packages/process-daemon build")
  return {
    source: binaryPath,
    version: "0.6.1",
    sha256: createHash("sha256")
      .update(await readFile(binaryPath))
      .digest("hex"),
  }
}
