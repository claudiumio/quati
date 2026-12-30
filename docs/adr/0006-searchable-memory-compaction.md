# 0006 — Searchable-memory compaction is an opt-in mode built in our code, inside Code Mode

- Status: Accepted
- Date: 2026-12-29
- Related: [0001](0001-context-index-storage.md), [0003](0003-content-addressed-chunks.md)

## Context

When a conversation is compacted, the detail that made it useful — what was tried, what failed, which file was being edited — is dropped, and the agent re-reads and re-runs to recover it. Keeping the raw history instead is not an option: that is the cost compaction exists to remove.

An existing ecosystem plugin solves a similar problem by running an external MCP server that keeps large content out of the context window and indexes it. Its design is instructive and its benchmark is convincing: instruction-bearing content must be retrievable as exact text, not summarized, and oversized output must be indexed rather than truncated. Its code is not available to us: it is licensed ELv2, and an external server duplicates infrastructure we already run in-process.

## Decision

- **Code Mode is the runtime.** The index surface is a typed capability available to programs — add, search, stats, purge — not a second process, not a sidecar MCP server, not another port. Programs retrieve exact sections and only the result enters the context, which is the same "compute in the sandbox, return the answer" contract.
- **Our code, written from scratch.** No source, headers, or adapted files from that plugin. Patterns and published measurements are fair to learn from; implementation is ours, under our Location, permission, and Session semantics.
- **No raw SQL for the model.** The capability accepts bounded add and search calls. A program never receives arbitrary database access.
- **Capture is ours, not the model's.** Externalizing an oversized tool result and recording what happened during a step are handled at the tool boundary and through existing hooks. The model is never asked to do bookkeeping.
- **Compaction is a user choice.** Two modes:

  | Mode                                                   | What it does                                                                                                                                         |
  | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
  | Standard                                               | Today's behavior: summarize and discard the excess                                                                                                   |
  | **Compactação com memória pesquisável** (`searchable`) | Keeps a short summary, and puts the discarded transcript into the index behind pointers to the original content, so the agent retrieves it by search |

- The searchable mode is experimental and opt-in, explained in configuration rather than only in a changelog.
- When the platform cannot provide FTS5, compaction falls back to standard and says so. Compaction never fails because the index is unavailable.
- A session's indexed memory is deleted with the session; it is not a durable artifact of the project.
- **Permission parity.** Search applies the same policy as skill loading: a skill the policy denies never surfaces through the index, in any mode.

## Consequences

- The surface lands in Core, next to the Session and Location services, with Code Mode and the client consuming it; no new deployment unit.
- Feature flags gate each step: externalization first, then skill sections, then compaction mode. Each is removable without leaving dead tables behind.
- Order of delivery is deliberate: externalization proves the whole loop (index, pointer, search, exact range) on the smallest surface before skills and compaction depend on it.
- The two modes create a support question ("why did my session forget?") that the config surface must answer in one sentence.
