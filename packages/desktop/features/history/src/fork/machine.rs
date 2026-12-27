//! Thin adapter binding `quati_runtime::machines::fork` to [`crate::rewind::SavedDraft`].

use crate::rewind::SavedDraft;

pub use quati_runtime::machines::fork::{Surface, TIMEOUT_SECS, Target};

pub type Boundary = quati_runtime::machines::fork::Boundary<SavedDraft>;
pub type State = quati_runtime::machines::fork::State<SavedDraft>;
pub type Fork = quati_runtime::machines::fork::Fork<SavedDraft>;
pub type Event = quati_runtime::machines::fork::Event<SavedDraft>;
pub type Effect = quati_runtime::machines::fork::Effect<SavedDraft>;
