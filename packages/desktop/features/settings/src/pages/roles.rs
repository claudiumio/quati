//! Settings > Roles (`packages/app/src/settings/roles/agent-models.ts`, `roles.tsx`,
//! `opencode#69420`): reads and writes global config `agents.<id>.model` via `GET /api/config`
//! and `PATCH /api/experimental/config` for subagents (`general`, `explore`, and custom
//! subagents) and background tasks (`title`), plus the fallback Title generation model card on
//! Settings > Models while the Model roles experiment is switched off.

use std::collections::HashMap;

use quati_i18n::t;
use quati_kit::json::__serde::de::{self, Deserialize, Deserializer, MapAccess, SeqAccess, Visitor};
use quati_kit::json::lenient::{
    KeyStr, StrictIgnored, StrictLenientBool, StrictLenientStr, StrictLenientString, StrictLenientU64, lenient_arms,
    strict_drain_map, strict_drain_seq, strict_map,
};
use quati_kit::servers::ServerKey;
use quati_ui::focus::FocusExt;
use quati_ui::palette::Pal;
use quati_ui::popup::{self, Item, Menu, MenuButton as _, PopupHost};
use quati_ui::virtual_key::with_prefixed_key;
use rune::{Align, Color, El, TextEdit, TextStyle, Tx, col, icon, row, text};
use rune_theme_opencode::icons as ic;

use super::{header_with, page_with, revealable, section};
use crate::host::SettingsHost;
use crate::jobs::{SettingsJob, SettingsRequest};
use crate::pages::models::group_models;

const CTRL: TextStyle = TextStyle::new(13.0, 440.0).lh(16.0);

/// Parsed `providerID/modelID[#variant]` reference (`AgentModelRef`, `agent-models.ts`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AgentModelRef {
    pub provider_id: String,
    pub model_id: String,
    pub variant: Option<String>,
}

/// Built-in subagent identifiers shown on Settings > Roles (`BuiltinSubagentID`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BuiltinSubagent {
    General,
    Explore,
}

impl BuiltinSubagent {
    pub const ALL: [Self; 2] = [Self::General, Self::Explore];

    pub const fn id(self) -> &'static str {
        match self {
            Self::General => "general",
            Self::Explore => "explore",
        }
    }

    pub fn title(self) -> &'static str {
        match self {
            Self::General => t!("settings.roles.subagent.general.title"),
            Self::Explore => t!("settings.roles.subagent.explore.title"),
        }
    }

    pub fn description(self) -> &'static str {
        match self {
            Self::General => t!("settings.roles.subagent.general.description"),
            Self::Explore => t!("settings.roles.subagent.explore.description"),
        }
    }
}

/// A visible subagent entry in global config (`SubagentEntry`, `agent-models.ts`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SubagentEntry {
    pub id: String,
    pub builtin: Option<BuiltinSubagent>,
    pub description: Option<String>,
}

/// Global agent models and visible subagents parsed from `GET /api/config` (`GlobalAgentModelsSnapshot`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Snapshot {
    pub models: HashMap<String, String>,
    pub subagents: Vec<SubagentEntry>,
    /// `compaction.limit` in tokens. Empty when unset.
    pub compaction_limit: String,
}

impl Default for Snapshot {
    fn default() -> Self {
        Self { models: HashMap::new(), subagents: default_subagents(), compaction_limit: String::new() }
    }
}

fn default_subagents() -> Vec<SubagentEntry> {
    BuiltinSubagent::ALL
        .into_iter()
        .map(|b| SubagentEntry { id: b.id().to_owned(), builtin: Some(b), description: None })
        .collect()
}

/// Parses `provider/model` or `provider/model#variant` (`parseAgentModelRef`, `agent-models.ts`).
pub fn parse_agent_model_ref(raw: &str) -> Option<AgentModelRef> {
    let (provider_id, rest) = raw.trim().split_once('/')?;
    let (model_id, variant) = rest.split_once('#').map_or((rest, None), |(m, v)| (m, non_empty(Some(v))));
    if provider_id.is_empty() || model_id.is_empty() {
        return None;
    }
    Some(AgentModelRef { provider_id: provider_id.to_owned(), model_id: model_id.to_owned(), variant })
}

