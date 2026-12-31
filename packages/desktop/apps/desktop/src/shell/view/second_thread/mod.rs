//! The main area's split: the focused card with the open session, and beside it any number of
//! docked threads with their live timelines, the drop plan and the drag ghost.
//!
//! The layout rules live in [`grid`], the state and drag wiring in [`state`].

mod grid;
mod state;

pub(crate) use grid::{Cell, Edge, Grid, Spot};
pub(crate) use state::{
    DOCK, SecondThreadFeature, ThreadRef, attach_row, docked_ids_for, dropped, focus_hovered, holds_rows, is_docked_on_active, on_row_drag,
    grid_shows, over_target, scene_drag, shown_on_server, split_content_width, split_strip, take_press,
};
use grid::GAP;
use state::{DOCK_DRAG, DOCK_LIVE, DockDrag, can_dock, cell_of, close, close_focused, current, focus, focus_later, is_active_server, note_main};

use quati_i18n::t;
use quati_kit::model::{Message, Part, Transcript};
use quati_ui::focus::FocusExt;
use quati_ui::style::PANEL_RADIUS;
use rune::{El, ScrollSpec, Spring, TextStyle, col, el, icon, row, text};
use rune_theme_opencode::icons as ic;

use crate::palette::{Elevate as _, Pal};
use crate::view::sidebar::row_motion::{GLIDE, fade};
use crate::App;

/// Height of the docked card's project/title bar (matches the prototype's split `.topbar`).
const DOCK_HEADER_H: f32 = 46.0;
const DOCK_PAD_X: f32 = 13.0;
/// Timeline padding inside the docked card, matching the prototype's split `.timeline`.
const DOCK_BODY_X: f32 = 26.0;
const DOCK_BODY_TOP: f32 = 22.0;
const DOCK_BODY_BOTTOM: f32 = 8.0;
const MESSAGE_GAP: f32 = 18.0;
/// A thread on a server that isn't the active one shows its last few messages instead of a timeline.
const PREVIEW_MESSAGES: usize = 4;
const PREVIEW_CHARS: usize = 360;
const GHOST_MAX_W: f32 = 250.0;
const GHOST_MAX_H: f32 = 56.0;
/// The ghost's distance from the pointer.
const GHOST_X: f32 = 12.0;
const GHOST_Y: f32 = 10.0;
const REPLY_H: f32 = 44.0;
const REPLY_X: f32 = 12.0;
const REPLY_TEXT: TextStyle = TextStyle::new(13.0, 440.0).lh(18.0);

const HEADER_PROJECT: TextStyle = TextStyle::new(12.5, 500.0).lh(16.0);
const HEADER_TITLE: TextStyle = TextStyle::new(12.5, 560.0).lh(16.0);
const GHOST_TEXT: TextStyle = TextStyle::new(12.5, 540.0).lh(16.0);
const DROP_LABEL: TextStyle = TextStyle::new(12.0, 500.0).lh(16.0);
const TILE_TEXT: TextStyle = TextStyle::new(13.0, 540.0).lh(18.0);
const USER_TEXT: TextStyle = TextStyle::new(13.0, 440.0).lh(20.0);
const READ_ONLY: TextStyle = TextStyle::new(11.5, 440.0).lh(15.0);

/// Builds the main area: the active page card, or the two-card split with the docked thread.
pub(super) fn main(
    s: &App,
    p: &Pal,
    sb: &super::safe_area::ShellBleed,
    area: &super::safe_area::Insets,
    page: El,
    switching: bool,
    sw: bool,
) -> El {
    let framed = area.inset_l + area.inset_r + area.inset_b > 0.0 || sb.narrow_bleed_x;
    let page = if framed {
        col()
            .key("panel-frame")
            .pl(area.inset_l)
            .pr(area.inset_r)
            .pb(sb.panel_pb)
            .child(page.grow(1.0).w_full().min_h(0.0))
    } else {
        page
    };
    let grid = current(s);
    let main_card = surface(page, p, sb, switching, sw, grid.is_some());
    let content = match &grid {
        Some(grid) => split(s, p, grid, main_card, &|card| surface(card, p, sb, switching, sw, true)),
        None => main_card,
    };
    let wrapper = col()
        .key("main-area")
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .min_h(0.0)
        .ml(sb.panel_inset_x)
        .mt(super::chrome().top())
        .mr(sb.panel_inset_x)
        .mb(sb.panel_mb)
        .on_layout_tx(|s: &mut App, rect: [f32; 4], tx: &mut rune::Tx| {
            let width_changed = note_main(s, rect);
            if !(width_changed && current(s).is_some()) {
                tx.live_only();
            }
        })
        .child(content);
    let drag = s.kernel.slots.get(&DOCK_DRAG);
    let main_rect = s.kernel.slots.untracked(&DOCK_LIVE).main.get();
    let (plan, label) = match drag {
        DockDrag::Dragging { thread, spot: Some(spot), .. } if can_dock(s) => {
            let grid = grid.unwrap_or_default();
            let dragged = cell_of(s, thread);
            (Some(drop_plan(s, p, &grid, &dragged, *spot, main_rect)), Some(drop_label(&grid, &dragged, *spot)))
        }
        _ => (None, None),
    };
    wrapper.children(plan).children(ghost(s, p, drag, label, main_rect))
}

