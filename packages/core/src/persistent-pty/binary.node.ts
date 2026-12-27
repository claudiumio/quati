export const available = true

export async function resolveBinary() {
  return process.env.QUATI_PTY_BIN || "quati-pty"
}