/// `s` as an owned string, unless it is missing or empty.
fn non_empty(s: Option<&str>) -> Option<String> {
    s.filter(|s| !s.is_empty()).map(str::to_owned)
}

#[derive(Default)]
struct RawAgent {
    model: Option<String>,
    mode: Option<String>,
    description: Option<String>,
    hidden: Option<bool>,
    disabled: bool,
}

fn build_snapshot(agents: HashMap<String, RawAgent>, compaction_limit: String) -> Snapshot {
    let models: HashMap<String, String> = agents.iter().filter_map(|(id, a)| Some((id.clone(), non_empty(a.model.as_deref())?))).collect();
    let mut subagents: Vec<SubagentEntry> = BuiltinSubagent::ALL
        .into_iter()
        .filter_map(|b| {
            let cfg = agents.get(b.id());
            (!cfg.is_some_and(|a| a.disabled)).then(|| SubagentEntry { id: b.id().to_owned(), builtin: Some(b), description: non_empty(cfg.and_then(|a| a.description.as_deref())) })
        })
        .collect();
    let mut custom: Vec<SubagentEntry> = agents
        .iter()
        .filter(|(id, a)| {
            !BuiltinSubagent::ALL.iter().any(|b| b.id() == id.as_str())
                && !a.disabled
                && a.hidden != Some(true)
                && matches!(a.mode.as_deref(), Some("subagent" | "all"))
        })
        .map(|(id, a)| SubagentEntry { id: id.clone(), builtin: None, description: non_empty(a.description.as_deref()) })
        .collect();
    custom.sort_by(|a, b| rune::text::compare_names(&a.id, &b.id));
    subagents.extend(custom);

    Snapshot { models, subagents, compaction_limit }
}

struct WireModelValue(String);

impl<'de> Deserialize<'de> for WireModelValue {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> Visitor<'de> for V {
            type Value = WireModelValue;
            fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str("any JSON")
            }
            fn visit_unit<E: de::Error>(self) -> Result<Self::Value, E> { Ok(WireModelValue(String::new())) }
            fn visit_none<E: de::Error>(self) -> Result<Self::Value, E> { Ok(WireModelValue(String::new())) }
            fn visit_bool<E: de::Error>(self, _: bool) -> Result<Self::Value, E> { Ok(WireModelValue(String::new())) }
            fn visit_i64<E: de::Error>(self, _: i64) -> Result<Self::Value, E> { Ok(WireModelValue(String::new())) }
            fn visit_u64<E: de::Error>(self, _: u64) -> Result<Self::Value, E> { Ok(WireModelValue(String::new())) }
            fn visit_f64<E: de::Error>(self, _: f64) -> Result<Self::Value, E> { Ok(WireModelValue(String::new())) }
            fn visit_str<E: de::Error>(self, v: &str) -> Result<Self::Value, E> {
                Ok(WireModelValue(v.trim().to_owned()))
            }
            fn visit_seq<A: SeqAccess<'de>>(self, seq: A) -> Result<Self::Value, A::Error> {
                strict_drain_seq(seq)?;
                Ok(WireModelValue(String::new()))
            }
            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
                let (mut provider, mut model, mut variant) = (None, None, None);
                while let Some(k) = map.next_key::<KeyStr<'de>>()? {
                    match &*k {
                        "providerID" => provider = map.next_value::<StrictLenientString>()?.0,
                        "model" => model = map.next_value::<StrictLenientString>()?.0,
                        "variant" => variant = map.next_value::<StrictLenientString>()?.0,
                        _ => {
                            map.next_value::<StrictIgnored>()?;
                        }
                    }
                }
                let formatted = match (provider, model) {
                    (Some(p), Some(m)) if !p.is_empty() && !m.is_empty() => match variant.filter(|s| !s.is_empty()) {
                        Some(v) => format!("{p}/{m}#{v}"),
                        None => format!("{p}/{m}"),
                    },
                    _ => String::new(),
                };
                Ok(WireModelValue(formatted))
            }
        }
        d.deserialize_any(V)
    }
}

