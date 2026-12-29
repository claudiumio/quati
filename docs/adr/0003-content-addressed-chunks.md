# 0003 — Content-addressed chunks, compressed bodies, FTS ranking over a stripped projection

- Status: Accepted
- Date: 2026-12-29
- Related: [0004](0004-budget-and-eviction.md), [0006](0006-searchable-memory-compaction.md)

## Context

A full-text index that stores a plain copy of everything it indexes costs roughly the corpus size again, because the inverted index plus the stored text both live in the database. The same file indexed twice doubles that cost.

Search behavior also has to survive Portuguese. The common recipe copied from English-language tools is `porter unicode61`, which stems English and mangles Portuguese.

## Decision

- **Content-addressed chunks.** A chunk row carries the hash of its text within its source, so re-indexing the same source replaces instead of accumulating, and a duplicate inside one batch is dropped. Sharing identical chunks across sources is a later step, not part of the first slice.
- **One copy of the text.** FTS5 uses the chunk table as external content, so the searchable text lives in exactly one place instead of being duplicated into the index as well. A pointer chunk stores only a bounded projection; the exact bytes stay at the pointer.
- **No body compression, and why.** External content reads the row's columns directly, so the text has to be there in plain form. Compressing bodies requires a contentless FTS5 table plus a separate body table with hand-written triggers, and contentless `delete` needs SQLite 3.43 — unavailable on macOS 13, which this repository still supports. The trade is a larger index on disk, bounded by the budget in `docs/adr/0004`, in exchange for a store that works on every platform we ship.
- **Tokenizer for Portuguese first.** `unicode61 remove_diacritics 2`, so `informação` and `informacao` both match. Not `porter`, which stems English and mangles Portuguese suffixes. BM25 weights the title above the body. A `trigram` table for substring and identifier matching is a later step.
- **Probe, then degrade.** FTS5 availability is probed at open. Where it is missing, the store reports that it is unavailable and the product behaves as if no index existed.

## Consequences

- The index costs roughly the corpus it stores plus FTS5's inverted structure, not a fraction of it. Deduplication makes re-indexing free, and the budget — not compression — is what bounds growth.
- Rows are cheap to read back: a hit is a row, without a decompression step on the retrieval path.
- Tokenizer choice is product behavior, not an implementation detail: changing it reindexes everything, so it is part of the store schema version.
- The index cannot answer "show me everything" cheaply, by design. It answers "where is this", which is the query the model actually makes.
