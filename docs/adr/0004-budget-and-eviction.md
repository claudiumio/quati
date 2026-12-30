# 0004 — Every index write is admitted by a budget, and eviction runs before the insert

- Status: Accepted
- Date: 2026-12-29
- Related: [0001](0001-context-index-storage.md), [0002](0002-pointers-not-copies.md), [0005](0005-refusal-list.md)

## Context

A local index that grows with use is a disk problem the user did not sign up for, and on a full disk it takes down the editor, the build, and the agent in one go. "It should stay small" is not a control. The store needs a hard ceiling that holds under pathological input: a repository with thousands of generated files, a command that emits a gigabyte, a month of sessions on one project.

## Decision

Every write is admitted against an explicit budget, computed before the insert, not measured after.

| Limit                         | Default | On overflow                                                |
| ----------------------------- | ------- | ---------------------------------------------------------- |
| Total bytes per project index | 256 MB  | Evict sources by least-recently-used until the insert fits |
| Stored text per source        | 8 MB    | Refuse the source; index its header and pointer only       |
| Sources per project index     | 2,000   | Evict least-recently-used                                  |
| Age of an unused source       | 30 days | Expire on open or on the next write                        |

- Recency is the time of the last search hit or last read of a source, not the time it was written. Content that keeps earning its place stays.
- Eviction happens before the insert, so the store never overshoots its cap even transiently.
- Reclaiming space (`VACUUM`, `PRAGMA optimize`) runs only when free pages exceed 20% of the file and the store is idle. It never runs on the path a request is waiting on.
- The caps are defaults, configurable, and visible: a user can see the store's size, contents, and hit counts, and can purge it, without deleting anything they care about.

## Consequences

- The worst case is the cap, and the cap is recoverable: purging the index never destroys a skill, a file, or a session.
- The store must track per-source size and last-hit time to make admission decisions cheaply; that bookkeeping is part of the schema, not an afterthought in code.
- Choosing caps is product policy. Lowering them later is safe in the direction of "smaller"; raising them re-admits content on demand.
- Tests must cover admission at the boundary, eviction order, and the "insert larger than the cap" case explicitly.