#[derive(Default)]
struct WireAgentPatch {
    disabled: bool,
    model: Option<String>,
    mode: Option<String>,
    description: Option<String>,
    hidden: Option<bool>,
}

strict_map!('de, WireAgentPatch, WireAgentPatch::default(), |map| {
    let mut out = WireAgentPatch::default();
    while let Some(k) = map.next_key::<KeyStr<'de>>()? {
        match &*k {
            "disabled" => out.disabled = map.next_value::<StrictLenientBool>()?.0 == Some(true),
            "model" => out.model = Some(map.next_value::<WireModelValue>()?.0),
            "mode" => out.mode = map.next_value::<StrictLenientString>()?.0,
            "description" => out.description = map.next_value::<StrictLenientString>()?.0,
            "hidden" => out.hidden = map.next_value::<StrictLenientBool>()?.0,
            _ => {
                map.next_value::<StrictIgnored>()?;
            }
        }
    }
    Ok(out)
});

struct WireAgentsMap(HashMap<String, WireAgentPatch>);

strict_map!('de, WireAgentsMap, WireAgentsMap(HashMap::new()), |map| {
    let mut out = HashMap::new();
    while let Some(k) = map.next_key::<KeyStr<'de>>()? {
        out.insert(k.0.into_owned(), map.next_value::<WireAgentPatch>()?);
    }
    Ok(WireAgentsMap(out))
});

struct WireCompaction(Option<String>);

strict_map!('de, WireCompaction, WireCompaction(None), |map| {
    let mut limit = None;
    while let Some(k) = map.next_key::<KeyStr<'de>>()? {
        if &*k == "limit" {
            limit = map.next_value::<StrictLenientU64>()?.0.map(|tokens| tokens.to_string());
        } else {
            map.next_value::<StrictIgnored>()?;
        }
    }
    Ok(WireCompaction(limit))
});

#[derive(Default)]
struct WireRolesInfo {
    agents: HashMap<String, WireAgentPatch>,
    compaction_limit: Option<String>,
}

strict_map!('de, WireRolesInfo, WireRolesInfo::default(), |map| {
    let mut out = WireRolesInfo::default();
    while let Some(k) = map.next_key::<KeyStr<'de>>()? {
        match &*k {
            "agents" => out.agents = map.next_value::<WireAgentsMap>()?.0,
            "compaction" => out.compaction_limit = map.next_value::<WireCompaction>()?.0,
            _ => {
                map.next_value::<StrictIgnored>()?;
            }
        }
    }
    Ok(out)
});

enum WireRolesConfigEntry {
    Directory,
    Document(WireRolesInfo),
    Other,
}

strict_map!('de, WireRolesConfigEntry, WireRolesConfigEntry::Other, |map| {
    let mut ty = None;
    let mut info = WireRolesInfo::default();
    while let Some(k) = map.next_key::<KeyStr<'de>>()? {
        match &*k {
            "type" => ty = map.next_value::<StrictLenientStr<'de>>()?.0,
            "info" => info = map.next_value::<WireRolesInfo>()?,
            _ => {
                map.next_value::<StrictIgnored>()?;
            }
        }
    }
    Ok(match ty.as_deref() {
        Some("directory") => WireRolesConfigEntry::Directory,
        Some("document") => WireRolesConfigEntry::Document(info),
        _ => WireRolesConfigEntry::Other,
    })
});

struct WireGlobalAgentModels(Option<Snapshot>);

