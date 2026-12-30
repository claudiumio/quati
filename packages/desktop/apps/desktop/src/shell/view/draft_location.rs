//! The worktree onboarding flag (Desktop's `workspace-onboarding`): once a worktree is picked,
//! the dot beside `Local` in the Bandeja goes for good.
//!
//! Desktop's global `workspace-onboarding` key.
use std::cell::Cell;

use crate::App;

const ONBOARDING: &str = "workspace-onboarding";

thread_local! {
    static USED: Cell<Option<bool>> = const { Cell::new(None) };
}

/// Cached worktree-onboarding flag (`None` until first read), for `draft_region` inputs.
pub(in crate::shell::view) fn used_state() -> Option<bool> {
    USED.get()
}

/// Whether a worktree has been picked once, read the first time it's asked.
pub(in crate::shell::view) fn used() -> bool {
    USED.get().unwrap_or_else(|| {
        let used = crate::storage::json("quati.global.dat", ONBOARDING).is_some_and(|v| v["used"].as_bool() == Some(true));
        USED.set(Some(used));
        used
    })
}

/// A worktree, new or not, was picked: the onboarding's dot goes for good.
pub(crate) fn mark_used(s: &App) {
    if used() {
        return;
    }
    USED.set(Some(true));
    if s.persists() {
        crate::storage::set("quati.global.dat", ONBOARDING, r#"{"used":true}"#.into());
    }
}
