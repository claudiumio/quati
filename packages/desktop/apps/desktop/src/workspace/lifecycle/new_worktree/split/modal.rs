//! Visible `LazyView` placeholders and stale-build recovery cards for
//! `#[rune::split("workspace_tools")]`
//! (`all(target_arch = "wasm32", rune_wasm_split)`).

#![deny(unsafe_code)]

use quati_i18n::t;
use quati_ui::focus::FocusExt;
use quati_ui::keymap::Bind;
use quati_ui::palette::Elevate;
use quati_ui::style::UI;
use rune::lazy::{LazyError, LazyView};
use rune::split::SplitError;
use rune::{Align, Color, Cx, El, Side, Spring, Transition, Tx, col, el, icon, row, text};
use rune_kit::ButtonVariant;
use rune_theme_opencode::icons;
use session_view::palette::Pal;

use super::WORKSPACE_TOOLS_SPLIT;
use super::actions::{
    dismiss_branch_picker, is_branch_picker_pending_open, maybe_schedule_escape_sync,
    retry_branch_picker, retry_browse, toggle_branch_picker,
};
use super::lazy::{schedule_if_eligible, schedule_poll_now};
use super::pending::{BRANCH_TRIGGER, WORKTREE_PICKER_OVERLAY_ID, is_settings_open};
use super::stash::pending_draft_base;
use crate::App;
use crate::palette::kit;
use crate::surfaces::split::{LoadPhase, reload_browser_page, skeleton_bar, toast_load_failure};
use crate::view::home::browse;
use crate::widgets::{self, DialogKind, DialogSize, Fit};

pub(super) const PICKER_BUTTON_KEYS: &[&str] = &[
    "branch-picker-split-retry",
    "branch-picker-split-reload",
    "branch-picker-split-close",
];

pub(super) const BROWSE_BUTTON_KEYS: &[&str] = &[
    "browse-split-retry",
    "browse-split-reload",
    "browse-split-close",
];

struct FailedCopy {
    key: &'static str,
    noun: &'static str,
    reload_key: &'static str,
    retry_key: &'static str,
    close_key: &'static str,
    padding: f32,
    gap: f32,
}

const PICKER_FAILED: FailedCopy = FailedCopy {
    key: "branch-picker-split-failed",
    noun: "branch picker",
    reload_key: "branch-picker-split-reload",
    retry_key: "branch-picker-split-retry",
    close_key: "branch-picker-split-close",
    padding: 12.0,
    gap: 8.0,
};

const BROWSE_FAILED: FailedCopy = FailedCopy {
    key: "browse-split-failed",
    noun: "project browser",
    reload_key: "browse-split-reload",
    retry_key: "browse-split-retry",
    close_key: "browse-split-close",
    padding: 16.0,
    gap: 10.0,
};

fn failed_body(
    p: &Pal,
    copy: &'static FailedCopy,
    err: &LazyError<SplitError>,
    on_retry: fn(&mut App, &mut Tx),
    on_close: fn(&mut App, &mut Tx),
) -> El {
    let stale = matches!(err, LazyError::Load(SplitError::Stale { .. }));
    let title = if stale {
        "A new version is available".to_owned()
    } else {
        format!("Couldn't load the {}", copy.noun)
    };
    let detail = if stale {
        format!("Reload the page to open the {} with the latest build.", copy.noun)
    } else if matches!(err, LazyError::TimedOut) {
        "Loading timed out. Check your connection and try again.".to_owned()
    } else {
        "Check your connection and try again.".to_owned()
    };
    let k = &kit(p);
    let primary = if stale {
        widgets::button(t!("rune.plugins.reload"), ButtonVariant::Contrast)
            .on_press(move |s: &mut App, tx: &mut Tx| {
                tx.instant();
                if !reload_browser_page() {
                    toast_load_failure(s, copy.noun, true);
                }
            })
            .build(k)
            .key(copy.reload_key)
    } else {
        widgets::button(t!("common.retry"), ButtonVariant::Contrast)
            .on_press(move |s: &mut App, tx: &mut Tx| {
                tx.instant();
                on_retry(s, tx);
            })
            .build(k)
            .key(copy.retry_key)
    };
    let close = widgets::button(t!("common.close"), ButtonVariant::Neutral)
        .on_press(on_close)
        .build(k)
        .key(copy.close_key);
    col()
        .key(copy.key)
        .w_full()
        .padding(copy.padding)
        .gap(copy.gap)
        .child(text(title).font(widgets::BODY_MED).color(p.text).wrap().w_full())
        .child(text(detail).font(widgets::BODY).color(p.muted).wrap().w_full())
        .child(row().gap(8.0).pt(2.0).child(primary).child(close))
}

fn picker_skeleton(p: &Pal) -> El {
    col()
        .key("branch-picker-split-skeleton")
        .w_full()
        .padding(12.0)
        .gap(8.0)
        .child(skeleton_bar(p, 150.0, 12.0, 0.8))
        .child(skeleton_bar(p, 190.0, 10.0, 0.5))
        .child(skeleton_bar(p, 130.0, 10.0, 0.35))
}

