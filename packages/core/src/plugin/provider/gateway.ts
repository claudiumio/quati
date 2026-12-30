import type { Context } from "@quati/plugin/effect/plugin"
import type { ProviderEditor } from "@quati/plugin/effect/provider"
import type { Model } from "@quati/schema/model"
import { Effect } from "effect"
import { Identity } from "../../identity.js"
import { Provider } from "../../provider.js"
import { SharedCache } from "../../shared-cache.js"
import { activeCredential } from "./credential-settings.js"

// models.dev's IDs for the provider names gateways put before a model ID, where they differ.
const catalogAliases: Record<string, string> = {
  bedrock: "amazon-bedrock",
  fireworks: "fireworks-ai",
  gemini: "google",
  "opencode-zen": "quati",
  vertex: "google-vertex",
}
// When the catalog a model ID names doesn't know it, its maker's entry has the limits and capabilities.
const makers = ["openai", "anthropic", "google", "xai", "mistral", "deepseek"]

/** A secret's fingerprint for a cache or change key, or an empty string without one. */
export function fingerprint(secret: string | undefined) {
  return secret ? SharedCache.fingerprint(secret) : ""
}

/**
 * What a chat request to a provider authenticates with, for the gateway's other requests such as its model list. A
 * provider that names an identity sends what `Identity.requestHeaders` gives chat, and never a key. Otherwise the active connection's key or sign-in, else `apiKey`, goes in `Authorization: Bearer`.
 * `{identity:<id>}` in header values is filled in either way. `secret` stands for the credential in cache keys: an
 * identity's token changes on every renewal, but the person it names stays the same.
 */
export const chatAuth = Effect.fnUntraced(function* (
  ctx: Context,
  identities: Identity.Interface,
  input: {
    readonly integrationID: string
    readonly identity: string | undefined
    readonly headers: Readonly<Record<string, string>>
    readonly apiKey: string | undefined
  },
): Effect.fn.Return<
  {
    readonly connection: Effect.Success<ReturnType<Context["integration"]["connection"]["active"]>>
    readonly headers: Record<string, string>
    readonly secret: string
  },
  Identity.Error
> {
  const named = input.identity
  if (named) {
    const token = yield* identities.token(named)
    const filled = yield* identities.headers(input.headers)
    return {
      connection: undefined,
      headers: Identity.requestHeaders({ identity: named, token, headers: input.headers, filled }) ?? {},
      secret: `identity:${named}`,
    }
  }
  const active = yield* activeCredential(ctx, input.integrationID)
  const key =
    active.credential?.type === "key"
      ? active.credential.key
      : active.credential?.type === "oauth"
        ? active.credential.access
        : input.apiKey
  const headers = (yield* identities.headers(input.headers)) ?? {}
  return {
    connection: active.connection,
    headers: key ? Identity.bearer(headers, key) : headers,
    // A sign-in's token changes on every renewal too.
    secret: active.credential?.type === "oauth" ? "sign-in" : fingerprint(key),
  }
})

// `eco`, `economy`, `fast` and `highspeed` name tiers at another price or speed.
export const tier = /-(?:eco(?:nomy)?|fast|highspeed)(?=-\d+$|$)/

/** The effort levels models.dev lists for a model. `thinking` only switches reasoning on, so it isn't a level. */
export function catalogEfforts(model: Model.Info | undefined) {
  const efforts = model?.variants.map((variant): string => variant.id).filter((id) => id !== "thinking")
  return efforts?.length ? efforts : undefined
}

/**
 * Effort levels for a listed model's catalog entry. A tier (`-eco`, `-fast`...) can cap reasoning below its base
 * (for example Kimi `-eco` stopping at `high`), so without levels declared by the gateway it never borrows levels
 * above `high` from the base model's catalog entry.
 */
export function catalogTierEfforts(model: Model.Info | undefined) {
  const efforts = catalogEfforts(model)
  if (!efforts) return undefined
  const standard = ["low", "medium", "high"].filter((value) => efforts.includes(value))
  return standard.length ? standard : efforts.filter((value) => value === "none" || value === "minimal")
}

/**
 * A gateway's model ID's entry on models.dev, from the catalog a `<provider>/` prefix names, then the model makers'.
 * A Portkey-style `@<slug>/` prefix names no catalog. A model none of them lists under that name is described as most
 * other providers on models.dev describe it. `self`, the gateway's own provider, is never looked in.
 */
export function catalogModel(editor: ProviderEditor, id: string, self: string) {
  const slash = id.indexOf("/")
  const prefix = slash > 0 && !id.startsWith("@") ? id.slice(0, slash) : undefined
  const bare = slash > 0 ? id.slice(slash + 1) : id
  const own = prefix ? (catalogAliases[prefix] ?? prefix) : undefined
  const catalogs = [...(own ? [own] : []), ...makers.filter((maker) => maker !== own)].filter((item) => item !== self)
  return (
    [id, bare]
      .flatMap((candidate) => catalogs.map((catalog) => editor.get(Provider.ID.make(catalog))?.models.get(candidate)))
      .find((model) => model !== undefined && model.enabled) ?? sharedModel(editor, id, self)
  )
}

type Shared = { readonly providerID: string; readonly model: Model.Info }
const shared = new WeakMap<ProviderEditor, ReadonlyMap<string, readonly Shared[]>>()

function sharedModel(editor: ProviderEditor, id: string, self: string): Model.Info | undefined {
  const key = modelKey(id)
  // A name without a version, such as `auto` or `default`, means something else at each provider.
  if (!/\d/.test(key)) return undefined
  const index = shared.get(editor) ?? indexModels(editor)
  shared.set(editor, index)
  const find = (key: string) => {
    const found = (index.get(key) ?? []).filter((item) => item.providerID !== self).map((item) => item.model)
    return Array.from(
      Map.groupBy(found, (model) =>
        JSON.stringify([
          model.capabilities.tools,
          model.capabilities.input.toSorted(),
          catalogEfforts(model),
          model.limit.output,
        ]),
      ).values(),
    ).reduce<readonly Model.Info[]>((most, group) => (group.length > most.length ? group : most), [])[0]
  }
  const exact = find(key)
  if (exact) return exact
  // An economy tier is the same model at a lower price and priority.
  const base = find(key.replace(/-eco(nomy)?(?=-\d+$|$)/, ""))
  return base && { ...base, name: id }
}

function indexModels(editor: ProviderEditor) {
  return Map.groupBy(
    editor.list().flatMap((record) =>
      Array.from(record.models.values())
        // Only models.dev dates its models; one from config or a gateway's own list describes nothing else.
        .filter((model) => model.enabled && (model.type ?? "chat") === "chat" && model.time.released > 0)
        .map((model): Shared => ({ providerID: record.provider.id, model })),
    ),
    (item) => modelKey(item.model.modelID ?? item.model.id),
  )
}

// Providers write one model as `deepseek/deepseek-v4.1-flash`, `DeepSeek-V4.1-Flash` or `deepseek-v4-1-flash`.
function modelKey(id: string) {
  return id
    .slice(id.lastIndexOf("/") + 1)
    .toLowerCase()
    .replaceAll(".", "-")
}
