# 0001 — The context index is its own SQLite file per Location, and it is always rebuildable

- Status: Accepted
- Date: 2026-12-29
- Related: [0002](0002-pointers-not-copies.md), [0004](0004-budget-and-eviction.md), [0006](0006-searchable-memory-compaction.md)

## Context

We want to retrieve exact sections of large content — skill bodies, oversized tool output, prior conversation — through a local full-text index instead of re-reading the raw source into the context window. The obvious place to put it is the session database, which already exists.

That place is wrong. The session database holds durable facts we must never lose, is backed up and migrated as a unit, and is shared by every Session in the Location. An index is the opposite: large, derived, disposable, and rebuilt from sources at any time. Mixing them means index churn lands in session migrations and backups, an index bug can corrupt session history, and "clear the index" becomes a destructive session operation.

## Decision

The index lives in its own SQLite file per Location, in the application data directory, addressed by Location identity and never by a path inside the project.

- It is not the session database, and session migrations never touch it.
- It is not inside the working tree, so it cannot appear in `git status`, a diff, or a patch.
- It is a pure cache: every byte it indexes still exists elsewhere (a skill file, a tool-output backing file, a session event). Deleting the file is always safe and only costs speed; reopening it rebuilds what it needs on demand.

## Consequences

- The index gets its own lifecycle, its own schema version, its own backup exemption, and its own caps ([0004](0004-budget-and-eviction.md)).
- Per-project isolation is free: a cap applies to that project's index, not to the whole installation.
- The store must carry enough provenance to rebuild without scanning the world: source identity, content hash, and, for anything backed by a file, the file path and range ([0002](0002-pointers-not-copies.md)).
- A missing or unusable store degrades to unindexed behavior, never to a failed request.
