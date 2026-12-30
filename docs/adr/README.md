# Architecture Decision Records

Short records of decisions that constrain the code. An ADR states what was decided, the alternatives that were rejected, and what the decision costs. Contributor rules derived from an ADR live in the relevant `AGENTS.md`; the ADR explains why.

Number a new record with the next free number and keep it to one decision. Supersede instead of editing: mark the old record `Superseded by NNNN` and write the new one.

| Record                                       | Decision                                                                            |
| -------------------------------------------- | ----------------------------------------------------------------------------------- |
| [0001](0001-context-index-storage.md)        | The context index is its own SQLite file per Location, and it is always rebuildable |
| [0002](0002-pointers-not-copies.md)          | Index pointers and ranges, never a second copy of bytes that already live on disk   |
| [0003](0003-content-addressed-chunks.md)     | Content-addressed chunks, compressed bodies, FTS ranking over a stripped projection |
| [0004](0004-budget-and-eviction.md)          | Every index write is admitted by a budget, and eviction runs before the insert      |
| [0005](0005-refusal-list.md)                 | A fixed refusal list keeps secrets, binaries, and generated trees out of the index  |
| [0006](0006-searchable-memory-compaction.md) | Searchable-memory compaction is an opt-in mode built in our code, inside Code Mode  |
