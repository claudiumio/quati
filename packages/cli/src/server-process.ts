export * as ServerProcess from "./server-process"

import { NodeServices } from "@effect/platform-node"
import { Service } from "@quati/client/effect/service"
import { LayerNode } from "@quati/util/effect/layer-node"
import { Global } from "@quati/util/global"
import { QUATI_ARTIFACT, QUATI_CHANNEL, QUATI_VERSION } from "./version"
import { AppProcess } from "@quati/util/process"
import { randomBytes, randomUUID } from "node:crypto"
import { Effect, Option, Redacted, Schema } from "effect"
import { PersistentPty } from "@quati/schema/persistent-pty"
import { HttpServer } from "effect/http"
import { Env } from "./env"
import { PortOwner } from "./services/port-owner"
import { ServiceConfig } from "./services/service-config"
import { RetainedImage } from "./services/retained-image"
import { ServiceRegistration } from "./services/service-registration"
import { WebUi } from "./services/web-ui"
import { databasePath } from "./database-path"

export type Mode = "default" | "service" | "stdio"

export type Options = {
  readonly mode: Mode
  readonly hostname?: string
  readonly port?: number
  readonly cors?: readonly string[]
}

class PortTakenError extends Schema.TaggedError<PortTakenError>()("ServerProcess.PortTakenError", {
  message: Schema.String,
  cause: Schema.Defect(),
}) {}

// The process effect lives until server shutdown; tracing it would parent every request to one process-lifetime trace.
export const run = Effect.fnUntraced(function* (options: Options) {
  return yield* processEffect(options).pipe(
    Effect.provide(
      LayerNode.compile(LayerNode.group([Global.node, AppProcess.node]), {
        replacements: [
          Global.node.replace(
            Global.layerWith(process.env.QUATI_CONFIG_DIR ? { config: process.env.QUATI_CONFIG_DIR } : {}),
          ),
        ],
      }),
    ),
    Effect.provide(NodeServices.layer),
  )
})

