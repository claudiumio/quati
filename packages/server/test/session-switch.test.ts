import fs from "node:fs/promises"
import path from "node:path"
import { expect } from "bun:test"
import { Effect, Schema } from "effect"
import { Session } from "@quati/schema/session"
import { tmpdirScoped } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { serveRoutes } from "./fixture/routes"

const SessionResponse = Schema.Struct({ data: Schema.toEncoded(Session.Info) })

it.live("rejects unknown agent and model selections without changing the session", () =>
  Effect.gen(function* () {
    const tmp = yield* tmpdirScoped("quati-session-switch-")
    yield* Effect.promise(() =>
      fs.writeFile(
        path.join(tmp.path, "quati.json"),
        JSON.stringify({
          providers: {
            custom: {
              package: "aisdk:@ai-sdk/openai-compatible",
              settings: { apiKey: "secret" },
              models: { chat: {} },
            },
          },
        }),
      ),
    )
    const server = yield* serveRoutes({
      app: { version: "test" },
      database: { path: ":memory:" },
      config: { directory: tmp.path },
      fs: { filewatcher: false },
      models: { fetch: false },
    })
    yield* server.pluginsLoaded(tmp.path)
    const request = (url: string, body?: unknown) =>
      Effect.promise(async () => {
        const response = await server.fetch(`http://quati.local${url}`, {
          method: body === undefined ? "GET" : "POST",
          headers: { "content-type": "application/json" },
          body: body === undefined ? undefined : JSON.stringify(body),
        })
        const text = await response.text()
        return { status: response.status, body: text ? (JSON.parse(text) as unknown) : undefined }
      })
    const session = (sessionID: string) =>
      request(`/api/session/${sessionID}`).pipe(
        Effect.map((response) => Schema.decodeUnknownSync(SessionResponse)(response.body).data),
      )

    const created = yield* request("/api/session", { location: { directory: tmp.path } })
    expect(created.status).toBe(200)
    const sessionID = Schema.decodeUnknownSync(Schema.Struct({ data: Schema.Struct({ id: Session.ID }) }))(
      created.body,
    ).data.id

    expect(yield* request(`/api/session/${sessionID}/agent`, { agent: "build" })).toEqual({
      status: 204,
      body: undefined,
    })
    expect(yield* request(`/api/session/${sessionID}/agent`, { agent: "does-not-exist" })).toEqual({
      status: 404,
      body: {
        _tag: "AgentNotFoundError",
        agentID: "does-not-exist",
        message: "Agent not found: does-not-exist",
      },
    })
    expect((yield* session(sessionID)).agent).toBe("build")

    expect(
      yield* request(`/api/session/${sessionID}/model`, { model: { providerID: "custom", id: "chat" } }),
    ).toEqual({ status: 204, body: undefined })
    expect(
      yield* request(`/api/session/${sessionID}/model`, { model: { providerID: "custom", id: "chat", variant: "bogus" } }),
    ).toEqual({
      status: 400,
      body: {
        _tag: "InvalidRequestError",
        field: "model.variant",
        message: "Variant unavailable for custom/chat: bogus",
      },
    })
    expect(yield* request(`/api/session/${sessionID}/model`, { model: { providerID: "nope", id: "nope" } })).toEqual({
      status: 404,
      body: {
        _tag: "ModelNotFoundError",
        providerID: "nope",
        modelID: "nope",
        message: "Model not found: nope/nope",
      },
    })
    expect((yield* session(sessionID)).model).toMatchObject({ providerID: "custom", id: "chat" })
  }).pipe(Effect.scoped),
)
