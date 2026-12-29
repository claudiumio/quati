# 0005 — A fixed refusal list keeps secrets, binaries, and generated trees out of the index

- Status: Accepted
- Date: 2026-12-29
- Related: [0004](0004-budget-and-eviction.md), [0006](0006-searchable-memory-compaction.md)

## Context

An index that indexes whatever it is pointed at will eventually index a `.env`, a private key, a 200 MB binary, or `node_modules`. The content then sits in a second, searchable place that survives the original file, and any search can surface it. Sizing alone does not fix this: a secrets file is small.

## Decision

The store refuses a fixed list of content, inside the store, before any chunk is written. A caller cannot bypass it by asking for a file explicitly.

Refused:

- Binaries and media, decided by sniffed content and not by extension alone.
- Anything above the per-file byte cap ([0004](0004-budget-and-eviction.md)), beyond its header and pointer.
- Generated and vendored trees: `node_modules`, `.git`, build outputs (`dist`, `out`, `target`, `coverage`, framework build directories), caches, and lockfile trees.
- Secret-shaped files: `.env` and its variants, key and certificate material, credential stores, and paths matching the reader's existing deny patterns.
- Symlinks that resolve outside the Location.

The refusal is by content class, not by a user-maintained ignore file, so it holds for a project that has never configured anything.

## Consequences

- The index cannot be used as an exfiltration channel for secrets, and a purge is not required after a suspicious read.
- Some legitimate content is skipped. That is the intended trade: search is an optimization, and a missing index degrades to reading the file.
- The list is code, versioned and tested, and changes to it are reviewable in a diff rather than buried in a config file.
- A refusal is reported to the caller as "not indexed" with a reason, so a dev is never left guessing why a search missed a file they can see.
