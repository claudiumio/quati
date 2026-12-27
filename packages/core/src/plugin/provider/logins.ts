import { define } from "@quati/plugin/effect/plugin"
import { Effect } from "effect"

// Logins pelo navegador que usam o registro do opencode em cada provedor. O Quati não se passa por ele: fica a chave de
// API, e cada login volta quando houver um registro nosso. O do ChatGPT continua, porque cria um registro por pessoa.
const emprestados = {
  digitalocean: ["browser"],
  "github-copilot": ["device"],
  gitlab: ["pkce"],
  openai: ["chatgpt-browser", "chatgpt-headless"],
  poe: ["browser"],
  xai: ["browser", "device"],
}

export const LoginsPlugin = define({
  id: "quati.provider.logins",
  effect: Effect.fn(function* (ctx) {
    yield* ctx.integration.transform((editor) => {
      for (const [id, metodos] of Object.entries(emprestados))
        for (const metodo of [...editor.method.list(id)])
          if (metodo.type === "oauth" && metodos.includes(metodo.id)) editor.method.remove(id, metodo)
    })
  }),
})
