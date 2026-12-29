export * as ContextIndexStore from "./store.js"

import { createHash } from "node:crypto"
import { sql } from "drizzle-orm"
import { Effect } from "effect"
import type { Database } from "../database/database.js"
import { isQueryError } from "../session/search-index.js"

type Db = Database.Interface["db"]

/** Bump when the schema, tokenizer or trigger text changes, so `ensure` rebuilds. */
export const Version = 1

/**
 * Portuguese-first: `porter` stems English and mangles Portuguese suffixes. Accent folding is symmetric, so a query
 * and the text match whichever spelling either uses.
 */
export const Tokenizer = "tokenize='unicode61 remove_diacritics 2'"

export type Caps = {
  readonly maxBytes: number
  readonly maxFileBytes: number
  readonly maxSources: number
  readonly ttlMs: number
}

/** See `docs/adr/0004`: every write is admitted against these before it is inserted. */
export const DefaultCaps: Caps = {
  maxBytes: 256 * 1024 * 1024,
  maxFileBytes: 8 * 1024 * 1024,
  maxSources: 2_000,
  ttlMs: 30 * 24 * 60 * 60 * 1000,
}

/** Content whose home is elsewhere: the chunk keeps a searchable projection and a pointer. See `docs/adr/0002`. */
export type Pointer = {
  readonly path: string
  readonly startLine: number
  readonly endLine: number
}

export type Chunk = {
  readonly title: string
  /** The searchable text. For a pointer chunk this is the projection; the exact bytes stay at the pointer. */
  readonly body: string
  readonly pointer?: Pointer
}

export type AddInput = {
  /** Stable identity of the source, so re-indexing replaces instead of accumulating. */
  readonly source: string
  readonly kind: "content" | "pointer"
  readonly path?: string
  readonly chunks: ReadonlyArray<Chunk>
}

export type AddResult =
  | { readonly status: "refused"; readonly reason: string }
  | { readonly status: "added"; readonly chunks: number; readonly evicted: ReadonlyArray<string> }

export type SearchInput = {
  readonly query: string
  readonly source?: string
  readonly limit?: number
}

export type Hit = {
  readonly source: string
  readonly title: string
  readonly snippet: string
  readonly score: number
  readonly pointer?: Pointer
}

export type Stats = {
  readonly sources: number
  readonly chunks: number
  readonly bytes: number
}

const Secret = /(^|\/)(\.env(\.[^/]*)?|\.npmrc|\.netrc|\.pgpass|id_(rsa|dsa|ecdsa|ed25519)|credentials(\.json)?)$/i
const Generated = /(^|\/)(node_modules|\.git|dist|out|target|coverage|\.next|\.turbo|vendor|build)(\/|$)/i

/** What this source costs the index, not what it occupies at its home: a pointer stores only its projection. */
export const stored = (input: AddInput) => input.chunks.reduce((total, chunk) => total + chunk.body.length, 0)

/** Why this source is not indexable, or undefined when it is. Applied here, never in the caller. See `docs/adr/0005`. */
export function refused(input: AddInput, caps: Caps = DefaultCaps) {
  const at = input.path ?? input.source
  if (Secret.test(at)) return "secret-shaped path"
  if (Generated.test(at)) return "generated or vendored path"
  if (stored(input) > caps.maxFileBytes) return "larger than the per-file cap"
  if (input.chunks.some((chunk) => chunk.body.includes("\u0000"))) return "binary content"
  return undefined
}

export type Ensured = { readonly status: "ready" } | { readonly status: "unsupported"; readonly reason: string }

/**
 * Creates the index, or leaves an index from a newer version alone. A platform without FTS5 reports it, and callers
 * behave as if no index existed.
 */