const processEffect = Effect.fnUntraced(function* (options: Options) {
  const inherited = process.env.QUATI_PTY_HANDOFF
  delete process.env.QUATI_PTY_HANDOFF
  const handoff =
    inherited === undefined
      ? undefined
      : yield* Schema.decodeUnknownEffect(Schema.fromJsonString(PersistentPty.Handoff))(inherited).pipe(
          Effect.catch(() =>
            Effect.logWarning("Ignoring invalid PTY restart handoff; persistent terminals will start fresh").pipe(
              Effect.as(undefined),
            ),
          ),
        )
  const global = yield* Global.Service
  // A sandbox may deny $HOME; the service then keeps the cwd it was launched from.
  if (options.mode === "service")
    yield* Effect.try(() => process.chdir(global.home)).pipe(
      Effect.catch((cause) => Effect.logWarning("failed to change service directory to home", { cause })),
    )
  return yield* Effect.scoped(
    Effect.gen(function* () {
      const foreground = options.mode === "default"
      const registrationFile = options.mode === "service" ? yield* ServiceConfig.registrationFile() : undefined
      const config = options.mode === "service" ? yield* ServiceConfig.read() : {}
      const hostname = options.hostname ?? config.hostname ?? "127.0.0.1"
      const chosenPort = options.port ?? config.port
      const ports: readonly (number | undefined)[] =
        chosenPort === undefined && options.mode === "service" ? ServiceConfig.defaultPorts() : [chosenPort]
      const findIncumbent =
        registrationFile === undefined
          ? undefined
          : Effect.gen(function* () {
              // On default ports only the registration says which one the running service has. Asking the others would
              // send the service password to whatever program holds them.
              const port = chosenPort ?? (yield* ServiceConfig.registeredPort(registrationFile))
              if (port === undefined || !ports.includes(port)) return undefined
              return yield* Service.incumbent({ file: registrationFile, url: serviceURL(hostname, port) })
            })
      if (findIncumbent !== undefined && (yield* findIncumbent) !== undefined) return
      // Older Desktop builds launch the service without its saved environment. This covers variables read at runtime;
      // startup-only ones such as NODE_EXTRA_CA_CERTS must already be in the spawn environment.
      Object.assign(process.env, ServiceConfig.processEnv(config.env))
      // Keep a package-manager or curl install replaceable while the service runs; Desktop updates its own copy.
      if (options.mode === "service" && process.platform === "win32" && RetainedImage.installed(global.home))
        yield* RetainedImage.retain(global.cache, "service")
      const { start } = yield* Effect.promise(() => import("@quati/server/process"))
      const environmentPassword = yield* Env.password
      // Keep the lease credential out of the environment inherited by tools.
      if (options.mode === "stdio") {
        delete process.env.QUATI_PASSWORD
        delete process.env.QUATI_SERVER_PASSWORD
      }
      const password =
        options.mode === "service"
          ? config.password || randomBytes(32).toString("base64url")
          : environmentPassword
            ? Redacted.value(environmentPassword)
            : randomBytes(32).toString("base64url")
      if (!password) return yield* Effect.fail(new Error("Missing server password"))
      const instanceID = randomUUID()
      const transform = yield* WebUi.handler()
      const launch = (port: number | undefined) =>
        start(
          {
            app: {
              name: process.env.QUATI_CLIENT ?? QUATI_ARTIFACT,
              version: QUATI_VERSION,
              channel: QUATI_CHANNEL,
            },
            hostname,
            port,
            cors: options.cors ?? config.cors,
            password,
            pty: { handoff },
            simulation: truthy(process.env.QUATI_SIMULATE),
            database: {
              path: databasePath(global.data),
            },
            models: {
              url: process.env.QUATI_MODELS_URL,
              file: process.env.QUATI_MODELS_PATH,
              fetch: Boolean(process.env.QUATI_MODELS_URL) && !truthy(process.env.QUATI_DISABLE_MODELS_FETCH),
            },
            config: {
              directory: process.env.QUATI_CONFIG_DIR,
              project: !truthy(process.env.QUATI_CONFIG_PROJECT_DISABLE ?? process.env.QUATI_DISABLE_PROJECT_CONFIG),
              // Config reads .claude only for skills; CLAUDE.md is gated under instructions.
              claude: !(
                truthy(process.env.QUATI_DISABLE_CLAUDE_CODE) || truthy(process.env.QUATI_DISABLE_CLAUDE_CODE_SKILLS)
              ),
              file: process.env.QUATI_CONFIG,
              content: process.env.QUATI_CONFIG_CONTENT,
            },
            instructions: {
              claude: !(
                truthy(process.env.QUATI_DISABLE_CLAUDE_CODE) || truthy(process.env.QUATI_DISABLE_CLAUDE_CODE_PROMPT)
              ),
            },
            windows: {
              gitbash: process.env.QUATI_GIT_BASH_PATH,
            },
            fs: {
              filewatcher: !truthy(process.env.QUATI_FILEWATCHER_DISABLE ?? process.env.QUATI_DISABLE_FILEWATCHER),
              fff:
                process.env.QUATI_DISABLE_FFF === undefined
                  ? process.platform !== "win32"
                  : !truthy(process.env.QUATI_DISABLE_FFF),
            },
          },
          registrationFile === undefined
            ? undefined
            : {
                onListen: (address, shutdown) =>
                  Effect.gen(function* () {
                    if (!config.password) yield* ServiceConfig.password(password)
                    const registrationInterval = process.env.QUATI_TEST_HOME
                      ? Number(process.env.QUATI_SERVICE_REGISTRATION_INTERVAL_MS)
                      : Number.NaN
                    return yield* ServiceRegistration.register({
                      address,
                      password,
                      id: instanceID,
                      file: registrationFile,
                      shutdown,
                      checkInterval:
                        Number.isFinite(registrationInterval) && registrationInterval > 0
                          ? registrationInterval
                          : undefined,
                    })
                  }),
              },
          transform,
          () => [],
        )
      // Undefined means another service process already runs, so this one has nothing to do.
      const bind = (port: number | undefined) =>
        launch(port).pipe(
          Effect.catch((error) => {
            if (findIncumbent === undefined || !addressInUse(error)) return Effect.fail(error)
            return Effect.gen(function* () {
              const bindTimeout = process.env.QUATI_TEST_HOME
                ? Number(process.env.QUATI_SERVICE_BIND_TIMEOUT_MS)
                : Number.NaN
              // A chosen port is worth waiting for; a default one has another to fall back to.
              const patience = chosenPort === undefined ? 5_000 : 15_000
              const deadline = Date.now() + (Number.isFinite(bindTimeout) && bindTimeout > 0 ? bindTimeout : patience)
              while (Date.now() < deadline) {
                const found = yield* findIncumbent.pipe(Effect.timeoutOption(deadline - Date.now()))
                if (Option.isSome(found) && found.value !== undefined) return
                yield* Effect.sleep("100 millis")
                if (Date.now() >= deadline) break
                // Failed binds close their scope; a successful bind may take longer than this window to boot.
                const server = yield* launch(port).pipe(Effect.catchIf(addressInUse, () => Effect.void))
                if (server !== undefined) return server
              }
              const owner = port === undefined ? undefined : yield* PortOwner.describe(port, hostname)
              const range =
                port === undefined || owner !== undefined ? undefined : yield* PortOwner.reserved(port, hostname)
              return yield* new PortTakenError({
                message:
                  range === undefined
                    ? `Managed service port ${port} on ${hostname} is already in use by ${owner ?? "another process"}. ` +
                      PortOwner.remedy(owner)
                    : `Managed service port ${port} on ${hostname} is in a range Windows reserves (${range}). ` +
                      "Configure another port with `quati service set port <port>` and start the service again.",
                cause: error,
              })
            })
          }),
        )
      const server = yield* ports.slice(1).reduce(
        (attempt, port) =>
          attempt.pipe(
            Effect.catchIf(
              (error) => error instanceof PortTakenError,
              (error) => Effect.logWarning(error.message).pipe(Effect.andThen(bind(port))),
            ),
          ),
        bind(ports[0]),
      )
      if (server === undefined) return
      const url = HttpServer.formatAddress(server.address)
      console.log(options.mode === "stdio" ? JSON.stringify({ url }) : `server listening on ${url}`)
      if (foreground && !environmentPassword) console.log(`server password ${password}`)
      return yield* options.mode === "service"
        ? server.shutdown
        : options.mode === "stdio"
          ? waitForStdinClose()
          : Effect.never
    }).pipe(Effect.annotateLogs({ role: "server" })),
  )
})

function serviceURL(hostname: string, port: number) {
  return `http://${hostname.includes(":") ? `[${hostname}]` : hostname}:${port}`
}

function truthy(value?: string) {
  return value === "1" || value?.toLowerCase() === "true"
}

function addressInUse(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false
  if ("code" in error && error.code === "EADDRINUSE") return true
  return "cause" in error && addressInUse(error.cause)
}

function waitForStdinClose() {
  return Effect.callback<void>((resume) => {
    const close = () => resume(Effect.void)
    process.stdin.once("end", close)
    process.stdin.once("close", close)
    process.stdin.resume()
    if (process.stdin.readableEnded || process.stdin.destroyed) close()
    return Effect.sync(() => {
      process.stdin.off("end", close)
      process.stdin.off("close", close)
      process.stdin.pause()
    })
  })
}