fn browse_skeleton(p: &Pal) -> El {
    col()
        .key("browse-split-skeleton")
        .w_full()
        .padding(12.0)
        .gap(10.0)
        .child(skeleton_bar(p, 220.0, 12.0, 0.8))
        .child(skeleton_bar(p, 260.0, 12.0, 0.55))
        .child(skeleton_bar(p, 190.0, 12.0, 0.45))
        .child(skeleton_bar(p, 240.0, 12.0, 0.35))
}

fn close_picker_from_button(s: &mut App, tx: &mut Tx) {
    dismiss_branch_picker(s, true, tx);
}

pub(super) fn render_branch_picker(s: &App, p: &Pal) -> Option<[El; 2]> {
    let split = s.kernel.slots.get(&WORKSPACE_TOOLS_SPLIT);
    let valid = split.lazy.check_branch_picker(s, true)?;
    if !valid {
        schedule_poll_now(s);
        return None;
    }
    let blocked = is_settings_open(s, true) || s.dock_shown();
    maybe_schedule_escape_sync(s, WORKTREE_PICKER_OVERLAY_ID, blocked);
    if blocked {
        return None;
    }
    if split.phase != LoadPhase::Initialized && split.slot.value().is_some() {
        schedule_poll_now(s);
    } else if split.phase == LoadPhase::Initialized {
        schedule_if_eligible(s);
    }
    let body = if split.phase == LoadPhase::Initialized
        || (split.phase.is_requested() && split.slot.is_failed())
    {
        picker_skeleton(p)
    } else {
        LazyView::new(&split.slot)
            .region("branch-picker-split-region", t!("rune.branch.choose"))
            .region_role("group")
            .placeholder(|| picker_skeleton(p))
            .failed(|err| failed_body(p, &PICKER_FAILED, err, retry_branch_picker, close_picker_from_button))
            .ready(|_| picker_skeleton(p))
            .finish()
            .w_full()
    };
    let surface = col()
        .key("branch-picker")
        .role("dialog")
        .label_static(t!("rune.branch.choose"))
        .focus_return(BRANCH_TRIGGER)
        .w(243.0)
        .radius(8.0)
        .fill(p.layer1)
        .elevate(p.floating)
        .clip_soft(0.0)
        .transition(Transition::none())
        .motion(Spring::NONE)
        .on_escape(|s: &mut App, tx: &mut Tx| dismiss_branch_picker(s, true, tx))
        .modal_tx(true, |s: &mut App, tx: &mut Tx| dismiss_branch_picker(s, false, tx))
        .on_background_press(|_: &mut App| {})
        .child(body);
    let scrim = el()
        .key("branch-picker-scrim")
        .a11y_hidden()
        .absolute(0.0, 0.0)
        .w_full()
        .h_full()
        .transition(Transition::none())
        .on_background_press(|s: &mut App, tx: &mut Tx| dismiss_branch_picker(s, false, tx));
    Some([scrim, surface.anchored_fit(BRANCH_TRIGGER.to_owned(), Side::Bottom, Align::Start, 4.0)])
}

pub(super) fn render_browse(s: &App, p: &Pal, cx: &Cx<App>) -> Vec<El> {
    let split = s.kernel.slots.get(&WORKSPACE_TOOLS_SPLIT);
    if split.lazy.check_browse(s, true) != Some(true) {
        schedule_poll_now(s);
        return Vec::new();
    }
    let blocked = is_settings_open(s, true) || s.dock_shown();
    maybe_schedule_escape_sync(s, browse::OVERLAY_ID, blocked);
    if blocked {
        return Vec::new();
    }
    if split.phase != LoadPhase::Initialized && split.slot.value().is_some() {
        schedule_poll_now(s);
    } else if split.phase == LoadPhase::Initialized {
        schedule_if_eligible(s);
    }
    let win = widgets::dialog_window(cx, s.effective_zoom());
    let body = if split.phase == LoadPhase::Initialized
        || (split.phase.is_requested() && split.slot.is_failed())
    {
        browse_skeleton(p)
    } else {
        LazyView::new(&split.slot)
            .region("browse-split-region", t!("project.browse.title"))
            .placeholder(|| browse_skeleton(p))
            .failed(|err| failed_body(p, &BROWSE_FAILED, err, retry_browse, browse::close))
            .ready(|_| browse_skeleton(p))
            .finish()
            .w_full()
    };
    let card = widgets::dialog_card(p, DialogKind::Form)
        .key("browse-split-card")
        .label_static(t!("project.browse.title"))
        .padding(16.0)
        .gap(10.0)
        .modal_tx(true, browse::close)
        .child(text(t!("project.browse.title")).font(widgets::BODY_MED).color(p.text))
        .child(body);
    widgets::sized_modal("browse-projects", p, DialogSize::Normal, Fit::Anchored, win, card)
}