impl<'de> Deserialize<'de> for WireGlobalAgentModels {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> Visitor<'de> for V {
            lenient_arms!(WireGlobalAgentModels, WireGlobalAgentModels(None));
            fn visit_map<A: MapAccess<'de>>(self, map: A) -> Result<WireGlobalAgentModels, A::Error> {
                strict_drain_map(map)?;
                Ok(WireGlobalAgentModels(None))
            }
            fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<WireGlobalAgentModels, A::Error> {
                let mut agents: HashMap<String, RawAgent> = HashMap::new();
                let mut compaction_limit = None;
                while let Some(entry) = seq.next_element::<WireRolesConfigEntry>()? {
                    match entry {
                        WireRolesConfigEntry::Directory => {
                            strict_drain_seq(seq)?;
                            break;
                        }
                        WireRolesConfigEntry::Document(info) => {
                            compaction_limit = info.compaction_limit.or(compaction_limit);
                            for (id, patch) in info.agents {
                                let cur = agents.entry(id).or_default();
                                if patch.disabled {
                                    cur.disabled = true;
                                    continue;
                                }
                                cur.disabled = false;
                                cur.model = patch.model.or(cur.model.take());
                                cur.mode = patch.mode.or(cur.mode.take());
                                cur.description = patch.description.or(cur.description.take());
                                cur.hidden = patch.hidden.or(cur.hidden);
                            }
                        }
                        WireRolesConfigEntry::Other => {}
                    }
                }
                Ok(WireGlobalAgentModels(Some(build_snapshot(agents, compaction_limit.unwrap_or_default()))))
            }
        }
        d.deserialize_any(V)
    }
}

/// Streams `GET /api/config` JSON bytes directly into a global agent models [`Snapshot`] without
/// building a `serde_json::Value` DOM (returning `None` for non-array roots).
pub fn parse_global_agent_models_bytes(bytes: &[u8]) -> Result<Option<Snapshot>, String> {
    quati_kit::json::from_slice::<WireGlobalAgentModels>(bytes)
        .map(|r| r.0)
        .map_err(|e| e.to_string())
}

/// Per-server cached global agent models and visible subagents for Settings > Roles and Models.
#[derive(Default)]
pub struct State {
    pub by_server: HashMap<ServerKey, Snapshot>,
    pub compaction: CompactionField,
}

impl State {
    fn compaction_limit(&self, server: &ServerKey) -> &str {
        self.by_server.get(server).map_or("", |snap| snap.compaction_limit.as_str())
    }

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

    pub fn current(&self, server: &ServerKey, agent_id: &str) -> &str {
        self.by_server.get(server).and_then(|snap| snap.models.get(agent_id)).map_or("", String::as_str)
    }

    pub fn subagents(&self, server: &ServerKey) -> Vec<SubagentEntry> {
        self.by_server.get(server).map_or_else(default_subagents, |snap| snap.subagents.clone())
    }

    pub fn set_model(&mut self, server: ServerKey, agent_id: &str, value: String) -> String {
        let snap = self.by_server.entry(server).or_default();
        if value.is_empty() {
            snap.models.remove(agent_id).unwrap_or_default()
        } else {
            snap.models.insert(agent_id.to_owned(), value).unwrap_or_default()
        }
    }
}

/// Reads `GET /api/config` for the selected server to populate agent role rows.
pub fn load(s: &mut dyn SettingsHost) {
    reset_compaction_field(s);
    let key = s.settings_pages().server.key.clone();
    s.spawn_job(SettingsJob::ForServer { server: key.clone(), request: SettingsRequest::LoadAgentModels { key } });
}

/// Optimistically sets `agents.<agent_id>.model` on the selected server and writes
/// `PATCH /api/experimental/config`.
pub fn select(s: &mut dyn SettingsHost, agent_id: String, value: String) {
    let key = s.settings_pages().server.key.clone();
    let previous = s.settings_pages_mut().roles.set_model(key.clone(), &agent_id, value.clone());
    if previous == value {
        return;
    }
    s.spawn_job(SettingsJob::ForServer { server: key.clone(), request: SettingsRequest::SetAgentModel { key, agent_id, value, previous } });
}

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