/// Lays the cards out in the grid's equal columns and rows. `focused` is the open session's card.
fn split(s: &App, p: &Pal, grid: &Grid, focused: El, frame: &dyn Fn(El) -> El) -> El {
    let card_w = grid.card_w(s.kernel.slots.untracked(&DOCK_LIVE).main.get()[2]);
    let last = grid.columns().len() - 1;
    let ring = el()
        .key("second-thread-focus")
        .pin(Some(0.0), Some(0.0), Some(0.0), Some(0.0))
        .paint_order(1)
        .radius(PANEL_RADIUS)
        .border(1.0, p.accent)
        .inert()
        .a11y_hidden();
    let mut focused = Some(focused.child(ring));
    let columns = grid.columns().iter().enumerate().map(|(c, rows)| {
        let cards = rows.iter().enumerate().filter_map(|(r, cell)| match cell {
            Cell::Focused => focused.take(),
            // The side region's toggle floats over the main area's top end corner.
            Cell::Thread(thread) => Some(frame(dock_panel(s, p, thread, card_w, c == last && r == 0))),
        });
        cell_box(col().key(format!("second-thread-column-{c}"))).w(0.0).h_full().gap(GAP).children(cards.collect::<Vec<_>>())
    });
    cell_box(row().key("second-thread-split")).w_full().gap(GAP).children(columns.collect::<Vec<_>>())
}

fn cell_box(el: El) -> El {
    el.grow(1.0).shrink().min_w(0.0).min_h(0.0)
}

fn surface(frame: El, p: &Pal, sb: &super::safe_area::ShellBleed, switching: bool, sw: bool, equal: bool) -> El {
    let frame = if equal {
        frame.w_full().h(0.0).grow(1.0).shrink().min_w(0.0).min_h(0.0)
    } else {
        frame.grow(1.0).shrink().min_w(0.0).min_h(0.0)
    };
    let frame = frame.fill(p.bg_base).elevate(p.raised);
    let frame = if sb.narrow_bleed_x {
        frame.corners([PANEL_RADIUS, PANEL_RADIUS, 0.0, 0.0])
    } else {
        frame.radius(PANEL_RADIUS)
    };
    if sw {
        let frame = frame.motion(Spring::NONE).motion_snaps();
        if switching { frame.raise() } else { frame }
    } else if switching {
        frame.motion(super::GLIDE).raise()
    } else {
        frame.motion(crate::panels::view::SIDE_SPRING).motion_snaps()
    }
}

struct DockView {
    present: bool,
    project: Option<String>,
    title: String,
    lines: Vec<PreviewLine>,
}

fn missing_title() -> String {
    t!("rune.secondThread.missing").to_owned()
}

fn missing_view() -> DockView {
    DockView {
        present: false,
        project: None,
        title: missing_title(),
        lines: Vec::new(),
    }
}

