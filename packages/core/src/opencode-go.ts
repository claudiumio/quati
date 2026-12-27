export * as OpencodeGo from "./opencode-go.js"

/** O OpenCode Go é um provedor opcional: só recebe pedidos de quem conectou a própria chave dele. */
export const isHost = (value: string | undefined) => {
  if (!value || !URL.canParse(value)) return false
  const url = new URL(value)
  if (url.protocol !== "https:") return false
  const host = url.hostname.toLowerCase()
  return host === "opencode.ai" || host.endsWith(".opencode.ai")
}

/** O Go exige um id de sessão estável, com este nome, de qualquer agente: https://opencode.ai/docs/go/ */
export const headers = (baseURL: string | undefined, session: string): Record<string, string> =>
  isHost(baseURL) ? { "x-opencode-session": session } : {}
