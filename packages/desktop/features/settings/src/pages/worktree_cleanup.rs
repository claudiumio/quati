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

/// One server's settings. A server that hasn't answered, or predates them, has none.
#[derive(Clone, Debug, PartialEq, Eq)]
enum Cleanup {
    Saved(Shown),
    /// Shown at once; `previous` comes back if the server refuses.
    Saving { next: Shown, previous: Shown },
}

impl Cleanup {
    fn shown(&self) -> &Shown {
        match self {
            Self::Saved(shown) | Self::Saving { next: shown, .. } => shown,
        }
    }
}

#[derive(Debug, Default)]
pub struct State(BTreeMap<ServerKey, Cleanup>);

enum Event {
    Loaded(WorktreeCleanup),
    Picked(WorktreeCleanup),
    Settled { ok: bool },
}

impl State {
    /// Returns what to send to the server, if anything.
    fn step(&mut self, server: &ServerKey, event: Event) -> Option<WorktreeCleanup> {
        match (self.0.remove(server), event) {
            (_, Event::Loaded(value)) => {
                self.0.insert(server.clone(), Cleanup::Saved(Shown::new(value)));
                None
            }
            (Some(Cleanup::Saved(previous)), Event::Picked(value)) if previous.value() != value => {
                self.0.insert(server.clone(), Cleanup::Saving { next: Shown::new(value), previous });
                Some(value)
            }
            (Some(Cleanup::Saving { next, previous }), Event::Settled { ok }) => {
                self.0.insert(server.clone(), Cleanup::Saved(if ok { next } else { previous }));
                None
            }
            (state, _) => {
                self.0.extend(state.map(|state| (server.clone(), state)));
                None
            }
        }
    }
}

#[derive(Clone, Debug)]
pub enum Request {
    Load(ServerKey),
    Save(ServerKey, WorktreeCleanup),
}

#[derive(Clone, Debug)]
pub enum Reply {
    /// `None` when it couldn't be read, as on a server without these settings.
    Loaded(ServerKey, Option<WorktreeCleanup>),
    Saved(ServerKey, Option<WireError>),
}

pub(crate) async fn execute(srv: &Server, request: Request) -> Reply {
    match request {
        Request::Load(key) => Reply::Loaded(key, srv.worktree_cleanup().await.ok()),
        Request::Save(key, value) => Reply::Saved(key, srv.set_worktree_cleanup(value).await.err()),
    }
}

pub fn apply(host: &mut dyn SettingsHost, reply: Reply, tx: &mut Tx) {
    let (key, event, failed) = match reply {
        Reply::Loaded(_, None) => return,
        Reply::Loaded(key, Some(value)) => (key, Event::Loaded(value), None),
        Reply::Saved(key, failed) => (key, Event::Settled { ok: failed.is_none() }, failed),
    };
    tx.instant();
    host.settings_pages_mut().worktree_cleanup.step(&key, event);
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
    send(host, server.clone(), Request::Load(server));
}

fn change(host: &mut dyn SettingsHost, edit: impl FnOnce(&mut WorktreeCleanup)) {
    let server = host.active_server_key();
    let Some(mut value) = shown(host).map(Shown::value) else { return };
    edit(&mut value);
    if let Some(value) = host.settings_pages_mut().worktree_cleanup.step(&server, Event::Picked(value)) {
        send(host, server.clone(), Request::Save(server, value));
    }
}

fn state(s: &dyn SettingsHost) -> Option<&Cleanup> {
    s.settings_pages().worktree_cleanup.0.get(&s.active_server_key())
}

fn shown(s: &dyn SettingsHost) -> Option<&Shown> {
    state(s).map(Cleanup::shown)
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
    state(s).is_some()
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
.choice_enabled(|s| matches!(state(s), Some(Cleanup::Saved(_))))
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

    #[test]
    fn a_refused_save_goes_back_to_the_previous_settings() {
        let server = ServerKey::sidecar();
        let mut state = State::default();
        assert_eq!(state.step(&server, Event::Picked(MONTH)), None);
        state.step(&server, Event::Loaded(OFF));
        assert_eq!(state.step(&server, Event::Picked(OFF)), None);
        assert_eq!(state.step(&server, Event::Picked(MONTH)), Some(MONTH));
        assert_eq!(state.0[&server].shown().value(), MONTH);
        // Nothing else goes out until the server answers.
        assert_eq!(state.step(&server, Event::Picked(OFF)), None);
        state.step(&server, Event::Settled { ok: false });
        assert_eq!(state.0[&server], Cleanup::Saved(Shown::new(OFF)));
        state.step(&server, Event::Picked(MONTH));
        state.step(&server, Event::Settled { ok: true });
        assert_eq!(state.0[&server], Cleanup::Saved(Shown::new(MONTH)));
    }
}