fn dock_view(s: &App, thread: &ThreadRef) -> DockView {
    if is_active_server(s, &thread.server) {
        let info = s.session_untracked(&thread.id);
        let project = info.map(|info| super::project_or_dir(s.project_for_session(info), &info.directory));
        let title = info.map(super::title_of).unwrap_or_else(missing_title);
        let lines = preview_lines(rune::Tracked::untracked(&s.transcripts).get(&thread.id));
        return DockView { present: info.is_some(), project, title, lines };
    }
    s.checkout
        .with_parked_home_data(&thread.server, |_, sessions, transcripts, _| {
            let info = sessions.iter().find(|info| info.id == thread.id);
            let project = info.map(|info| {
                let project = s.checkout.parked_project_for_dir(
                    &thread.server,
                    Some(&info.project),
                    &info.directory,
                );
                super::project_or_dir(project.as_ref(), &info.directory)
            });
            let title = info.map(super::title_of).unwrap_or_else(missing_title);
            let lines = preview_lines(transcripts.get(&thread.id));
            DockView { present: info.is_some(), project, title, lines }
        })
        .unwrap_or_else(missing_view)
}

fn thread_title(s: &App, thread: &ThreadRef) -> String {
    if is_active_server(s, &thread.server) {
        return s
            .session_untracked(&thread.id)
            .map(super::title_of)
            .unwrap_or_else(missing_title);
    }
    s.checkout
        .with_parked_home_data(&thread.server, |_, sessions, _, _| {
            sessions
                .iter()
                .find(|info| info.id == thread.id)
                .map(super::title_of)
                .unwrap_or_else(missing_title)
        })
        .unwrap_or_else(missing_title)
}

pub(super) fn card_uid(thread: &ThreadRef) -> String {
    format!("second-thread-{}-{}", thread.server.as_str(), thread.id)
}

fn close_button(p: &Pal, key: String) -> El {
    let label = t!("rune.secondThread.close");
    row()
        .key(key)
        .role("button")
        .label_static(label)
        .help(label)
        .size(28.0, 28.0)
        .shrink()
        .center()
        .radius(6.0)
        .focus_inset(p)
        .hover(p.hover)
        .press(p.pressed)
        .child(icon(&ic::CLOSE, 16.0).color(p.icon_muted))
}

/// Whether the open session's card is the one the side region's toggle floats over.
pub(super) fn focus_under_toggle(s: &App) -> bool {
    current(s).is_none_or(|grid| grid.columns().last().and_then(|rows| rows.first()) == Some(&Cell::Focused))
}

pub(super) fn is_split(s: &App) -> bool {
    current(s).is_some()
}

const FOCUSED_UID: &str = "second-thread-focused";

/// Lets the open session's card be moved by its title while the main area is split. The rest of
/// the header still drags the window. The rename button takes the pointer for itself, so it needs
/// this too, with [`take_focused_press`] in its press.
pub(super) fn focused_handle(s: &App, title: El, id: &str) -> El {
    if !is_split(s) {
        return title;
    }
    attach_row(title.no_window_drag(), FOCUSED_UID, crate::servers::runtime::active(s), id)
}

/// Whether a press on the title only ends a drag of its card.
pub(super) fn take_focused_press(s: &mut App) -> bool {
    take_press(s, FOCUSED_UID)
}

/// The open session's own close button, for its header while the main area is split.
pub(super) fn focused_close(s: &App, p: &Pal) -> Option<El> {
    current(s)?;
    Some(close_button(p, "second-thread-close-focused".to_owned()).on_press(close_focused))
}

fn dock_panel(s: &App, p: &Pal, thread: &ThreadRef, card_w: f32, under_toggle: bool) -> El {
    let DockView { present, project, title, lines } = dock_view(s, thread);
    let has_project = project.is_some();
    let uid = card_uid(thread);
    let toggle_w = if under_toggle && !crate::panels::view::toggle_in_strip(s) { 36.0 } else { 0.0 };
    let (press_uid, press_thread, close_thread) = (uid.clone(), thread.clone(), thread.clone());
    let header = row()
        .key(format!("{uid}-header"))
        .role("button")
        .label(title.clone())
        .w_full()
        .h(DOCK_HEADER_H)
        .shrink()
        .pl(DOCK_PAD_X)
        .pr(10.0 + toggle_w)
        .gap(6.0)
        .center_y()
        .border_sides([0.0, 0.0, 1.0, 0.0], p.border)
        .focus_inset(p)
        .on_press(move |s: &mut App, tx: &mut rune::Tx| {
            if !take_press(s, &press_uid) {
                focus(s, &press_thread, tx);
            }
        })
        .children(project.map(|name| text(name).font(HEADER_PROJECT).color(p.muted).truncate().max_w(180.0)))
        .children(has_project.then(|| text("/").font(HEADER_PROJECT).color(p.faint)))
        .child(text(title).font(HEADER_TITLE).color(p.text).truncate().shrink().min_w(0.0))
        .child(el().grow(1.0))
        .child(
            close_button(p, format!("{uid}-close"))
                .on_press(move |s: &mut App, tx: &mut rune::Tx| close(s, &close_thread, tx)),
        );
    let header = attach_row(header, &uid, &thread.server, &thread.id);
    let live = is_active_server(s, &thread.server);
    let body = if live {
        live_body(s, p, &uid, &thread.id)
    } else {
        dock_body(p, present, &lines, (card_w - DOCK_BODY_X * 2.0).max(200.0))
    };
    let body_thread = thread.clone();
    cell_box(col().key(uid.clone()))
        .w_full()
        .on_background_press(move |s: &mut App| focus_later(s, &body_thread))
        .child(header)
        .child(body)
        .children(present.then(|| reply_box(s, p, &uid, thread)))
}

