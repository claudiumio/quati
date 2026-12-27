import path from "node:path"
import { QUATI_CHANNEL } from "./version"

export function databasePath(data: string) {
  const filename =
    process.env.QUATI_DB ??
    (["latest", "dev", "beta", "next", "prod"].includes(QUATI_CHANNEL) ||
    process.env.QUATI_DISABLE_CHANNEL_DB === "1" ||
    process.env.QUATI_DISABLE_CHANNEL_DB === "true"
      ? "quati.db"
      : `quati-${QUATI_CHANNEL.replace(/[^a-zA-Z0-9._-]/g, "-")}.db`)
  return filename === ":memory:" ? filename : path.resolve(data, filename)
}