/// Shows the selected server's saved limit in the field.
fn reset_compaction_field(s: &mut dyn SettingsHost) {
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

fn compaction_row<H: SettingsHost + 'static>(s: &H, p: &Pal) -> El {
    const TARGET: &str = "settings-compaction";
    let title = t!("rune.settings.models.compaction.title");
    let control = super::text_field_with_commit::<H>(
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

fn capitalize(s: &str) -> String {
    let mut chars = s.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
        None => String::new(),
    }
}

fn build_menu(s: &dyn SettingsHost, agent_id: &str, select_label: &str, default_label: &str) -> Menu {
    let server = &s.settings_pages().server.key;
    let current = s.settings_pages().roles.current(server, agent_id).to_owned();
    let mut menu = Menu::new(select_label.to_owned())
        .align(Align::End)
        .gap(4.0)
        .item(Item::new("", default_label.to_owned()).checked(current.is_empty()));

    // Allow picking any connected model for title generation or subagents, even ones hidden from the primary coding picker.
    let groups = group_models(s.models(), "");
    if groups.is_empty() {
        return menu;
    }

    for (provider, items) in groups {
        let group_label = items.first().map_or_else(|| provider.clone(), |m| m.group.to_string());
        let mut sub = Menu::new(group_label.clone());
        for m in items {
            let base = [m.provider(), "/", m.id()].concat();
            if m.variants.is_empty() {
                let checked = current == base;
                sub = sub.item(Item::new(base, m.name.to_string()).checked(checked));
            } else {
                let mut vsub = Menu::new(m.name.to_string())
                    .item(Item::new(base.clone(), t!("settings.models.titleModel.automatic")).checked(current == base));
                for v in &m.variants {
                    let full = format!("{base}#{v}");
                    let checked = current == full;
                    vsub = vsub.item(Item::new(full, capitalize(v)).checked(checked));
                }
                sub = sub.submenu(format!("role-model-sub-{agent_id}-{base}"), m.name.to_string(), vsub);
            }
        }
        menu = menu.submenu(format!("role-model-prov-{agent_id}-{provider}"), group_label, sub);
    }
    menu
}

struct RoleRowSpec {
    agent_id: String,
    target: String,
    title: String,
    description: String,
    clamp_description: bool,
    default_label: String,
    select_label: String,
    reset_label: String,
}

struct RoleTriggerArgs {
    anchor: String,
    agent_id: String,
    select_label: String,
    default_label: String,
}

trait RoleRowOps {
    fn menu_open(&self, anchor: &str) -> bool;
    fn switcher(&self, p: &Pal) -> Option<El>;
    fn wire_trigger(&self, trigger: El, args: RoleTriggerArgs) -> El;
    fn wire_reset(&self, reset: El, agent_id: String) -> El;
}

const _: Option<&dyn RoleRowOps> = None;

fn on_role_pick(s: &mut dyn SettingsHost, agent_id: &str, picked: Option<&str>, tx: &mut Tx) {
    if let Some(val) = picked {
        tx.instant();
        select(s, agent_id.to_owned(), val.to_owned());
    }
}

fn on_role_reset(s: &mut dyn SettingsHost, agent_id: &str, tx: &mut Tx) {
    tx.instant();
    select(s, agent_id.to_owned(), String::new());
}

impl<H: SettingsHost + PopupHost + 'static> RoleRowOps for H {
    fn menu_open(&self, anchor: &str) -> bool {
        self.popup().open_at(anchor)
    }

    fn switcher(&self, p: &Pal) -> Option<El> {
        super::servers::switcher(self, p)
    }

    fn wire_trigger(&self, trigger: El, args: RoleTriggerArgs) -> El {
        let RoleTriggerArgs { anchor, agent_id, select_label, default_label } = args;
        let anchor_open = anchor.clone();
        trigger.menu_button(anchor, move |s: &mut H, tx: &mut Tx| {
            let menu = build_menu(s, &agent_id, &select_label, &default_label);
            let agent_id = agent_id.clone();
            popup::open(s, menu, anchor_open.clone(), tx, move |s: &mut H, picked, tx| {
                on_role_pick(s, &agent_id, picked, tx);
            });
        })
    }

    fn wire_reset(&self, reset: El, agent_id: String) -> El {
        reset.on_press(move |s: &mut H, tx: &mut Tx| on_role_reset(s, &agent_id, tx))
    }
}

