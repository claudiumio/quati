import { Context, Effect, Layer } from "effect"

export type RunResult = { readonly type: "available" | "installed"; readonly version: string }
export type CheckResult = RunResult | { readonly type: "unavailable"; readonly message: string }

// O Quati ainda não se atualiza sozinho: nada aqui acessa a internet. Quando houver versões publicadas com assinatura,
// a busca e a instalação entram neste serviço, que é o que a interface do terminal já usa.
export const message =
  "Quati does not update itself yet. Download the newest version at https://github.com/claudiumio/quati/releases"

export interface Interface {
  readonly run: (onInstall?: (version: string) => void) => Effect.Effect<RunResult | undefined>
  readonly check: () => Effect.Effect<CheckResult | undefined, Error>
  readonly apply: (version: string) => Effect.Effect<void, Error>
}

export class Service extends Context.Service<Service, Interface>()("@quati/cli/Updater") {}

export const layer = Layer.succeed(
  Service,
  Service.of({
    run: () => Effect.succeed(undefined),
    check: () => Effect.succeed({ type: "unavailable", message }),
    apply: () => Effect.fail(new Error(message)),
  }),
)

export * as Updater from "./updater"
