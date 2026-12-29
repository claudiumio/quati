//! Settings › General › Delete unused worktrees, and Delete worktree with its session: when the server deletes
//! the worktrees it made. Kept by the server, so it applies with the app closed and in every client.

use std::collections::BTreeMap;

use quati_i18n::{key, plural, t};
use quati_kit::WorktreeCleanup;
use quati_kit::client::Server;
use quati_kit::servers::ServerKey;
use quati_kit::wire_error::WireError;
use rune::Tx;

use crate::host::SettingsHost;
use crate::jobs::{SettingsJob, SettingsRequest};
use crate::preferences::{ChoiceCurrent, ChoiceWrite, PreferenceKey, PreferencePage, PreferenceRow, RowDescription};

/// The choices offered. A number of days set elsewhere is listed with them.
const DAYS: [u32; 5] = [7, 14, 30, 60, 90];
const NEVER: &str = "never";

/// The settings as the rows show them, the days as their option's ID.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Shown {
    days: String,
    on_session_delete: bool,
}

impl Shown {
    fn new(value: WorktreeCleanup) -> Self {
        Self { days: option_id(value.inactive_days), on_session_delete: value.on_session_delete }
    }

    fn value(&self) -> WorktreeCleanup {
        WorktreeCleanup { inactive_days: self.days.parse().ok(), on_session_delete: self.on_session_delete }
    }
}

/// One server's settings.
#[derive(Clone, Debug, PartialEq)]
enum Cleanup {
    Saved(Shown),
    /// `next` shows at once. `sent` is on its way, and `next` follows it if the user changed more since;
    /// `previous` comes back if the server refuses.
    Saving { next: Shown, sent: WorktreeCleanup, previous: Shown, since: f64 },
}

impl Cleanup {
    fn shown(&self) -> &Shown {
        match self {
            Self::Saved(shown) | Self::Saving { next: shown, .. } => shown,
        }
    }
}

#[derive(Debug, Default)]
struct Entry {
    /// Counts the user's changes, so a read that started before one can't undo it.
    changes: u64,
    /// `None` until the server answers, and on one that predates these settings.
    cleanup: Option<Cleanup>,
}

#[derive(Debug, Default)]
pub struct State(BTreeMap<ServerKey, Entry>);

enum Event {
    Loaded { value: WorktreeCleanup, changes: u64 },
    Picked { value: WorktreeCleanup, now: f64 },
    Settled { ok: bool, now: f64 },
}

/// Seconds after which a save's reply is taken as lost with its connection.
const SAVE_LOST: f64 = 30.0;

impl State {
    /// Returns what to send to the server, if anything.
    fn step(&mut self, server: &ServerKey, event: Event) -> Option<WorktreeCleanup> {
        let entry = self.0.entry(server.clone()).or_default();
        let (cleanup, send) = match (entry.cleanup.take(), event) {
            (_, Event::Loaded { value, changes }) if changes == entry.changes => (Some(Cleanup::Saved(Shown::new(value))), None),
            (Some(Cleanup::Saved(previous)), Event::Picked { value, now }) if previous.value() != value => {
                entry.changes += 1;
                (Some(Cleanup::Saving { next: Shown::new(value), sent: value, previous, since: now }), Some(value))
            }
            (Some(Cleanup::Saving { sent, previous, since, .. }), Event::Picked { value, .. }) => {
                (Some(Cleanup::Saving { next: Shown::new(value), sent, previous, since }), None)
            }
            (Some(Cleanup::Saving { next, sent, .. }), Event::Settled { ok: true, now }) if next.value() != sent => {
                let value = next.value();
                (Some(Cleanup::Saving { next, sent: value, previous: Shown::new(sent), since: now }), Some(value))
            }
            (Some(Cleanup::Saving { next, previous, .. }), Event::Settled { ok, .. }) => (Some(Cleanup::Saved(if ok { next } else { previous })), None),
            (cleanup, _) => (cleanup, None),
        };
        entry.cleanup = cleanup;
        send
    }

