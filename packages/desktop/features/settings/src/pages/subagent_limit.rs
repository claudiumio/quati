//! Settings › General › Subagents at once: `subagents.max_concurrent` in the active server's global config.

use std::collections::BTreeMap;

use quati_i18n::{key, plural, t};
use quati_kit::client::Server;
use quati_kit::servers::ServerKey;
use quati_kit::wire_error::WireError;
use rune::Tx;

use crate::host::SettingsHost;
use crate::jobs::{SettingsJob, SettingsRequest};
use crate::preferences::{ChoiceCurrent, ChoiceWrite, PreferenceKey, PreferencePage, PreferenceRow, RowDescription};

/// Matches the core default when `subagents.max_concurrent` is unset.
const DEFAULT_LIMIT: u32 = 4;
const DEFAULT_ID: &str = "4";
/// Common choices; a value set in config elsewhere is listed with them.
const LIMITS: [u32; 8] = [1, 2, 3, 4, 6, 8, 12, 16];

#[derive(Clone, Debug, PartialEq, Eq)]
struct Shown {
    limit: String,
}

impl Shown {
    fn new(limit: u32) -> Self {
        Self { limit: limit.to_string() }
    }

    fn value(&self) -> u32 {
        self.limit.parse().unwrap_or(DEFAULT_LIMIT)
    }
}

/// One server's setting.
#[derive(Clone, Debug, PartialEq)]
enum Limit {
    Saved(Shown),
    /// `next` shows at once; `previous` comes back if the server refuses.
    Saving { next: Shown, previous: Shown, since: f64 },
}

impl Limit {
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
    /// `None` until the server answers, and on one that can't be configured.
    limit: Option<Limit>,
}

#[derive(Debug, Default)]
pub struct State(BTreeMap<ServerKey, Entry>);

enum Event {
    Loaded { value: u32, changes: u64 },
    Picked { value: u32, now: f64 },
    Settled { ok: bool },
}

/// Seconds after which a save's reply is taken as lost with its connection.
const SAVE_LOST: f64 = 30.0;

impl State {
    /// Returns what to send to the server, if anything.
    fn step(&mut self, server: &ServerKey, event: Event) -> Option<u32> {
        let entry = self.0.entry(server.clone()).or_default();
        let (limit, send) = match (entry.limit.take(), event) {
            (_, Event::Loaded { value, changes }) if changes == entry.changes => {
                (Some(Limit::Saved(Shown::new(value))), None)
            }
            (Some(Limit::Saved(previous)), Event::Picked { value, now }) if previous.value() != value => {
                entry.changes += 1;
                (Some(Limit::Saving { next: Shown::new(value), previous, since: now }), Some(value))
            }
            (Some(Limit::Saving { next, previous, .. }), Event::Settled { ok }) => {
                (Some(Limit::Saved(if ok { next } else { previous })), None)
            }
            (limit, _) => (limit, None),
        };
        entry.limit = limit;
        send
    }

    /// The change count a read starting now carries, or `None` while a save is on its way.
    fn read(&mut self, server: &ServerKey, now: f64) -> Option<u64> {
        let entry = self.0.entry(server.clone()).or_default();
        if let Some(Limit::Saving { since, .. }) = entry.limit {
            if now - since < SAVE_LOST {
                return None;
            }
            entry.limit = None;
        }
        Some(entry.changes)
    }
}

#[derive(Clone, Debug)]
pub enum Request {
    Load { server: ServerKey, changes: u64 },
    Save { server: ServerKey, value: u32 },
}

#[derive(Clone, Debug)]
pub enum Reply {
    /// `value` is `None` when the config couldn't be read.
    Loaded { server: ServerKey, changes: u64, value: Option<u32> },
    Saved { server: ServerKey, failed: Option<WireError> },
}

/// Reads `subagents.max_concurrent` from `GET /api/config` entries, defaulting when unset.
pub fn parse_limit_bytes(bytes: &[u8]) -> Result<u32, String> {
    let entries = quati_kit::json::from_slice::<serde_json::Value>(bytes).map_err(|e| e.to_string())?;
    let entries = entries.as_array().ok_or_else(|| "config response is not a list".to_owned())?;
    let mut limit = DEFAULT_LIMIT;
    for entry in entries {
        let Some(value) = entry.pointer("/info/subagents/max_concurrent").and_then(serde_json::Value::as_u64) else {
            continue;
        };
        if let Some(parsed) = u32::try_from(value).ok().filter(|n| *n > 0) {
            limit = parsed;
        }
    }
    Ok(limit)
}

pub(crate) async fn execute(srv: &Server, request: Request) -> Reply {
    match request {
        Request::Load { server, changes } => Reply::Loaded {
            server,
            changes,
            value: srv.get_json_with("/api/config", parse_limit_bytes).await.ok(),
        },
        Request::Save { server, value } => {
            let body = serde_json::json!({ "subagents": { "max_concurrent": value } });
            Reply::Saved { server, failed: srv.write("PATCH", "/api/experimental/config", Some(body)).await.err() }
        }
    }
}

pub fn apply(host: &mut dyn SettingsHost, reply: Reply, tx: &mut Tx) {
    let (server, event, failed) = match reply {
        Reply::Loaded { server, changes, value: Some(value) } => (server, Event::Loaded { value, changes }, None),
        Reply::Loaded { value: None, .. } => return,
        Reply::Saved { server, failed } => (server, Event::Settled { ok: failed.is_none() }, failed),
    };
    tx.instant();
    if let Some(value) = host.settings_pages_mut().subagent_limit.step(&server, event) {
        send(host, server.clone(), Request::Save { server, value });
    }
    if let Some(e) = failed {
        host.toast_failed_wire(t!("common.requestFailed").into(), &e);
    }
}

