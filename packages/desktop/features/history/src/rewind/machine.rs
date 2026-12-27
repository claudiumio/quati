//! Thin adapter binding `quati_runtime::machines::rewind` to [`SavedDraft`].

use super::SavedDraft;

pub use quati_runtime::machines::rewind::{DOUBT_SECS, TIMEOUT_SECS};

pub type Rollback = quati_runtime::machines::rewind::Rollback<SavedDraft>;
pub type Operation = quati_runtime::machines::rewind::Operation<SavedDraft>;
pub type Doubt = quati_runtime::machines::rewind::Doubt<SavedDraft>;
pub type State = quati_runtime::machines::rewind::State<SavedDraft>;
pub type SessionRevert = quati_runtime::machines::rewind::SessionRevert<SavedDraft>;
pub type Event = quati_runtime::machines::rewind::Event<SavedDraft>;
pub type Effect = quati_runtime::machines::rewind::Effect<SavedDraft>;
