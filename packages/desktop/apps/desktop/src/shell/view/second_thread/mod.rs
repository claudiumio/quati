//! The second-thread dock's views: the main area as one card or two, the docked thread's header
//! and read-only preview, the drop highlight and the drag ghost.
//!
//! State, geometry and drag wiring live in [`state`].

mod state;

pub(crate) use state::{
    DOCK, Dock, DropSpot, SecondThreadFeature, Side, ThreadRef, attach_row, docked_id_for,
    is_docked_on_active, scene_drag, shown_on_server, split_content_width, take_press,
};
use state::{
    DOCK_DRAG, DOCK_GAP, DOCK_LIVE, DockDrag, can_dock, close, current, drop_rect,
    is_active_server, note_main,
};

use quati_i18n::t;
use quati_kit::model::{Message, Part, Transcript};
use quati_ui::focus::FocusExt;
use quati_ui::style::PANEL_RADIUS;
use rune::{El, ScrollSpec, Spring, TextStyle, col, el, icon, row, text};
use rune_theme_opencode::icons as ic;

use crate::palette::{Elevate as _, Pal};
use crate::App;

/// Height of the docked card's project/title bar (matches the prototype's split `.topbar`).
const DOCK_HEADER_H: f32 = 46.0;
const DOCK_PAD_X: f32 = 13.0;
/// Timeline padding inside the docked card, matching the prototype's split `.timeline`.
const DOCK_BODY_X: f32 = 26.0;
const DOCK_BODY_TOP: f32 = 22.0;
const DOCK_BODY_BOTTOM: f32 = 8.0;
const MESSAGE_GAP: f32 = 18.0;
/// The preview keeps the last few user/assistant messages of the docked thread.
const PREVIEW_MESSAGES: usize = 4;
const PREVIEW_CHARS: usize = 360;
const GHOST_MAX_W: f32 = 250.0;

const HEADER_PROJECT: TextStyle = TextStyle::new(12.5, 500.0).lh(16.0);
const HEADER_TITLE: TextStyle = TextStyle::new(12.5, 560.0).lh(16.0);
const GHOST_TEXT: TextStyle = TextStyle::new(12.5, 540.0).lh(16.0);
const DROP_LABEL: TextStyle = TextStyle::new(12.5, 540.0).lh(16.0);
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
    let open = current(s);
    let equal = open.is_some();
    let main_card = surface(page, p, sb, switching, sw, equal);
    let content = match &open {
        Some(open) => {
            let live = s.kernel.slots.untracked(&DOCK_LIVE).main.get();
            let card_w = if live[2].is_finite() && live[2] > 0.0 {
                (live[2] - DOCK_GAP) * 0.5
            } else {
                0.0
            };
            let md_w = if card_w > 0.0 { (card_w - DOCK_BODY_X * 2.0).max(200.0) } else { 560.0 };
            let dock_card = surface(dock_panel(s, p, &open.thread, md_w), p, sb, switching, sw, true);
            let pair = row()
                .key("second-thread-split")
                .w_full()
                .grow(1.0)
                .shrink()
                .min_w(0.0)
                .min_h(0.0)
                .gap(DOCK_GAP);
            match open.side {
                Side::Left => pair.child(dock_card).child(main_card),
                Side::Right => pair.child(main_card).child(dock_card),
            }
        }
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
    let dock = s.kernel.slots.untracked(&DOCK).clone();
    let overlay = match drag {
        DockDrag::Dragging { spot: Some(spot), .. } if can_dock(s) => drop_overlay(p, &dock, *spot, main_rect),
        _ => None,
    };
    wrapper.children(overlay).children(ghost(s, p, drag, main_rect))
}

fn surface(frame: El, p: &Pal, sb: &super::safe_area::ShellBleed, switching: bool, sw: bool, equal: bool) -> El {
    let frame = if equal {
        frame.w(0.0).grow(1.0).shrink().min_w(0.0).min_h(0.0)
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

fn dock_panel(s: &App, p: &Pal, thread: &ThreadRef, md_w: f32) -> El {
    let DockView { present, project, title, lines } = dock_view(s, thread);
    let has_project = project.is_some();
    let close_label = t!("rune.secondThread.close");
    let header = row()
        .key("second-thread-header")
        .w_full()
        .h(DOCK_HEADER_H)
        .shrink()
        .pl(DOCK_PAD_X)
        .pr(10.0)
        .gap(6.0)
        .center_y()
        .border_sides([0.0, 0.0, 1.0, 0.0], p.border)
        .children(project.map(|name| text(name).font(HEADER_PROJECT).color(p.muted).truncate().max_w(180.0)))
        .children(has_project.then(|| text("/").font(HEADER_PROJECT).color(p.faint)))
        .child(text(title).font(HEADER_TITLE).color(p.text).truncate().shrink().min_w(0.0))
        .child(el().grow(1.0))
        .child(
            row()
                .key("second-thread-close")
                .role("button")
                .label_static(close_label)
                .help(close_label)
                .size(28.0, 28.0)
                .shrink()
                .center()
                .radius(6.0)
                .focus_inset(p)
                .hover(p.hover)
                .press(p.pressed)
                .on_press(close)
                .child(icon(&ic::CLOSE, 16.0).color(p.icon_muted)),
        );
    let note = present.then(|| {
        row()
            .key("second-thread-note")
            .w_full()
            .shrink()
            .px(DOCK_BODY_X)
            .pb(10.0)
            .child(text(t!("rune.secondThread.readOnly")).font(READ_ONLY).color(p.faint))
    });
    col()
        .key("second-thread")
        .w_full()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .min_h(0.0)
        .child(header)
        .child(dock_body(p, present, &lines, md_w))
        .children(note)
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

fn drop_overlay(p: &Pal, dock: &Dock, spot: DropSpot, main: [f32; 4]) -> Option<El> {
    let rect = drop_rect(dock, spot, main)?;
    let left = (rect[0] - main[0]).max(0.0);
    let top = (rect[1] - main[1]).max(0.0);
    Some(
        col()
            .key("second-thread-drop-zone")
            .pin(Some(left), Some(top), None, None)
            .w(rect[2])
            .h(rect[3])
            .radius(PANEL_RADIUS)
            .border(1.5, p.accent)
            .fill(p.accent.alpha(0.14))
            .center()
            .inert()
            .a11y_hidden()
            .child(
                row()
                    .key("second-thread-drop-label")
                    .px(11.0)
                    .py(7.0)
                    .radius(9.0)
                    .fill(p.layer2)
                    .border(1.0, p.border)
                    .center_y()
                    .child(text(spot.label()).font(DROP_LABEL).color(p.text)),
            ),
    )
}

fn ghost(s: &App, p: &Pal, drag: &DockDrag, main: [f32; 4]) -> Option<El> {
    let DockDrag::Dragging { thread, x, y, .. } = drag else { return None };
    if !x.is_finite() || !y.is_finite() {
        return None;
    }
    let title = thread_title(s, thread);
    Some(
        row()
            .key("second-thread-ghost")
            .pin(Some(x + 12.0 - main[0]), Some(y + 10.0 - main[1]), None, None)
            .max_w(GHOST_MAX_W)
            .px(11.0)
            .py(8.0)
            .radius(10.0)
            .fill(p.layer2)
            .border(1.0, p.border)
            .elevate(p.floating)
            .inert()
            .a11y_hidden()
            .child(text(title).font(GHOST_TEXT).color(p.text).truncate()),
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
