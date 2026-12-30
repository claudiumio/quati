# 0002 — Index pointers and ranges, never a second copy of bytes that already live on disk

- Status: Accepted
- Date: 2026-12-29
- Related: [0001](0001-context-index-storage.md), [0004](0004-budget-and-eviction.md)

## Context

The largest content we want searchable is tool output: a 100 MB build log, a test run, a fetched page. That content already has a home. The `shell` tool stores the full output in a backing file and returns a bounded tail with the path, and `read` addresses files by offset and range.

Indexing that content by copying it into the index would double the disk cost of every large output, and the copy would be the thing that grows without bound. It would also create two versions of the same bytes that can disagree.

## Decision

The index stores a skeleton and a pointer, never the payload, for content that already has a durable home.

- The skeleton holds headings or structurally marked lines, content hashes, and line offsets.
- The pointer names the backing file and the exact range that matched.
- A search result returns the pointer and range; the model reads exact text with `read(path, offset, limit)`.
- Content with no durable home (a skill body, an in-memory section) is stored, because there is nothing to point at. That is the small corpus, not the large one.

A source whose backing file changed or disappeared is marked stale on read, and its hits report that, rather than returning text that no longer matches the file.

## Consequences

- Index size stops depending on output size: a 100 MB log adds a few kilobytes, not 100 MB.
- Retrieval is exact rather than paraphrased, which is what instruction-following content requires.
- Search quality for log-like content is bounded by the skeleton: we rank lines and sections, not every byte. That is acceptable because the caller reads the exact range afterwards.
- Rotation and cleanup of backing files must notify the index; the index never assumes a pointed-to file is still valid.