#[inline(never)]
fn role_model_row_inner(s: &dyn SettingsHost, ops: &dyn RoleRowOps, p: &Pal, spec: RoleRowSpec) -> El {
    let server = &s.settings_pages().server.key;
    let current = s.settings_pages().roles.current(server, &spec.agent_id).to_owned();
    let parsed = parse_agent_model_ref(&current);
    let selected = parsed.as_ref().and_then(|r| {
        s.models()
            .iter()
            .find(|m| m.provider() == r.provider_id && m.id() == r.model_id)
    });
    let label_text = if current.is_empty() {
        spec.default_label.clone()
    } else if let Some(m) = selected {
        m.name.to_string()
    } else {
        current.clone()
    };

    let anchor = spec.target.clone();
    let menu_open = ops.menu_open(&anchor);
    let mut trigger_label = row().center_y().gap(4.0).shrink().min_w(0.0);
    if let Some(m) = selected {
        trigger_label = trigger_label
            .child(text(m.group.to_string()).font(CTRL).color(p.faint).truncate())
            .child(text("/").font(CTRL).color(p.faint));
    }
    trigger_label = trigger_label.child(text(label_text.clone()).font(CTRL).color(p.text).truncate());
    if let (Some(_), Some(variant)) = (selected, parsed.as_ref().and_then(|r| r.variant.as_deref())) {
        trigger_label = trigger_label.child(text(capitalize(variant)).font(CTRL).color(p.faint).ml(4.0));
    }

    let trigger_args = RoleTriggerArgs {
        anchor: anchor.clone(),
        agent_id: spec.agent_id.clone(),
        select_label: spec.select_label.clone(),
        default_label: spec.default_label.clone(),
    };
    let trigger = ops
        .wire_trigger(
            row()
                .key(anchor)
                .role("button")
                .label(format!("{}: {label_text}", spec.select_label))
                .expanded(menu_open)
                .h(28.0)
                .px(8.0)
                .gap(6.0)
                .center_y()
                .shrink()
                .min_w(0.0)
                .radius(6.0)
                .focus_default(p)
                .fill(if menu_open { p.pressed } else { Color::TRANSPARENT })
                .hover(if menu_open { p.pressed } else { p.layer2 })
                .press(p.pressed),
            trigger_args,
        )
        .child(trigger_label)
        .child(icon(&ic::CHEVRON_DOWN, 14.0).color(p.icon_muted));

    let agent_id_reset = spec.agent_id.clone();
    let reset = (!current.is_empty()).then(|| {
        ops.wire_reset(
            with_prefixed_key(&spec.target, "-reset", |k| row().key(k))
                .role("button")
                .label(spec.reset_label)
                .h(28.0)
                .px(8.0)
                .center_y()
                .radius(6.0)
                .focus_default(p)
                .hover(p.layer2)
                .press(p.pressed),
            agent_id_reset,
        )
        .child(text(t!("common.reset")).font(CTRL).color(p.muted))
    });

    let mut control = with_prefixed_key(&spec.target, "-control", |k| row().key(k))
        .min_w(0.0)
        .shrink()
        .center_y()
        .gap(8.0)
        .children(reset)
        .child(trigger);
    if !crate::rows_wrap() {
        control = control.max_w(400.0);
    }

    let row_el = if spec.clamp_description {
        crate::setting_with(
            p,
            &spec.target,
            &spec.title,
            crate::about(p, &spec.description).wrap().max_lines(2),
            control,
            true,
        )
    } else {
        crate::setting(p, &spec.target, &spec.title, &spec.description, control)
    };
    revealable(s, p, &spec.target, 20.0, row_el)
}

