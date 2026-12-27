//! Provider connect hint at Home's foot (`providers/connect/tip.tsx`, `home/route.tsx`, #64885).
//!
//! Shown while no provider is connected and not dismissed within the last 30 days. State lives in
//! `quati_kernel::StateSlots` (never a process-wide thread-local) and writes to storage only
//! when `s.persists()` is true.

use std::cell::Cell;

use quati_kernel::Slot;

use super::*;

/// `dismissalDuration`: 30 days in ms.
const DISMISSAL_MS: i64 = 30 * 24 * 60 * 60 * 1000;
/// `Persist.global("new-session.provider-tip")`.
const GLOBAL: &str = "quati.global.dat";
const KEY: &str = "new-session.provider-tip";

pub static PROVIDER_TIP: Slot<ProviderTipState> = Slot::new();

#[derive(Default)]
pub struct ProviderTipState {
    dismissed_at: Cell<Option<i64>>,
}

impl ProviderTipState {
    fn read(&self) -> i64 {
        if let Some(at) = self.dismissed_at.get() {
            return at;
        }
        let at = crate::storage::json(GLOBAL, KEY)
            .and_then(|v| v["dismissedAt"].as_f64())
            .map_or(0, |ms| ms as i64);
        self.dismissed_at.set(Some(at));
        at
    }
}

pub fn dismiss(s: &mut App, tx: &mut Tx) {
    let now = *s.now_ms;
    s.kernel.slots.get_mut(&PROVIDER_TIP).dismissed_at.set(Some(now));
    if s.persists() {
        crate::storage::set_json(GLOBAL, KEY, &serde_json::json!({ "dismissedAt": now }));
    }
    tx.animated();
}

/// `anyConnection`: returns `None` until `dir`'s integrations (or the default location's) have
/// loaded (unless a non-keyless model already confirms a connection), preventing a premature flash
/// for Console/Go users while integrations are still loading.
fn any_connection(s: &App, dir: Option<&str>) -> Option<bool> {
    let models = &s.composer_ext.pickers.catalog.models;
    let beyond_free = models.iter().any(|m| m.provider() != "quati" || !m.free());
    if beyond_free {
        return Some(true);
    }
    let list = s.integrations(dir)?;
    Some(list.iter().any(|i| !i.connections.is_empty()))
}

fn render(s: &App, p: &Pal, from_settings: bool, dir: Option<&str>) -> Vec<El> {
    if !visible(s, dir) {
        return vec![];
    }
    let fade = el()
        .key("home-tip-fade")
        .pin(Some(0.0), None, Some(0.0), Some(0.0))
        .h(64.0)
        .a11y_hidden()
        .linear_gradient(0.0, [(0.0, p.bg_base), (0.4, p.bg_base), (1.0, p.bg_base.alpha(0.0))]);
    let open = row()
        .key("home-tip-open")
        .role("button")
        .label_static(t!("home.providerTip"))
        .h(24.0)
        .shrink()
        .min_w(0.0)
        .pl(6.0)
        .center_y()
        .radius(4.0)
        .focus_inset(p)
        .hover(p.hover)
        .hover_group()
        .on_press(move |s: &mut App, tx: &mut Tx| s.open_connect(None, from_settings, tx))
        .child(text(t!("home.providerTip")).font(UI).color(p.faint).group_color(p.muted).truncate())
        .child(
            row()
                .key("chevron")
                .size(24.0, 24.0)
                .center()
                .child(icon(&ic::CHEVRON_DOWN, 16.0).color(p.faint).group_color(p.muted).icon_rotation(-std::f32::consts::FRAC_PI_2).mirror_in_rtl()),
        );
    let close = row()
        .key("home-tip-dismiss")
        .role("button")
        .label_static(t!("common.dismiss"))
        .help(t!("common.dismiss"))
        .size(24.0, 24.0)
        .center()
        .radius(4.0)
        .focus_inset(p)
        .hover(p.hover)
        .on_press(dismiss)
        .child(icon(&ic::CLOSE, 16.0).color(p.icon_muted));
    let hint = row()
        .key("home-tip")
        .h(24.0)
        .shrink()
        .min_w(0.0)
        .center_y()
        .gap(4.0)
        .hover_group()
        .child(open)
        .child(session_view::style::hover_reveal(close));
    let place = row()
        .key("home-tip-place")
        .pin(Some(0.0), None, Some(0.0), Some(16.0))
        .px(40.0)
        .center()
        .child(hint);
    vec![fade, place]
}

/// Bottom fade and centered hint over Home's scroller when nothing is connected.
pub(super) fn tip(s: &App, p: &Pal) -> Vec<El> {
    render(s, p, true, None)
}

/// O começo de quem ainda não ligou nenhum modelo: fica embaixo da caixa de mensagem e some quando há um.
pub(crate) fn comeco(s: &App, p: &Pal) -> Option<El> {
    let dir = Some(s.draft_dir()).filter(|d| !d.is_empty());
    if any_connection(s, dir) != Some(false) {
        return None;
    }
    let conectar = t!("rune.quati.comeco.conectar");
    let nota = |chave: &'static str, dito: &'static str| {
        text(dito).key(chave).font(TextStyle::new(15.0, 400.0).lh(23.0)).color(p.muted).max_w(520.0).align(rune::Align::Center).wrap()
    };
    Some(col().key("quati-comeco").w_full().items_center().mt(40.0).gap(8.0)
        .child(text(t!("rune.quati.comeco.titulo")).key("titulo").font(TextStyle::new(24.0, 600.0).lh(30.0)).color(p.text).role("heading").level(2))
        .child(nota("texto", t!("rune.quati.comeco.texto")))
        .child(row().key("quati-conectar").role("button").label_static(conectar).h(36.0).px(14.0).my(8.0).center_y().radius(9.0).focus_default(p)
            .fill(p.q.submit).hover(p.v2.contrast_hover).press(p.v2.contrast_pressed)
            .on_press(move |s: &mut App, tx: &mut Tx| s.open_connect(None, false, tx))
            .child(text(conectar).font(TextStyle::new(14.0, 600.0).lh(20.0)).color(p.q.submit_text)))
        .child(nota("local", t!("rune.quati.comeco.local"))))
}

/// Nothing connected, and not dismissed in the last 30 days.
fn visible(s: &App, dir: Option<&str>) -> bool {
    let dismissed = s.kernel.slots.get(&PROVIDER_TIP).read();
    any_connection(s, dir) == Some(false) && s.now_minute_ms() - dismissed >= DISMISSAL_MS
}
