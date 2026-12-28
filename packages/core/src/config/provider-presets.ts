import type { ConfigProvider } from "@quati/schema/config/provider"

function gateway(name: string, env: string, baseURL: string) {
  return {
    name,
    env: [env],
    package: "@quati/ai/providers/openai-compatible",
    settings: { baseURL },
    discovery: { format: "openrouter" as const },
  }
}

export const providerPresets = new Map<string, ConfigProvider.Info>([
  // Keep the per-model Messages and Responses transports from models.dev.
  ["commandcode", { name: "Command Code (GOAT+)", env: ["CMD_API_KEY"] }],
  ["opendesign", gateway("OpenDesign", "OPENDESIGN_API_KEY", "https://amr-link.open-design.ai/v1")],
  ["openkodo", gateway("OpenKodo", "OPENKODO_API_KEY", "https://api.openkodo.ai/v1")],
  ["verboo", gateway("Verboo Code", "VERBOO_API_KEY", "https://code.verboo.ai/router/v1")],
])