#[inline(never)]
fn title_model_row(s: &dyn SettingsHost, ops: &dyn RoleRowOps, p: &Pal) -> El {
    role_model_row_inner(
        s,
        ops,
        p,
        RoleRowSpec {
            agent_id: "title".to_owned(),
            target: "settings-title-model".to_owned(),
            title: t!("settings.models.titleModel.title").to_owned(),
            description: t!("settings.models.titleModel.description").to_owned(),
            clamp_description: false,
            default_label: t!("settings.models.titleModel.automatic").to_owned(),
            select_label: t!("settings.models.titleModel.title").to_owned(),
            reset_label: t!("settings.models.titleModel.resetLabel").to_owned(),
        },
    )
}

#[inline(never)]
fn title_model_section_inner(s: &dyn SettingsHost, ops: &dyn RoleRowOps, p: &Pal, compaction: El) -> El {
    col()
        .key("settings-models-preferences")
        .w_full()
        .mb(12.0)
        .child(crate::list(p, "settings-models-title-model-list", vec![title_model_row(s, ops, p), compaction]))
}

/// Fallback title generation card on Settings > Models while the Model roles experiment is off
/// (`TitleModelPreference`, `roles.tsx`).
#[inline]
pub fn title_model_section<H: SettingsHost + PopupHost + 'static>(s: &H, p: &Pal) -> El {
    title_model_section_inner(s, s, p, compaction_row(s, p))
}

fn subagent_title(entry: &SubagentEntry) -> String {
    match entry.builtin {
        Some(b) => b.title().to_owned(),
        None => entry.id.clone(),
    }
}

fn subagent_description(entry: &SubagentEntry) -> String {
    if let Some(desc) = entry.description.as_deref().filter(|d| !d.is_empty()) {
        return desc.to_owned();
    }
    match entry.builtin {
        Some(b) => b.description().to_owned(),
        None => t!("settings.roles.subagent.custom.description").to_owned(),
    }
}

#[inline(never)]
fn view_inner(s: &dyn SettingsHost, ops: &dyn RoleRowOps, p: &Pal, compaction: El) -> El {
    let server = &s.settings_pages().server.key;
    let subagents = s.settings_pages().roles.subagents(server);
    let mut body = col().key("settings-roles").w_full().gap(32.0);
    if !subagents.is_empty() {
        let rows: Vec<El> = subagents
            .iter()
            .map(|entry| {
                let name = subagent_title(entry);
                let description = subagent_description(entry);
                let select_label = t!("settings.roles.subagent.selectLabel", agent = name);
                let reset_label = t!("settings.roles.subagent.resetLabel", agent = name);
                role_model_row_inner(
                    s,
                    ops,
                    p,
                    RoleRowSpec {
                        agent_id: entry.id.clone(),
                        target: format!("settings-subagent-model-{}", entry.id),
                        title: name,
                        description,
                        clamp_description: entry.builtin.is_none(),
                        default_label: t!("settings.roles.sameAsSession").to_owned(),
                        select_label,
                        reset_label,
                    },
                )
            })
            .collect();
        body = body.child(section(
            p,
            "settings-roles-subagents",
            Some(t!("settings.roles.section.subagents")),
            crate::list(p, "settings-roles-subagents-list", rows),
        ));
    }
    body = body.child(section(
        p,
        "settings-roles-background",
        Some(t!("settings.roles.section.background")),
        crate::list(p, "settings-roles-background-list", vec![title_model_row(s, ops, p), compaction]),
    ));
    let header = header_with(
        p,
        t!("settings.roles.title"),
        t!("settings.roles.description"),
        ops.switcher(p),
    );
    page_with(p, "settings-roles-page", header, body, true)
}

/// Settings > Roles (`SettingsRoles`, `roles.tsx`): subagents section + background tasks section.
#[inline]
pub fn view<H: SettingsHost + PopupHost + 'static>(s: &H, p: &Pal) -> El {
    view_inner(s, s, p, compaction_row(s, p))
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