    /// The change count a read starting now carries, or `None` while a save is on its way.
    fn read(&mut self, server: &ServerKey, now: f64) -> Option<u64> {
        let entry = self.0.entry(server.clone()).or_default();
        if let Some(Cleanup::Saving { since, .. }) = entry.cleanup {
            if now - since < SAVE_LOST {
                return None;
            }
            entry.cleanup = None;
        }
        Some(entry.changes)
    }
}

#[derive(Clone, Debug)]
pub enum Request {
    Load { server: ServerKey, changes: u64 },
    Save(ServerKey, WorktreeCleanup),
}

#[derive(Clone, Debug)]
pub enum Reply {
    /// `value` is `None` when it couldn't be read, as on a server without these settings.
    Loaded { server: ServerKey, changes: u64, value: Option<WorktreeCleanup> },
    Saved(ServerKey, Option<WireError>),
}

pub(crate) async fn execute(srv: &Server, request: Request) -> Reply {
    match request {
        Request::Load { server, changes } => Reply::Loaded { server, changes, value: srv.worktree_cleanup().await.ok() },
        Request::Save(key, value) => Reply::Saved(key, srv.set_worktree_cleanup(value).await.err()),
    }
}

pub fn apply(host: &mut dyn SettingsHost, reply: Reply, tx: &mut Tx) {
    let now = host.clock();
    let (server, event, failed) = match reply {
        Reply::Loaded { value: None, .. } => return,
        Reply::Loaded { server, changes, value: Some(value) } => (server, Event::Loaded { value, changes }, None),
        Reply::Saved(server, failed) => (server, Event::Settled { ok: failed.is_none(), now }, failed),
    };
    tx.instant();
    if let Some(value) = host.settings_pages_mut().worktree_cleanup.step(&server, event) {
        send(host, server.clone(), Request::Save(server, value));
    }
    if let Some(e) = failed {
        host.toast_failed_wire(t!("common.requestFailed").into(), &e);
    }
}

fn send(host: &mut dyn SettingsHost, server: ServerKey, request: Request) {
    host.spawn_job(SettingsJob::ForServer { server, request: SettingsRequest::WorktreeCleanup(request) });
}

/// Reads the active server's settings. A read-only connection couldn't change them, so it shows none.
pub(crate) fn load(host: &mut dyn SettingsHost) {
    if !host.can_write() {
        return;
    }
    let server = host.active_server_key();
    let now = host.clock();
    if let Some(changes) = host.settings_pages_mut().worktree_cleanup.read(&server, now) {
        send(host, server.clone(), Request::Load { server, changes });
    }
}

fn change(host: &mut dyn SettingsHost, edit: impl FnOnce(&mut WorktreeCleanup)) {
    let server = host.active_server_key();
    let Some(mut value) = shown(host).map(Shown::value) else { return };
    edit(&mut value);
    let now = host.clock();
    if let Some(value) = host.settings_pages_mut().worktree_cleanup.step(&server, Event::Picked { value, now }) {
        send(host, server.clone(), Request::Save(server, value));
    }
}

fn shown(s: &dyn SettingsHost) -> Option<&Shown> {
    s.settings_pages().worktree_cleanup.0.get(&s.active_server_key())?.cleanup.as_ref().map(Cleanup::shown)
}

fn option_id(days: Option<u32>) -> String {
    days.map_or_else(|| NEVER.to_owned(), |days| days.to_string())
}

fn options(s: &dyn SettingsHost) -> Vec<(String, String)> {
    let current = shown(s).and_then(|shown| shown.value().inactive_days);
    let mut days: Vec<u32> = DAYS.into_iter().chain(current).collect();
    days.sort_unstable();
    days.dedup();
    std::iter::once((NEVER.to_owned(), t!("rune.settings.worktreeCleanup.never").to_owned()))
        .chain(days.into_iter().map(|n| (n.to_string(), plural!("rune.settings.worktreeCleanup.days", n as usize))))
        .collect()
}

fn visible(_: &crate::Settings, s: &dyn SettingsHost) -> bool {
    shown(s).is_some()
}