/// A docked thread's timeline as its own page draws it, streaming while the focus is elsewhere.
///
/// It skips `session_view::timeline_area`, whose `"timeline-area"` key other views read as the
/// open session's.
fn live_body(s: &App, p: &Pal, uid: &str, id: &str) -> El {
    let area = cell_box(col().key(format!("{uid}-timeline"))).w_full();
    // While a session loads, the focused card still draws the one it came from: one timeline can't
    // be on screen twice.
    let drawn = s.active_session_id().and_then(|active| s.displayed_session(active)) == Some(id);
    if drawn {
        return area;
    }
    let _tier = session_view::style::enter_render_tier(s.render_tier());
    let transcript = rune::Tracked::untracked(&s.transcripts).get(id);
    let lane = session_view::jump::lane(false);
    let scroll = session_view::timeline::timeline_with_top(s, p, id, transcript, lane, 0.0);
    rune_kit::ScrollBar::scroll_bar_hover(
        area.child(session_view::jump::timeline_scroll_with_top(s, p, id, scroll, 0.0)),
        &format!("scroll-{id}"),
    )
}

/// Stands where the composer will be once this card has the focus: what waits for the user, else
/// the words they left in it.
fn reply_box(s: &App, p: &Pal, uid: &str, thread: &ThreadRef) -> El {
    let live = is_active_server(s, &thread.server);
    let waiting = live && session_view::TimelineHost::session_waiting(s, &thread.id).is_some();
    let draft = crate::view::sidebar::pins::session_has_draft(s, &thread.server, &thread.id, false)
        .then(|| crate::shell::navigation::drafts::draft_text_untracked(s, &thread.id))
        .flatten()
        .and_then(|draft| draft.lines().find(|line| !line.trim().is_empty()));
    let (words, color) = match draft {
        _ if waiting => (t!("rune.secondThread.needsYou").to_owned(), p.accent),
        Some(draft) => (draft.trim().to_owned(), p.text),
        None => (t!("rune.secondThread.reply").to_owned(), p.faint),
    };
    let target = thread.clone();
    row()
        .key(format!("{uid}-reply"))
        .role("button")
        .label(words.clone())
        .h(REPLY_H)
        .shrink()
        .mx(REPLY_X)
        .mb(REPLY_X)
        .px(14.0)
        .center_y()
        .radius(12.0)
        .border(1.0, p.border)
        .fill(p.layer2)
        .hover(p.hover)
        .focus_inset(p)
        .on_press(move |s: &mut App, tx: &mut rune::Tx| focus(s, &target, tx))
        .child(text(words).font(REPLY_TEXT).color(color).truncate().shrink().min_w(0.0))
}

fn dock_body(p: &Pal, present: bool, lines: &[PreviewLine], md_w: f32) -> El {
    if !present {
        return col().key("second-thread-body").w_full().grow(1.0).shrink().min_w(0.0).min_h(0.0);
    }
    let body = col()
        .key("second-thread-body")
        .w_full()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .min_h(0.0)
        .scroll(ScrollSpec { stick_bottom: false })
        .px(DOCK_BODY_X)
        .pt(DOCK_BODY_TOP)
        .pb(DOCK_BODY_BOTTOM)
        .gap(MESSAGE_GAP);
    if lines.is_empty() {
        return body.child(text(t!("rune.secondThread.waiting")).font(READ_ONLY).color(p.faint));
    }
    body.children(lines.iter().enumerate().map(|(i, line)| match line {
        PreviewLine::User(body) => user_line(p, body, md_w),
        PreviewLine::Assistant(body) => assistant_line(p, body, md_w, i),
    }))
}