fn send(host: &mut dyn SettingsHost, server: ServerKey, request: Request) {
    host.spawn_job(SettingsJob::ForServer { server, request: SettingsRequest::SubagentLimit(request) });
}

/// Reads the active server's setting. A read-only connection couldn't change it, so it shows none.
pub(crate) fn load(host: &mut dyn SettingsHost) {
    if !host.can_write() {
        return;
    }
    let server = host.active_server_key();
    let now = host.clock();
    if let Some(changes) = host.settings_pages_mut().subagent_limit.read(&server, now) {
        send(host, server.clone(), Request::Load { server, changes });
    }
}

fn pick(host: &mut dyn SettingsHost, id: &str, _: &mut Tx) {
    let Ok(value) = id.parse::<u32>() else { return };
    if !host.can_write() {
        return;
    }
    let server = host.active_server_key();
    let now = host.clock();
    if let Some(value) = host.settings_pages_mut().subagent_limit.step(&server, Event::Picked { value, now }) {
        send(host, server.clone(), Request::Save { server, value });
    }
}

fn shown(s: &dyn SettingsHost) -> Option<&Shown> {
    s.settings_pages().subagent_limit.0.get(&s.active_server_key())?.limit.as_ref().map(Limit::shown)
}

fn current(s: &dyn SettingsHost) -> &str {
    shown(s).map_or(DEFAULT_ID, |shown| shown.limit.as_str())
}

fn options(s: &dyn SettingsHost) -> Vec<(String, String)> {
    let current = shown(s).and_then(|shown| shown.limit.parse::<u32>().ok());
    let mut limits: Vec<u32> = LIMITS.into_iter().chain(current).collect();
    limits.sort_unstable();
    limits.dedup();
    limits
        .into_iter()
        .map(|n| (n.to_string(), plural!("rune.settings.subagentLimit.count", n as usize)))
        .collect()
}

fn visible(_: &crate::Settings, s: &dyn SettingsHost) -> bool {
    shown(s).is_some() && !s.subagent_limit_off(&s.active_server_key())
}

fn enabled(s: &dyn SettingsHost) -> bool {
    !matches!(
        s.settings_pages().subagent_limit.0.get(&s.active_server_key()).and_then(|entry| entry.limit.as_ref()),
        Some(Limit::Saving { .. })
    )
}

pub(crate) const PREFERENCE: PreferenceRow = PreferenceRow::select(
    PreferencePage::General,
    PreferenceKey::new("settings-subagent-limit", "settings-subagent-limit-select"),
    key!("rune.settings.general.row.subagentLimit.title"),
    RowDescription::Static(key!("rune.settings.general.row.subagentLimit.description")),
    options,
    ChoiceCurrent::Borrowed(current),
    ChoiceWrite::Host(pick),
)
.keywords("subagents concurrent concurrency limit parallel at once subagentes simultâneos limite")
.choice_enabled(enabled)
.visible(visible);

#[cfg(test)]
mod tests {
    use super::*;

    fn loaded(value: u32) -> (ServerKey, State) {
        let server = ServerKey::sidecar();
        let mut state = State::default();
        let changes = state.read(&server, 0.0).unwrap();
        state.step(&server, Event::Loaded { value, changes });
        (server, state)
    }

    fn shown_value(state: &State, server: &ServerKey) -> u32 {
        state.0[server].limit.as_ref().unwrap().shown().value()
    }

    #[test]
    fn a_refused_save_goes_back_to_the_previous_limit() {
        let (server, mut state) = loaded(4);
        assert_eq!(state.step(&server, Event::Picked { value: 4, now: 0.0 }), None);
        assert_eq!(state.step(&server, Event::Picked { value: 8, now: 0.0 }), Some(8));
        assert_eq!(shown_value(&state, &server), 8);
        state.step(&server, Event::Settled { ok: false });
        assert_eq!(shown_value(&state, &server), 4);
    }

    #[test]
    fn a_read_from_before_a_change_does_not_undo_it() {
        let (server, mut state) = loaded(4);
        let changes = state.read(&server, 0.0).unwrap();
        state.step(&server, Event::Picked { value: 8, now: 0.0 });
        state.step(&server, Event::Loaded { value: 4, changes });
        assert_eq!(shown_value(&state, &server), 8);
    }

    #[test]
    fn a_save_whose_reply_was_lost_is_read_again() {
        let (server, mut state) = loaded(4);
        state.step(&server, Event::Picked { value: 8, now: 0.0 });
        assert_eq!(state.read(&server, 1.0), None);
        let changes = state.read(&server, SAVE_LOST).unwrap();
        state.step(&server, Event::Loaded { value: 4, changes });
        assert_eq!(shown_value(&state, &server), 4);
        assert_eq!(state.step(&server, Event::Picked { value: 8, now: SAVE_LOST }), Some(8));
    }

    #[test]
    fn reads_the_last_document_and_defaults_when_unset() {
        let bytes = br#"[{"type":"document","info":{"subagents":{"max_concurrent":2}}},{"type":"document","info":{"subagents":{"max_concurrent":6}}}]"#;
        assert_eq!(parse_limit_bytes(bytes), Ok(6));
        let unset = br#"[{"type":"document","info":{}}]"#;
        assert_eq!(parse_limit_bytes(unset), Ok(4));
        let zero = br#"[{"type":"document","info":{"subagents":{"max_concurrent":0}}}]"#;
        assert_eq!(parse_limit_bytes(zero), Ok(4));
    }
}