export const ensure = Effect.fn("ContextIndexStore.ensure")(function* (db: Db) {
  const unsupported = yield* capability(
    db.transaction(
      () =>
        Effect.gen(function* () {
          yield* db.run(sql.raw(`CREATE VIRTUAL TABLE temp.context_index_probe USING fts5(title, body, ${Tokenizer})`))
          yield* db.run(sql.raw(`DROP TABLE temp.context_index_probe`))
          return true
        }),
      { behavior: "immediate" },
    ),
  )
  if (unsupported) return { status: "unsupported", reason: unsupported.reason } as const
  const before = yield* readVersion(db)
  if (before !== undefined && before > Version) return { status: "ready" } as const
  yield* db
    .transaction(
      () =>
        Effect.gen(function* () {
          yield* db.run(sql.raw(MetaTable))
          yield* db.run(sql.raw(SourceTable))
          yield* db.run(sql.raw(ChunkTable))
          yield* db.run(sql.raw(FtsTable))
          yield* db.run(sql.raw(InsertTrigger))
          yield* db.run(sql.raw(DeleteTrigger))
          yield* db.run(
            sql`INSERT INTO context_index_meta (key, value) VALUES ('version', ${String(Version)})
              ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
          )
        }),
      { behavior: "immediate" },
    )
    .pipe(Effect.orDie)
  return { status: "ready" } as const
})

/** Replaces the source's chunks, admitting the write against the budget and evicting least-recently-used sources. */
export const add = Effect.fn("ContextIndexStore.add")(function* (db: Db, input: AddInput, caps: Caps = DefaultCaps) {
  const reason = refused(input, caps)
  if (reason !== undefined) return { status: "refused", reason } as const
  return yield* db
    .transaction(
      () =>
        Effect.gen(function* () {
          const now = yield* stamp(db)
          const evicted = yield* admit(db, input.source, stored(input), now, caps)
          yield* db.run(sql`DELETE FROM context_index_chunk WHERE source_id = ${input.source}`).pipe(Effect.orDie)
          yield* db
            .run(
              sql`INSERT INTO context_index_source (id, kind, path, bytes, chunks, created_at, last_hit_at)
              VALUES (${input.source}, ${input.kind}, ${input.path ?? null}, ${stored(input)}, ${input.chunks.length}, ${now}, ${now})
              ON CONFLICT (id) DO UPDATE SET kind = excluded.kind, path = excluded.path, bytes = excluded.bytes,
                chunks = excluded.chunks, last_hit_at = excluded.last_hit_at`,
            )
            .pipe(Effect.orDie)
          for (const chunk of input.chunks) {
            yield* db.run(
              sql`INSERT INTO context_index_chunk (source_id, hash, ordinal, title, body, path, start_line, end_line)
                VALUES (${input.source}, ${digest(chunk.body)}, ${ordinal(input.chunks, chunk)}, ${chunk.title}, ${chunk.body},
                  ${chunk.pointer?.path ?? null}, ${chunk.pointer?.startLine ?? null}, ${chunk.pointer?.endLine ?? null})
                ON CONFLICT (source_id, hash) DO NOTHING`,
            )
          }
          return { status: "added", chunks: input.chunks.length, evicted } as const
        }),
      { behavior: "immediate" },
    )
    .pipe(Effect.orDie)
})

/** BM25 over the chunk text. A hit refreshes the source's recency, so content that keeps earning its place stays. */
export const search = Effect.fn("ContextIndexStore.search")(function* (db: Db, input: SearchInput) {
  const expression = matchExpression(input.query)
  if (expression === undefined) return [] as ReadonlyArray<Hit>
  const limit = Math.min(input.limit ?? 8, 32)
  const rows = yield* db
    .all<{
      source_id: string
      title: string
      body: string
      path: string | null
      start_line: number | null
      end_line: number | null
      score: number
    }>(
      sql`SELECT c.source_id, c.title, c.body, c.path, c.start_line, c.end_line,
          bm25(context_index_fts, 5.0, 1.0) AS score
        FROM context_index_fts
        JOIN context_index_chunk c ON c.id = context_index_fts.rowid
        WHERE context_index_fts MATCH ${expression}
          ${input.source === undefined ? sql`` : sql`AND c.source_id = ${input.source}`}
        ORDER BY score
        LIMIT ${limit}`,
    )
    .pipe(Effect.orDie)
  const touched = Array.from(new Set(rows.map((row) => row.source_id)))
  if (touched.length > 0) {
    const now = yield* stamp(db)
    yield* Effect.forEach(touched, (source) =>
      db.run(sql`UPDATE context_index_source SET last_hit_at = ${now} WHERE id = ${source}`).pipe(Effect.orDie),
    )
  }
  const terms = termsOf(input.query)
  return rows.map(
    (row): Hit => ({
      source: row.source_id,
      title: row.title,
      snippet: snippet(row.body, terms),
      score: row.score,
      ...(row.path === null
        ? {}
        : {
            pointer: { path: row.path, startLine: row.start_line ?? 1, endLine: row.end_line ?? row.start_line ?? 1 },
          }),
    }),
  )
})

export const stats = Effect.fn("ContextIndexStore.stats")(function* (db: Db) {
  const [row] = yield* db
    .all<{
      sources: number
      chunks: number
      bytes: number
    }>(
      sql`SELECT count(*) AS sources, coalesce(sum(chunks), 0) AS chunks, coalesce(sum(bytes), 0) AS bytes FROM context_index_source`,
    )
    .pipe(Effect.orDie)
  return row ?? { sources: 0, chunks: 0, bytes: 0 }
})

/** Removes one source, or every source. Nothing is left behind for a rebuild to inherit. */
export const purge = Effect.fn("ContextIndexStore.purge")(function* (db: Db, source?: string) {
  yield* db
    .transaction(
      () =>
        Effect.gen(function* () {
          yield* db
            .run(
              sql`DELETE FROM context_index_chunk${source === undefined ? sql`` : sql` WHERE source_id = ${source}`}`,
            )
            .pipe(Effect.orDie)
          yield* db
            .run(sql`DELETE FROM context_index_source${source === undefined ? sql`` : sql` WHERE id = ${source}`}`)
            .pipe(Effect.orDie)
        }),
      { behavior: "immediate" },
    )
    .pipe(Effect.orDie)
})

const MetaTable = `CREATE TABLE IF NOT EXISTS context_index_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`
const SourceTable = `CREATE TABLE IF NOT EXISTS context_index_source (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  path TEXT,
  bytes INTEGER NOT NULL,
  chunks INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  last_hit_at INTEGER NOT NULL
)`
const ChunkTable = `CREATE TABLE IF NOT EXISTS context_index_chunk (
  id INTEGER PRIMARY KEY,
  source_id TEXT NOT NULL,
  hash TEXT NOT NULL,
  ordinal INTEGER NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  path TEXT,
  start_line INTEGER,
  end_line INTEGER,
  UNIQUE (source_id, hash)
)`
const FtsTable = `CREATE VIRTUAL TABLE IF NOT EXISTS context_index_fts USING fts5(title, body, content='context_index_chunk', content_rowid='id', ${Tokenizer})`
const InsertTrigger = `CREATE TRIGGER IF NOT EXISTS context_index_chunk_insert AFTER INSERT ON context_index_chunk BEGIN
  INSERT INTO context_index_fts (rowid, title, body) VALUES (NEW.id, NEW.title, NEW.body);
END`
const DeleteTrigger = `CREATE TRIGGER IF NOT EXISTS context_index_chunk_delete AFTER DELETE ON context_index_chunk BEGIN
  INSERT INTO context_index_fts (context_index_fts, rowid, title, body) VALUES ('delete', OLD.id, OLD.title, OLD.body);
END`

const readVersion = Effect.fnUntraced(function* (db: Db) {
  const tables = yield* db
    .all<{
      name: string
    }>(sql.raw(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'context_index_meta'`))
    .pipe(Effect.orDie)
  if (tables.length === 0) return undefined
  const rows = yield* db
    .all<{ value: string }>(sql.raw(`SELECT value FROM context_index_meta WHERE key = 'version'`))
    .pipe(Effect.orDie)
  const value = rows[0] === undefined ? Number.NaN : Number.parseInt(rows[0].value, 10)
  return Number.isFinite(value) ? value : undefined
})

/** Only a generic `SQLITE_ERROR` means the platform cannot provide this; locks and I/O surface as defects. */
const capability = <A, E>(effect: Effect.Effect<A, E>) =>
  effect.pipe(
    Effect.as(undefined),
    Effect.catch((error) =>
      isQueryError(error)
        ? Effect.succeed({ reason: "this SQLite cannot build a full-text index" })
        : Effect.die(error),
    ),
  )

/**
 * Makes room before the insert: expired sources first, then least-recently-used sources until the incoming write fits.
 * Never evicts the source being written.
 */
const admit = Effect.fnUntraced(function* (db: Db, source: string, bytes: number, now: number, caps: Caps) {
  const evicted: string[] = []
  yield* db
    .run(sql`DELETE FROM context_index_source WHERE id <> ${source} AND last_hit_at < ${now - caps.ttlMs}`)
    .pipe(Effect.orDie)
  while (true) {
    const [total] = yield* db
      .all<{
        bytes: number
        sources: number
      }>(sql`SELECT coalesce(sum(bytes), 0) AS bytes, count(*) AS sources FROM context_index_source`)
      .pipe(Effect.orDie)
    if (total.bytes + bytes <= caps.maxBytes && total.sources + 1 <= caps.maxSources) return evicted
    const [oldest] = yield* db
      .all<{ id: string }>(sql`SELECT id FROM context_index_source WHERE id <> ${source} ORDER BY last_hit_at LIMIT 1`)
      .pipe(Effect.orDie)
    if (oldest === undefined) return evicted
    yield* db.run(sql`DELETE FROM context_index_chunk WHERE source_id = ${oldest.id}`).pipe(Effect.orDie)
    yield* db.run(sql`DELETE FROM context_index_source WHERE id = ${oldest.id}`).pipe(Effect.orDie)
    evicted.push(oldest.id)
  }
})

const digest = (body: string) => createHash("sha256").update(body).digest("hex").slice(0, 24)

/**
 * A recency stamp: wall-clock time, raised to one past the newest source so two writes in the same millisecond still
 * order, which keeps eviction deterministic under bursty use.
 */
const stamp = Effect.fnUntraced(function* (db: Db) {
  const [row] = yield* db
    .all<{ newest: number }>(sql`SELECT coalesce(max(last_hit_at), 0) AS newest FROM context_index_source`)
    .pipe(Effect.orDie)
  return Math.max(Date.now(), (row?.newest ?? 0) + 1)
})
const ordinal = (chunks: ReadonlyArray<Chunk>, chunk: Chunk) => chunks.indexOf(chunk)

const words = (query: string) =>
  query
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== "" && word !== "and" && word !== "or" && word !== "not")

const termsOf = (query: string) =>
  Array.from(new Set(words(query))).toSorted((left, right) => right.length - left.length)

/** An OR of quoted terms: a chunk matching any word is a candidate, and BM25 orders them. */
function matchExpression(query: string) {
  const terms = termsOf(query)
  if (terms.length === 0) return undefined
  return terms.map((term) => `"${term.replaceAll('"', '""')}"`).join(" OR ")
}

const SnippetContext = 120

/** Windows the text around the first matching term, so a hit shows why it matched rather than its first bytes. */
function snippet(body: string, terms: ReadonlyArray<string>) {
  const flat = body.replaceAll(/\s+/g, " ").trim()
  const lower = flat.toLowerCase()
  const found = terms.map((term) => lower.indexOf(term)).find((at) => at >= 0)
  const origin = found ?? 0
  const start = Math.max(0, origin - SnippetContext)
  const end = Math.min(flat.length, origin + SnippetContext)
  return `${start > 0 ? "…" : ""}${flat.slice(start, end).trim()}${end < flat.length ? "…" : ""}`
}
