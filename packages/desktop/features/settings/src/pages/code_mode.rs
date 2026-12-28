//! Settings › General › Code Mode: how much of the agent's work goes through scripts, saved in the server's config.

use quati_i18n::{key, t};
use quati_kit::servers::ServerKey;
use rune::Tx;

use crate::host::SettingsHost;
use crate::jobs::{SettingsJob, SettingsRequest};
use crate::preferences::{ChoiceCurrent, ChoiceWrite, PreferenceKey, PreferencePage, PreferenceRow, RowDescription, map_options};

/// The server's `codemode` and `full_codemode` flags as the one choice they make together.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CodeModeLevel {
    /// Every tool runs inside scripts, Quati's own included.
    Full,
    /// Only MCP and plugin tools run inside scripts.
    Partial,
    /// No scripts: every tool is called directly.
    Off,
}

impl CodeModeLevel {
    const ALL: [Self; 3] = [Self::Full, Self::Partial, Self::Off];

    pub const fn from_flags(codemode: bool, full: bool) -> Self {
        match (codemode, full) {
            (false, _) => Self::Off,
            (true, false) => Self::Partial,
            (true, true) => Self::Full,
        }
    }

    /// The `codemode` and `full_codemode` values that select this level.
    pub const fn flags(self) -> (bool, bool) {
        match self {
            Self::Full => (true, true),
            Self::Partial => (true, false),
            Self::Off => (false, false),
        }
    }

    const fn name(self) -> &'static str {
        match self {
            Self::Full => "full",
            Self::Partial => "partial",
            Self::Off => "off",
        }
    }

    fn label(self) -> &'static str {
        match self {
            Self::Full => t!("rune.settings.general.row.codeMode.full"),
            Self::Partial => t!("rune.settings.general.row.codeMode.partial"),
            Self::Off => t!("rune.settings.general.row.codeMode.off"),
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub enum SaveState {
    #[default]
    Idle,
    Saving { server: ServerKey, level: CodeModeLevel },
}

pub enum SaveEvent {
    Pick { server: ServerKey, level: CodeModeLevel },
    Saved { server: ServerKey, level: CodeModeLevel },
    /// The server connection's reply queue was discarded before `Saved` could arrive.
    Dropped { server: ServerKey },
}

pub fn step(state: &mut SaveState, event: SaveEvent) -> bool {
    match event {
        SaveEvent::Pick { server, level } => {
            if !matches!(state, SaveState::Idle) {
                return false;
            }
            *state = SaveState::Saving { server, level };
            true
        }
        SaveEvent::Saved { server, level } => {
            if *state == (SaveState::Saving { server, level }) {
                *state = SaveState::Idle;
                return true;
            }
            false
        }
        SaveEvent::Dropped { server } => {
            if matches!(state, SaveState::Saving { server: saving, .. } if *saving == server) {
                *state = SaveState::Idle;
                return true;
            }
            false
        }
    }
}

fn current(s: &dyn SettingsHost) -> &str {
    let server = s.active_server_key();
    let level = match &s.settings_pages().code_mode {
        SaveState::Saving { server: saving, level } if *saving == server => Some(*level),
        _ => s.code_mode_level(&server),
    };
    level.unwrap_or(CodeModeLevel::Full).name()
}

fn pick(host: &mut dyn SettingsHost, id: &str, _: &mut Tx) {
    let Some(level) = CodeModeLevel::ALL.into_iter().find(|level| level.name() == id) else { return };
    if !host.can_write() || current(host) == id {
        return;
    }
    let server = host.active_server_key();
    if !step(&mut host.settings_pages_mut().code_mode, SaveEvent::Pick { server: server.clone(), level }) {
        return;
    }
    host.spawn_job(SettingsJob::ForServer {
        server: server.clone(),
        request: SettingsRequest::SetCodeMode { key: server, level },
    });
}

/// Hidden while the flags load, on servers without the `codemode` flag, and where the server can't be configured.
pub(crate) const PREFERENCE: PreferenceRow = PreferenceRow::select(
    PreferencePage::General,
    PreferenceKey::new("settings-code-mode", "settings-code-mode-select"),
    key!("rune.settings.general.row.codeMode.title"),
    RowDescription::Static(key!("rune.settings.general.row.codeMode.description")),
    |_| map_options(&CodeModeLevel::ALL, CodeModeLevel::name, CodeModeLevel::label),
    ChoiceCurrent::Borrowed(current),
    ChoiceWrite::Host(pick),
)
.keywords("code mode codemode scripts execute tokens context javascript tools mcp")
.choice_enabled(|s| matches!(s.settings_pages().code_mode, SaveState::Idle))
.visible(|_, s| s.can_write() && s.code_mode_level(&s.active_server_key()).is_some());

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn levels_round_trip_through_the_server_flags() {
        for level in CodeModeLevel::ALL {
            let (codemode, full) = level.flags();
            assert_eq!(CodeModeLevel::from_flags(codemode, full), level);
        }
        assert_eq!(CodeModeLevel::from_flags(false, true), CodeModeLevel::Off);
    }

    #[test]
    fn a_second_pick_cannot_replace_a_save_in_progress() {
        let server = ServerKey::sidecar();
        let mut state = SaveState::Idle;
        assert!(step(&mut state, SaveEvent::Pick { server: server.clone(), level: CodeModeLevel::Partial }));
        assert!(!step(&mut state, SaveEvent::Pick { server: server.clone(), level: CodeModeLevel::Off }));
        assert!(!step(&mut state, SaveEvent::Pick { server: ServerKey::new("another-server"), level: CodeModeLevel::Off }));
        assert!(!step(&mut state, SaveEvent::Saved { server: ServerKey::new("another-server"), level: CodeModeLevel::Partial }));
        assert!(!step(&mut state, SaveEvent::Saved { server: server.clone(), level: CodeModeLevel::Off }));
        assert_eq!(state, SaveState::Saving { server: server.clone(), level: CodeModeLevel::Partial });
        assert!(step(&mut state, SaveEvent::Saved { server: server.clone(), level: CodeModeLevel::Partial }));
        assert!(step(&mut state, SaveEvent::Pick { server: server.clone(), level: CodeModeLevel::Off }));
        assert_eq!(state, SaveState::Saving { server, level: CodeModeLevel::Off });
    }

    #[test]
    fn a_discarded_connection_queue_returns_a_save_to_idle() {
        let server = ServerKey::sidecar();
        let other = ServerKey::new("another-server");
        let mut state = SaveState::Saving { server: server.clone(), level: CodeModeLevel::Partial };
        assert!(!step(&mut state, SaveEvent::Dropped { server: other }));
        assert_eq!(state, SaveState::Saving { server: server.clone(), level: CodeModeLevel::Partial });
        assert!(step(&mut state, SaveEvent::Dropped { server: server.clone() }));
        assert_eq!(state, SaveState::Idle);
        assert!(step(&mut state, SaveEvent::Pick { server, level: CodeModeLevel::Off }));
    }
}