enum PreviewLine {
    User(String),
    Assistant(String),
}

fn preview_lines(transcript: Option<&Transcript>) -> Vec<PreviewLine> {
    let Some(transcript) = transcript else {
        return Vec::new();
    };
    let mut lines = Vec::new();
    for message in transcript.messages.iter().rev() {
        let line = match message {
            Message::User { text, .. } => {
                let body = text.as_cow();
                let trimmed = body.trim();
                if trimmed.is_empty() {
                    continue;
                }
                PreviewLine::User(clip_chars(trimmed, PREVIEW_CHARS))
            }
            Message::Assistant(assistant) => {
                let mut body = String::new();
                for part in assistant.parts.iter() {
                    let Part::Text { text } = part else { continue };
                    let chunk = text.as_cow();
                    let trimmed = chunk.trim();
                    if trimmed.is_empty() {
                        continue;
                    }
                    if !body.is_empty() {
                        body.push_str("\n\n");
                    }
                    body.push_str(trimmed);
                }
                if body.is_empty() {
                    continue;
                }
                PreviewLine::Assistant(clip_chars(&body, PREVIEW_CHARS))
            }
            _ => continue,
        };
        lines.push(line);
        if lines.len() >= PREVIEW_MESSAGES {
            break;
        }
    }
    lines.reverse();
    lines
}

fn clip_chars(text: &str, max: usize) -> String {
    match text.char_indices().nth(max) {
        Some((idx, _)) => format!("{}…", &text[..idx]),
        None => text.to_owned(),
    }
}

fn user_line(p: &Pal, body: &str, md_w: f32) -> El {
    row()
        .key("second-thread-user")
        .w_full()
        .justify_end()
        .child(
            col()
                .px(14.0)
                .py(10.0)
                .max_w((md_w * 0.82).max(180.0))
                .shrink()
                .min_w(0.0)
                .corners([14.0, 14.0, 5.0, 14.0])
                .fill(p.layer2)
                .border(1.0, p.border)
                .child(text(body).font(USER_TEXT).color(p.text).wrap()),
        )
}

fn assistant_line(p: &Pal, body: &str, md_w: f32, index: usize) -> El {
    let style = quati_ui::style::markdown_style(p, p.text, md_w);
    let markdown = rune_kit::Markdown::new(body)
        .key(format!("second-thread-markdown-{index}"))
        .style(style)
        .build(&quati_ui::palette::kit(p));
    col().key("second-thread-assistant").w_full().min_w(0.0).child(markdown)
}

/// What letting go here does, in words.
fn drop_label(grid: &Grid, dragged: &Cell, spot: Spot) -> &'static str {
    match spot.edge {
        Edge::Left => t!("rune.secondThread.dockLeft"),
        Edge::Right => t!("rune.secondThread.dockRight"),
        Edge::Top => t!("rune.secondThread.dockTop"),
        Edge::Bottom => t!("rune.secondThread.dockBottom"),
        Edge::Center if grid.opens_in_focus(dragged, spot) => t!("rune.secondThread.openHere"),
        Edge::Center if grid.find(dragged).is_some() => t!("rune.secondThread.swap"),
        Edge::Center => t!("rune.secondThread.replace"),
    }
}

