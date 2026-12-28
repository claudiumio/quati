//! The "Compact context at" field of Settings > Models and Settings > Roles: `compaction.limit` in the selected
//! server's global config.

use quati_i18n::t;
use quati_kit::servers::ServerKey;
use quati_ui::palette::Pal;
use rune::{El, TextEdit};

use super::super::revealable;
use super::{CTRL, Snapshot, State};
use crate::host::SettingsHost;
use crate::jobs::{SettingsJob, SettingsRequest};

/// The compaction limit as typed, and the server whose config it edits. Compared with that server's
/// [`Snapshot::compaction_limit`] to tell an edit from the saved value.
pub struct CompactionField {
    server: ServerKey,
    pub edit: TextEdit,
}

impl Default for CompactionField {
    fn default() -> Self {
        Self { server: ServerKey::new(""), edit: TextEdit::new("") }
    }
}

impl State {
    /// Puts back the limit `key` had before its write of `failed` failed, unless a newer write replaced it. The field
    /// follows only while it still shows `failed`, so text typed since, or another server's field, stays.
    pub fn revert_compaction_limit(&mut self, key: &ServerKey, failed: &str, previous: &str) {
        let Some(snapshot) = self.by_server.get_mut(key).filter(|snapshot| snapshot.compaction_limit == failed) else {
            return;
        };
        snapshot.compaction_limit = previous.to_owned();
        if self.compaction.server == *key && self.compaction.edit.text == failed {
            self.compaction.edit = TextEdit::new(previous);
        }
    }
}

/// Shows the selected server's saved limit in the field.
pub(super) fn reset_compaction_field(s: &mut dyn SettingsHost) {
    let st = s.settings_pages_mut();
    let server = st.server.key.clone();
    let edit = TextEdit::new(st.roles.compaction_limit(&server));
    st.roles.compaction = CompactionField { server, edit };
}

/// Stores a loaded snapshot, keeping a limit that is being typed.
pub fn apply_loaded(s: &mut dyn SettingsHost, key: ServerKey, snapshot: Snapshot) {
    let roles = &mut s.settings_pages_mut().roles;
    let untouched = roles.compaction.server == key && roles.compaction.edit.text == roles.compaction_limit(&key);
    roles.by_server.insert(key, snapshot);
    if untouched {
        reset_compaction_field(s);
    }
}

/// Saves the typed `compaction.limit` in its server's global config: empty clears it, digit separators are
/// ignored, and anything else that isn't a number goes back to the saved value.
pub fn commit_compaction_limit(s: &mut dyn SettingsHost) {
    let roles = &mut s.settings_pages_mut().roles;
    let key = roles.compaction.server.clone();
    let typed: String = roles.compaction.edit.text.chars().filter(|c| !matches!(c, '.' | ',' | '_') && !c.is_whitespace()).collect();
    if typed == roles.compaction_limit(&key) {
        return;
    }
    let value = typed.parse::<u32>().ok();
    if value.is_none() && !typed.is_empty() {
        return reset_compaction_field(s);
    }
    let saved = value.map_or_else(String::new, |tokens| tokens.to_string());
    roles.compaction.edit = TextEdit::new(&saved);
    let previous = std::mem::replace(&mut roles.by_server.entry(key.clone()).or_default().compaction_limit, saved);
    s.spawn_job(SettingsJob::ForServer { server: key.clone(), request: SettingsRequest::SetCompactionLimit { key, value, previous } });
}

pub(super) fn compaction_row<H: SettingsHost + 'static>(s: &H, p: &Pal) -> El {
    const TARGET: &str = "settings-compaction";
    let title = t!("rune.settings.models.compaction.title");
    let control = super::super::text_field_with_commit::<H>(
        p,
        "settings-compaction-input",
        title,
        t!("settings.models.titleModel.automatic"),
        &s.settings_pages().roles.compaction.edit,
        CTRL,
        |st| &mut st.roles.compaction.edit,
        |_, _| {},
        |s, tx| {
            tx.instant();
            commit_compaction_limit(s);
        },
    );
    revealable(s, p, TARGET, 20.0, crate::setting(p, TARGET, title, t!("rune.settings.models.compaction.description"), control))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn saving(typed: &str) -> (State, ServerKey) {
        let key = ServerKey::new("a");
        let mut state = State::default();
        state.by_server.insert(key.clone(), Snapshot { compaction_limit: "300".into(), ..Snapshot::default() });
        state.compaction = CompactionField { server: key.clone(), edit: TextEdit::new(typed) };
        (state, key)
    }

    #[test]
    fn failed_limit_goes_back_to_the_previous_one() {
        let (mut state, key) = saving("300");
        state.revert_compaction_limit(&key, "300", "250000");
        assert_eq!(state.compaction_limit(&key), "250000");
        assert_eq!(state.compaction.edit.text, "250000");
    }

    #[test]
    fn failed_limit_keeps_text_typed_since() {
        let (mut state, key) = saving("30000");
        state.revert_compaction_limit(&key, "300", "250000");
        assert_eq!(state.compaction_limit(&key), "250000");
        assert_eq!(state.compaction.edit.text, "30000");
    }

    #[test]
    fn failed_limit_leaves_another_servers_field() {
        let (mut state, key) = saving("300");
        state.compaction.server = ServerKey::new("b");
        state.revert_compaction_limit(&key, "300", "250000");
        assert_eq!(state.compaction_limit(&key), "250000");
        assert_eq!(state.compaction.edit.text, "300");
    }

    #[test]
    fn failed_limit_keeps_a_newer_write() {
        let (mut state, key) = saving("300");
        state.revert_compaction_limit(&key, "100", "250000");
        assert_eq!(state.compaction_limit(&key), "300");
        assert_eq!(state.compaction.edit.text, "300");
    }
}
