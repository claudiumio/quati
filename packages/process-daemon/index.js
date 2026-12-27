import { existsSync } from "node:fs"
import path from "node:path"

const local = path.join(
  import.meta.dirname,
  "target/release",
  process.platform === "win32" ? "quati-pty.exe" : "quati-pty",
)

/** O programa que segura os terminais, compilado daqui com `bun run build` nesta pasta. */
export const binaryPath = process.env.QUATI_PTY_BIN || (existsSync(local) ? local : undefined)
