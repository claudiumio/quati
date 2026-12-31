//! Settings › Experimental (`settings/experimental/experimental.tsx`): Rune's own Readability, Styled menus (macOS) and Snooze tabs; then the host's Developer section (Rewind).

use quati_i18n::{key, t};
use quati_ui::palette::Pal;
use quati_ui::popup::PopupHost;
use rune::{El, Tx, col};

use quati_kit::servers::ServerKey;

use super::{header, page};
use crate::host::SettingsHost;
use crate::jobs::{McpAppsSaveError, SettingsJob, SettingsRequest};
use crate::preferences::{self, PreferenceKey, PreferencePage, PreferenceRow};
use crate::{Settings, list};

/// Explicit save state machine for a server-backed experimental flag toggle.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub enum FlagState {
    #[default]
    Idle,
    Saving {
        server: ServerKey,
        optimistic: bool,
    },
}

pub enum FlagEvent {
    Toggle { server: ServerKey, value: bool },
    Saved { server: ServerKey },
    /// The server connection's reply queue was discarded before `Saved` could arrive.
    Dropped { server: ServerKey },
}

pub fn step_flag(state: &mut FlagState, event: FlagEvent) {
    match event {
        FlagEvent::Toggle { server, value } => {
            *state = FlagState::Saving { server, optimistic: value };
        }
        FlagEvent::Saved { server } => {
            if matches!(state, FlagState::Saving { server: s, .. } if *s == server) {
                *state = FlagState::Idle;
            }
        }
        FlagEvent::Dropped { server } => {
            if matches!(state, FlagState::Saving { server: s, .. } if *s == server) {
                *state = FlagState::Idle;
            }
        }
    }
}

fn flag_checked(state: &FlagState, server: &ServerKey, current: Option<bool>) -> bool {
    if let FlagState::Saving { server: saving, optimistic } = state
        && *saving == *server
    {
        return *optimistic;
    }
    current == Some(true)
}

/// MCP Apps run on native desktop only, when the active server can be configured.
pub fn mcp_apps_visible(s: &dyn SettingsHost) -> bool {
    #[cfg(target_arch = "wasm32")]
    {
        let _ = s;
        false
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        s.can_write() && s.mcp_apps_flag(&s.active_server_key()).is_some()
    }
}

/// Lazy skill loading runs on native desktop only, when the active server can be configured.
pub fn skill_lazy_visible(s: &dyn SettingsHost) -> bool {
    #[cfg(target_arch = "wasm32")]
    {
        let _ = s;
        false
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        s.can_write() && s.skill_lazy_flag(&s.active_server_key()).is_some()
    }
}

fn toggle_mcp_apps(host: &mut dyn SettingsHost) {
    if !host.can_write() {
        return;
    }
    let server = host.active_server_key();
    let next = !flag_checked(&host.settings_pages().mcp_apps, &server, host.mcp_apps_flag(&server));
    step_flag(
        &mut host.settings_pages_mut().mcp_apps,
        FlagEvent::Toggle { server: server.clone(), value: next },
    );
    host.spawn_job(SettingsJob::ForServer {
        server: server.clone(),
        request: SettingsRequest::SetExperimentalFlag { key: server, flag: "mcp_apps", value: next },
    });
}

fn toggle_skill_lazy(host: &mut dyn SettingsHost) {
    if !host.can_write() {
        return;
    }
    let server = host.active_server_key();
    let next = !flag_checked(&host.settings_pages().skill_lazy, &server, host.skill_lazy_flag(&server));
    step_flag(
        &mut host.settings_pages_mut().skill_lazy,
        FlagEvent::Toggle { server: server.clone(), value: next },
    );
    host.spawn_job(SettingsJob::ForServer {
        server: server.clone(),
        request: SettingsRequest::SetExperimentalFlag { key: server, flag: "skill_lazy", value: next },
    });
}

pub fn apply_saved(
    host: &mut dyn SettingsHost,
    tx: &mut Tx,
    key: ServerKey,
    flag: &str,
    value: bool,
    outcome: Result<(), McpAppsSaveError>,
) {
    tx.instant();
    let mcp_apps = flag == "mcp_apps";
    step_flag(
        match mcp_apps {
            true => &mut host.settings_pages_mut().mcp_apps,
            false => &mut host.settings_pages_mut().skill_lazy,
        },
        FlagEvent::Saved { server: key.clone() },
    );
    match outcome {
        Ok(()) => match mcp_apps {
            true => host.on_mcp_apps_changed(&key, Some(value), tx),
            false => host.on_skill_lazy_changed(&key, Some(value), tx),
        },
        Err(e) => {
            match mcp_apps {
                true => host.on_mcp_apps_changed(&key, None, tx),
                false => host.on_skill_lazy_changed(&key, None, tx),
            }
            match e {
                McpAppsSaveError::Overridden => {
                    let message = match mcp_apps {
                        true => t!("rune.settings.experimental.row.mcpApps.overridden"),
                        false => t!("rune.settings.experimental.row.skillLazy.overridden"),
                    };
                    host.toast_fail(t!("common.requestFailed").into(), message.into());
                }
                McpAppsSaveError::Wire(e) => host.toast_failed_wire(t!("common.requestFailed").into(), &e),
            }
        }
    }
}

