## SQLite

- Make database schema changes backwards-compatible (additive-only) so users can upgrade to a newer Quati and safely downgrade to an older one. Do not drop or rename existing columns or tables, tighten constraints (such as `NOT NULL` without a safe default), or change column types in ways that break queries from older releases. Leave superseded columns in place (unused or deprecated) instead of `DROP COLUMN`.
- On macOS, `bun:sqlite` loads the system `libsqlite3.dylib`. Only Linux and Windows use the SQLite built into Bun, so on a Mac the SQLite version follows the OS, not the Bun we ship: 3.39.4 on macOS 13.0, 3.39.5 from 13.1 to 14.1, 3.43.2 from 14.2 through macOS 15.
- Never use SQL newer than SQLite 3.39.4. macOS 13.0 is the oldest macOS Bun supports. Check the version that added a function or syntax before using it: `concat()` and `string_agg()` are 3.44, and the `jsonb` functions are 3.45.
- macOS 12 is outside Bun's support but still runs Quati, on SQLite 3.36.0 (12.0 to 12.2) or 3.37.0. Keep it working where that costs nothing: avoid the `->` and `->>` operators and `unixepoch()`, all added in 3.38.
- `json_extract(column, '$.path')` replaces `->` only for an array or object. For a scalar it returns the SQL value, as `->>` does, so `json()` around it fails on a JSON string, and a JSON `null` becomes SQL `NULL`, the same as a missing key. Use `json_type` when that difference matters.
- Unit tests don't catch this: they run on Linux and Windows only, where the bundled SQLite is current. v2.4.0 broke every session on macOS 12 this way (https://github.com/anomalyco/opencode/issues/65764).

## Context index

The searchable index behind oversized tool output, skill sections, and searchable-memory compaction. Decisions and rationale are in `docs/adr/0001`–`0006`.

- The store is its own SQLite file per Location in the application data directory: never the session database, never inside the working tree, never migrated with sessions. It is a cache — deleting it must be safe, and every byte it indexes must still exist at its source.
- Never index a second copy of bytes that already have a durable home. Index a skeleton plus pointer and range, and let the caller read the exact text from the source.
- Chunks are content-addressed within a source, and the text is stored once as FTS5 external content; a pointer chunk keeps only a bounded projection. Tokenize with `unicode61 remove_diacritics 2`, never `porter`. Probe FTS5 at open and degrade to unindexed behavior where it is missing.
- Admit every write by budget before the insert: 256 MB per project index, 8 MB of stored text per source, 2,000 sources, 30-day expiry, least-recently-used eviction. A pointer source costs its projection, never the size of its home file. Reclaim space only while idle and above 20% free pages.
- Refuse binaries and media, generated and vendored trees, secret-shaped files, and symlinks that escape the Location inside the store, not in the caller, and report the refusal with a reason.
- Search applies the same permission policy as skill loading: a denied skill never surfaces through the index.
- Do not vendor the reference plugin's code (ELv2). Learn from its published measurements; implement from scratch.
- Ship each step behind its own flag (`context_index`, then the compaction mode in configuration) so a step can be removed without leaving dead tables behind.
