//! Moves the side panel between the focused thread and the split grid's shared strip.

use quati_feature_panels::{EmptySpan, SPLIT_STRIP};

use super::SIDE;
use crate::App;

/// Copies the focused thread's side panel into the split grid's shared strip.
pub(crate) fn share_side_strip(s: &mut App) {
    let Some(active) = s.active_session_id().map(str::to_owned) else { return };
    let source = s.panel_root(&active).to_owned();
    {
        let side = s.kernel.slots.get_mut(&SIDE);
        let state = side.sessions.get(&source).cloned().unwrap_or_default();
        side.sessions.insert(SPLIT_STRIP.to_owned(), state);
        for entry in &mut side.adding {
            if entry.session_id == source {
                entry.session_id = SPLIT_STRIP.to_owned();
            }
        }
        if side.shared_mounted.remove(&source) {
            side.shared_mounted.insert(SPLIT_STRIP.to_owned());
        }
        if let EmptySpan::Within { session } = &mut side.empty_span
            && *session == source
        {
            *session = SPLIT_STRIP.to_owned();
        }
        let compact: Vec<String> = side
            .compact
            .active
            .iter()
            .filter(|(sid, _)| sid.as_str() == source.as_str())
            .map(|(_, key)| key.clone())
            .collect();
        for key in compact {
            side.compact.active.remove(&(source.clone(), key.clone()));
            side.compact.active.insert((SPLIT_STRIP.to_owned(), key));
        }
    }
    move_terminal_workspaces(s, &source, SPLIT_STRIP);
    crate::files::watch::move_strip(s, &source, SPLIT_STRIP);
}

/// Gives the split grid's shared strip back to the focused thread when the split ends.
pub(crate) fn unshare_side_strip(s: &mut App) {
    let Some(active) = s.active_session_id().map(str::to_owned) else { return };
    let target = s.panel_root(&active).to_owned();
    {
        let side = s.kernel.slots.get_mut(&SIDE);
        if let Some(state) = side.sessions.remove(SPLIT_STRIP) {
            side.sessions.insert(target.clone(), state);
        }
        side.closed_order.retain(|id| id != SPLIT_STRIP);
        for entry in &mut side.adding {
            if entry.session_id == SPLIT_STRIP {
                entry.session_id = target.clone();
            }
        }
        if side.shared_mounted.remove(SPLIT_STRIP) {
            side.shared_mounted.insert(target.clone());
        }
        if let EmptySpan::Within { session } = &mut side.empty_span
            && *session == SPLIT_STRIP
        {
            *session = target.clone();
        }
        let compact: Vec<String> = side
            .compact
            .active
            .iter()
            .filter(|(sid, _)| sid.as_str() == SPLIT_STRIP)
            .map(|(_, key)| key.clone())
            .collect();
        for key in compact {
            side.compact.active.remove(&(SPLIT_STRIP.to_owned(), key.clone()));
            side.compact.active.insert((target.clone(), key));
        }
    }
    move_terminal_workspaces(s, SPLIT_STRIP, &target);
    crate::files::watch::move_strip(s, SPLIT_STRIP, &target);
}

/// Renames live and stored terminal workspaces keyed by `from` to `to`.
fn move_terminal_workspaces(s: &mut App, from: &str, to: &str) {
    let pane = s.kernel.slots.get_mut(&crate::terminal::TERMINAL);
    let rename = |key: &str| -> Option<String> {
        let (base, root) = key.split_once('\0')?;
        (root == from).then(|| format!("{base}\0{to}"))
    };
    let live: Vec<(String, String)> = pane
        .workspaces
        .keys()
        .filter_map(|key| rename(key).map(|new| (key.clone(), new)))
        .collect();
    let mut moved = Vec::new();
    for (old, new) in live {
        if let Some(ws) = pane.workspaces.remove(&old) {
            pane.workspaces.insert(new.clone(), ws);
        }
        if let Some(st) = pane.stored.remove(&old) {
            pane.stored.insert(new.clone(), st);
        }
        for key in &mut pane.lru_order {
            if *key == old {
                *key = new.clone();
            }
        }
        moved.push((old, new));
    }
    let stored: Vec<(String, String)> = pane
        .stored
        .keys()
        .filter_map(|key| rename(key).map(|new| (key.clone(), new)))
        .collect();
    for (old, new) in stored {
        if let Some(st) = pane.stored.remove(&old) {
            pane.stored.insert(new.clone(), st);
        }
        moved.push((old, new));
    }
    // Redirect replies for requests that were in flight under the old key.
    for (old, new) in moved {
        for target in pane.moved.values_mut() {
            if *target == old {
                *target = new.clone();
            }
        }
        pane.moved.insert(old, new);
    }
    pane.moved.retain(|old, new| old != new);
    let mut seen = std::collections::HashSet::new();
    pane.lru_order.retain(|key| seen.insert(key.clone()));
}