const fn exp_switch(
    target: &'static str,
    control: &'static str,
    title: quati_i18n::Key,
    description: quati_i18n::Key,
    get: fn(&Settings) -> bool,
    write: fn(&mut Settings, bool),
    keywords: &'static str,
) -> PreferenceRow {
    PreferenceRow::switch(PreferencePage::Experimental, PreferenceKey::new(target, control), title, description, get, write).keywords(keywords)
}

/// Static descriptors shared between the Experimental page and Settings search (`search::index`).
pub const PREFERENCES: &[PreferenceRow] = &[
    exp_switch("settings-new-code-mode-timeline", "new-code-mode-timeline-switch", key!("settings.experimental.row.newCodeModeTimeline.title"), key!("settings.experimental.row.newCodeModeTimeline.description"), Settings::new_code_mode_timeline, |x, on| x.new_code_mode_timeline = Some(on), "new code mode timeline flatten execute scripts tools"),
    exp_switch("settings-transcript-media", "transcript-media-switch", key!("settings.experimental.row.transcriptMedia.title"), key!("settings.experimental.row.transcriptMedia.description"), Settings::transcript_media, |x, on| x.transcript_media = Some(on), "media images video audio gallery screenshots timeline transcript"),
    exp_switch("settings-model-roles", "model-roles-switch", key!("settings.experimental.row.modelRoles.title"), key!("settings.experimental.row.modelRoles.description"), Settings::model_roles, |x, on| x.model_roles = Some(on), "roles subagents general explore title model overrides"),
    exp_switch("settings-timeline-tiles", "timeline-tiles-switch", key!("rune.settings.experimental.row.timelineTiles.title"), key!("rune.settings.experimental.row.timelineTiles.description"), Settings::timeline_tiles, |x, on| x.timeline_tiles = Some(on), "timeline icon tiles squircle pip subagent script shell notice"),
    exp_switch("settings-readability", "readability-switch", key!("rune.settings.experimental.row.readability.title"), key!("rune.settings.experimental.row.readability.description"), Settings::readability, |x, on| x.readability = Some(on), "readability contrast line width measure typography halation font"),
    exp_switch("settings-snooze-tabs", "snooze-tabs-switch", key!("rune.settings.experimental.row.snoozeTabs.title"), key!("rune.settings.experimental.row.snoozeTabs.description"), Settings::snooze_tabs, |x, on| x.snooze_tabs = Some(on), "snooze later remind hide tabs away come back timer"),
    exp_switch("settings-sources", "sources-switch", key!("rune.settings.experimental.row.sources.title"), key!("rune.settings.experimental.row.sources.description"), Settings::sources, |x, on| x.sources = Some(on), "sources web search citations pages links"),
    exp_switch("settings-find-previews", "find-previews-switch", key!("rune.settings.experimental.row.findPreviews.title"), key!("rune.settings.experimental.row.findPreviews.description"), Settings::find_previews, |x, on| x.find_previews = Some(on), "find search preview matches results wheel marker rail jump"),
    exp_switch("settings-unified-search", "unified-search-switch", key!("rune.settings.experimental.row.unifiedSearch.title"), key!("rune.settings.experimental.row.unifiedSearch.description"), Settings::unified_search, |x, on| x.unified_search = Some(on), "unified search palette sessions projects commands archived tabs filter"),
    #[cfg(target_os = "macos")]
    exp_switch("settings-styled-menus", "styled-menus-switch", key!("rune.settings.experimental.row.styledMenus.title"), key!("rune.settings.experimental.row.styledMenus.description"), Settings::styled_menus, |x, on| x.styled_menus = Some(on), "styled menus drawn popover native nsmenu context menu"),
];

pub fn view<H: SettingsHost + PopupHost + 'static>(s: &H, p: &Pal) -> El {
    let mut rows = preferences::render_rows(s, p, PREFERENCES);
    let mut insert_at = usize::from(rows.first().is_some_and(|(k, _)| *k == "settings-question-composer"));
    if mcp_apps_visible(s) {
        let server = s.active_server_key();
        let checked = flag_checked(&s.settings_pages().mcp_apps, &server, s.mcp_apps_flag(&server));
        let control = crate::switch(p, "mcp-apps-switch", checked)
            .on_press(|host: &mut H| toggle_mcp_apps(host));
        let row = crate::setting(
            p,
            "settings-mcp-apps",
            t!("rune.settings.experimental.row.mcpApps.title"),
            t!("rune.settings.experimental.row.mcpApps.description"),
            control,
        );
        rows.insert(insert_at, ("settings-mcp-apps", row));
        insert_at += 1;
    }
    if skill_lazy_visible(s) {
        let server = s.active_server_key();
        let checked = flag_checked(&s.settings_pages().skill_lazy, &server, s.skill_lazy_flag(&server));
        let control = crate::switch(p, "skill-lazy-switch", checked)
            .on_press(|host: &mut H| toggle_skill_lazy(host));
        let row = crate::setting(
            p,
            "settings-skill-lazy",
            t!("rune.settings.experimental.row.skillLazy.title"),
            t!("rune.settings.experimental.row.skillLazy.description"),
            control,
        );
        rows.insert(insert_at, ("settings-skill-lazy", row));
    }
    let developer = s.developer_section(p).map(|section| super::revealable(s, p, "record-glitches", 0.0, section));
    let body = col()
        .w_full()
        .gap(32.0)
        .child(list(p, "experimental-list", super::rows(s, p, 20.0, rows)))
        .children(developer);
    page(p, "settings-experimental-page", header(p, t!("settings.tab.experimental"), t!("settings.experimental.description")), body)
}