/// The layout a drop would leave, drawn over the cards: every thread named where it ends up, the
/// dragged one lit and named by the ghost. The tiles keep their thread's key, so they glide and make
/// room as the pointer moves on. The cards underneath stay still, as wrapping their timelines again is slow.
fn drop_plan(s: &App, p: &Pal, grid: &Grid, dragged: &Cell, spot: Spot, main: [f32; 4]) -> El {
    let routed = state::routed(s);
    let tiles = grid.plan(dragged, spot, main).into_iter().map(|(cell, rect)| {
        let lit = cell == *dragged;
        let thread = match &cell {
            Cell::Focused => routed.as_ref(),
            Cell::Thread(thread) => Some(thread),
        };
        let key = thread.map_or_else(|| "second-thread-tile".to_owned(), |thread| format!("{}-tile", card_uid(thread)));
        let tile = col()
            .key(key)
            .pin(Some(rect[0] - main[0]), Some(rect[1] - main[1]), None, None)
            .w(rect[2])
            .h(rect[3])
            .px(DOCK_BODY_X)
            .center()
            .radius(PANEL_RADIUS)
            .fill(p.bg_base.alpha(0.86))
            .motion(GLIDE);
        if lit {
            let tint = el().key("tint").pin(Some(0.0), Some(0.0), Some(0.0), Some(0.0)).radius(PANEL_RADIUS).fill(p.accent.alpha(0.16));
            return tile.border(1.5, p.accent).child(tint);
        }
        let title = thread.map(|thread| thread_title(s, thread)).unwrap_or_default();
        tile.border(1.0, p.border).child(text(title).font(TILE_TEXT).color(p.text).truncate())
    });
    el()
        .key("second-thread-drop-plan")
        .pin(Some(0.0), Some(0.0), Some(0.0), Some(0.0))
        .radius(PANEL_RADIUS)
        .fill(p.bg_deep.alpha(0.6))
        .inert()
        .a11y_hidden()
        .transition(fade(*s.appearance_state.reduced_motion))
        .children(tiles.collect::<Vec<_>>())
}

/// The dragged thread at the pointer, with what letting go there does. It follows the pointer
/// exactly, and turns to its other side by the main area's far edges.
fn ghost(s: &App, p: &Pal, drag: &DockDrag, label: Option<&'static str>, main: [f32; 4]) -> Option<El> {
    let DockDrag::Dragging { thread, x, y, spot, .. } = drag else { return None };
    // A pinned row lifted to reorder follows the pointer itself until it leaves the sidebar.
    if spot.is_none() && crate::shell::navigation::pin_drag::lifted_any(s) {
        return None;
    }
    if !x.is_finite() || !y.is_finite() {
        return None;
    }
    let title = thread_title(s, thread);
    let (x, y) = (x - main[0], y - main[1]);
    let (left, right) = if x + GHOST_X + GHOST_MAX_W > main[2] { (None, Some(main[2] - x + GHOST_X)) } else { (Some(x + GHOST_X), None) };
    let (top, bottom) = if y + GHOST_Y + GHOST_MAX_H > main[3] { (None, Some(main[3] - y + GHOST_Y)) } else { (Some(y + GHOST_Y), None) };
    Some(
        col()
            .key("second-thread-ghost")
            .pin(left, top, right, bottom)
            .max_w(GHOST_MAX_W)
            .px(11.0)
            .py(8.0)
            .gap(2.0)
            .radius(10.0)
            .fill(p.bg_base)
            .border(1.0, p.border)
            .elevate(p.floating)
            .raise()
            .inert()
            .a11y_hidden()
            .child(text(title).font(GHOST_TEXT).color(p.text).truncate())
            .children(label.map(|label| text(label).font(DROP_LABEL).color(p.accent).truncate())),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clip_chars_cuts_on_char_boundary() {
        assert_eq!(clip_chars("short", 10), "short");
        assert_eq!(clip_chars("ação longa", 4), "ação…");
        assert_eq!(clip_chars("abcdef", 3), "abc…");
    }

    #[test]
    fn preview_lines_keeps_the_last_four_text_messages() {
        let mut transcript = Transcript::default();
        transcript.messages = vec![
            Message::User { id: "m1".into(), text: "one".into() },
            Message::Assistant(quati_kit::model::Assistant {
                id: "m2".into(),
                parts: vec![Part::Text { text: "two".into() }].into(),
                ..Default::default()
            }),
            Message::User { id: "m3".into(), text: "three".into() },
            Message::Assistant(quati_kit::model::Assistant {
                id: "m4".into(),
                parts: vec![Part::Text { text: "four".into() }].into(),
                ..Default::default()
            }),
            Message::User { id: "m5".into(), text: "five".into() },
        ];
        let lines = preview_lines(Some(&transcript));
        assert_eq!(lines.len(), 4);
        assert!(matches!(&lines[0], PreviewLine::Assistant(body) if body == "two"));
        assert!(matches!(&lines[1], PreviewLine::User(body) if body == "three"));
        assert!(matches!(&lines[2], PreviewLine::Assistant(body) if body == "four"));
        assert!(matches!(&lines[3], PreviewLine::User(body) if body == "five"));
        assert!(preview_lines(None).is_empty());
    }
}
