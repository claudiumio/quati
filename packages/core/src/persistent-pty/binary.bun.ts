import path from "node:path"
import { install } from "../util/private-executable.js"
import asset from "./pty-binding.js"

export const available = true

export async function resolveBinary(bin: string) {
  if (process.env.QUATI_PTY_BIN) return process.env.QUATI_PTY_BIN
  if (!asset) return "quati-pty"
  if (typeof asset === "string") return asset
  const embedded = asset
  return install({
    root: path.join(bin, "quati-pty"),
    name: "quati-pty",
    version: embedded.version,
    sha256: embedded.sha256,
    read: async () => new Uint8Array(await Bun.file(embedded.path).arrayBuffer()),
  })
}
