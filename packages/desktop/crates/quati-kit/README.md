# `quati-kit`

Reusable Quati client library and session data model for Rune applications.

- **Connection (`client`, `local_service`, `pairing`):** discovers a local Quati server (`http://127.0.0.1:31429` or `service.json`), sends HTTP reads/writes on background worker threads, subscribes to `/api/event` live updates, and wakes the Rune window via `rune::Waker`.
- **Model (`model`, `project`, `session_ops`):** parses Quati sessions, transcripts, messages, tool calls, permissions, questions, inbox queues, compactions, and projects into plain Rust structs.