pub(crate) const INACTIVE: PreferenceRow = PreferenceRow::select(
    PreferencePage::General,
    PreferenceKey::new("settings-worktree-cleanup", "settings-worktree-cleanup-select"),
    key!("rune.settings.worktreeCleanup.title"),
    RowDescription::Static(key!("rune.settings.worktreeCleanup.description")),
    options,
    ChoiceCurrent::Borrowed(|s| shown(s).map_or(NEVER, |shown| shown.days.as_str())),
    ChoiceWrite::Host(|s, id, _| change(s, |value| value.inactive_days = id.parse().ok())),
)
.keywords("worktree delete remove clean cleanup automatic days inactive unused disk space")
.visible(visible);

pub(crate) const ON_SESSION_DELETE: PreferenceRow = PreferenceRow::switch_host(
    PreferencePage::General,
    PreferenceKey::new("settings-worktree-session-delete", "worktree-session-delete-switch"),
    key!("rune.settings.worktreeCleanup.onSessionDelete.title"),
    key!("rune.settings.worktreeCleanup.onSessionDelete.description"),
    |_| false,
    |s, on| change(s, |value| value.on_session_delete = on),
)
.read_host(|s| shown(s).is_some_and(|shown| shown.on_session_delete))
.keywords("worktree delete remove session thread disk space")
.visible(visible);

#[cfg(test)]
mod tests {
    use super::*;

    const OFF: WorktreeCleanup = WorktreeCleanup { inactive_days: None, on_session_delete: false };
    const MONTH: WorktreeCleanup = WorktreeCleanup { inactive_days: Some(30), on_session_delete: false };
    const BOTH: WorktreeCleanup = WorktreeCleanup { inactive_days: Some(30), on_session_delete: true };

    fn loaded(value: WorktreeCleanup) -> (ServerKey, State) {
        let server = ServerKey::sidecar();
        let mut state = State::default();
        let changes = state.read(&server, 0.0).unwrap();
        state.step(&server, Event::Loaded { value, changes });
        (server, state)
    }

    fn shown(state: &State, server: &ServerKey) -> WorktreeCleanup {
        state.0[server].cleanup.as_ref().unwrap().shown().value()
    }

    #[test]
    fn a_refused_save_goes_back_to_the_previous_settings() {
        let (server, mut state) = loaded(OFF);
        assert_eq!(state.step(&server, Event::Picked { value: OFF, now: 0.0 }), None);
        assert_eq!(state.step(&server, Event::Picked { value: MONTH, now: 0.0 }), Some(MONTH));
        assert_eq!(shown(&state, &server), MONTH);
        state.step(&server, Event::Settled { ok: false, now: 1.0 });
        assert_eq!(shown(&state, &server), OFF);
    }

    #[test]
    fn a_change_made_during_a_save_is_sent_after_it() {
        let (server, mut state) = loaded(OFF);
        state.step(&server, Event::Picked { value: MONTH, now: 0.0 });
        assert_eq!(state.step(&server, Event::Picked { value: BOTH, now: 0.5 }), None);
        assert_eq!(shown(&state, &server), BOTH);
        assert_eq!(state.step(&server, Event::Settled { ok: true, now: 1.0 }), Some(BOTH));
        // The server kept the first change, so refusing the second goes back to it.
        state.step(&server, Event::Settled { ok: false, now: 2.0 });
        assert_eq!(shown(&state, &server), MONTH);
    }

    #[test]
    fn a_read_from_before_a_change_does_not_undo_it() {
        let (server, mut state) = loaded(OFF);
        let changes = state.read(&server, 0.0).unwrap();
        state.step(&server, Event::Picked { value: MONTH, now: 0.0 });
        state.step(&server, Event::Loaded { value: OFF, changes });
        assert_eq!(shown(&state, &server), MONTH);
        state.step(&server, Event::Settled { ok: true, now: 1.0 });
        state.step(&server, Event::Loaded { value: OFF, changes });
        assert_eq!(shown(&state, &server), MONTH);
    }

    #[test]
    fn a_save_whose_reply_was_lost_is_read_again() {
        let (server, mut state) = loaded(OFF);
        state.step(&server, Event::Picked { value: MONTH, now: 0.0 });
        assert_eq!(state.read(&server, 1.0), None);
        let changes = state.read(&server, SAVE_LOST).unwrap();
        state.step(&server, Event::Loaded { value: OFF, changes });
        assert_eq!(shown(&state, &server), OFF);
    }
}
