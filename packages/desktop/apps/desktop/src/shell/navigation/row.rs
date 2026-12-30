//! Session and draft row views, inline row actions, and session context menu for New navigation
//! (`packages/app/src/shell/navigation/{row,row-actions}.tsx`, `opencode#67793`).

use quati_feature_settings::new_navigation::RowAction;
use quati_i18n::t;
use quati_ui::focus::FocusExt;
use quati_ui::palette::Pal;
use quati_ui::virtual_key::{format_u64, with_prefixed_key, with_stack_key_parts};
use rune::{Color, El, GrowthSpec, Tx, col, el, icon, row, text};
use rune_theme_opencode::icons as ic;

use super::row_actions::{ArchiveAction, ROW_END_PAD, STATUS_OVERHANG, actions_clear, inline_actions, open_session_menu, visible_action_count};
use super::view_model::{DraftRow, NavServer, Row, Section, SectionHeading, SessionRow, Status, SubagentAction, SubagentMore, SubagentView};
use crate::App;
use crate::session_menu::{Spot, Target};
use crate::view::sidebar::row_motion::{self, GLIDE};
use crate::view::sidebar::section_head::{self, FADE, fade};
use crate::view::UI_MED;

pub(crate) mod design;
mod items;
mod nesting;
mod pinned;

pub(crate) use design::{Design, LINE_GAP, Shown, TWO_LINE_H, slot_age_el, slot_age_width};
use self::design::{ThreadRow, ThreadSource, session_row_height, thread_lines};
pub(crate) use pinned::{PinActions, PinDetails, PinTitle};
use items::{SUB_META, session_project, status_mark};
use nesting::{Nesting, guides, nesting_of, row_start, stem};

/// Side tabs' rows sit 3 pt apart (`SLOT_H`, `sections/model.rs`); Recent's match.
pub(super) const ROW_GAP: f32 = 3.0;

#[allow(clippy::too_many_arguments)]
pub(super) fn render_row(
    s: &App,
    p: &Pal,
    r: &Row,
    selected: bool,
    next_depth: Option<usize>,
    pos: usize,
    size: usize,
    shown: Shown,
    servers: &[NavServer],
    under_project: bool,
    under_server: bool,
    actions: &[RowAction],
    virtual_band: bool,
) -> El {
    let el = match r {
        Row::Draft(d) => render_draft_row(s, p, d, selected, pos, size),
        Row::Session(sr) => {
            let row_el = render_session_row(s, p, sr, selected, next_depth, pos, size, shown, servers, under_project, under_server, actions);
            if sr.more.is_empty() {
                row_el
            } else {
                let nesting = nesting_of(Design::of(shown, under_project, under_server), under_project);
                let mut stack = col().w_full().gap(ROW_GAP).child(row_el);
                // push_node appends these as it returns from each subtree, deepest first.
                for (i, more) in sr.more.iter().enumerate() {
                    let next = sr.more.get(i + 1).map(|m| m.depth).or(next_depth).unwrap_or(0);
                    stack = stack.child(render_subagent_more(p, nesting, more, next));
                }
                stack
            }
        }
    };
    // Every move, between sections, to or from the pins, or a jump within a section, mounts the
    // row under a new key: it fades out where it was and in where it lands, as Manual's rows do
    // (`row_motion`), while its slots fold.
    el.transition(if virtual_band { rune::Transition::none() } else { row_motion::fade(*s.appearance_state.reduced_motion) })
}

#[allow(clippy::too_many_arguments)]
pub(super) fn render_section_rows(
    s: &App,
    p: &Pal,
    sec: &Section,
    selected: Option<&str>,
    shown: Shown,
    servers: &[NavServer],
    actions: &[RowAction],
) -> El {
    let under_project = matches!(sec.heading, Some(SectionHeading::Project { .. }));
    let under_server = matches!(sec.heading, Some(SectionHeading::Server { .. }));
    let size = sec.rows.len();
    let mut list = col().w_full().gap(ROW_GAP).growth(GrowthSpec { spring: GLIDE, ..GrowthSpec::default() });
    for (idx, r) in sec.rows.iter().enumerate() {
        let next_depth = sec.rows.get(idx + 1).and_then(|n| match n {
            Row::Session(sr) => Some(sr.depth),
            Row::Draft(_) => None,
        });
        let row_el = render_row(s, p, r, selected == Some(r.selection_key()), next_depth, idx + 1, size, shown, servers, under_project, under_server, actions, false);
        list = list.child(slot(s, el().key(r.vkey(&sec.id)).w_full().child(row_el)));
    }
    list
}

/// A row's place in a growth stack (the list's virtual rows, the Running shelf). The row inside
/// keeps its full height, so a row fading in arrives whole rather than cropped to a place that is
/// still opening. The place folds open and shut on `GLIDE` with no hold, so the place a row
/// leaves closes as the one it lands in opens, and the rows between glide. A folding section's
/// rows wipe shut or open as Manual's do (`row_motion::fold`).
pub(super) fn slot(s: &App, wrap: El) -> El {
    wrap.fold_glide(GLIDE).transition(row_motion::fold(*s.appearance_state.reduced_motion))
}

fn render_draft_row(s: &App, p: &Pal, d: &DraftRow, selected: bool, pos: usize, size: usize) -> El {
    // Keep the fixed-height wrapper on both selected and inactive rows so `nav-draft-{id}` keeps one path.
    let wrap = col().key(format!("nav-draft-wrap-{}", d.draft.id)).w_full().h(28.0);
    if selected
        && !s.settings_open()
        && let Some(slot) = s.kernel.slots.try_untracked(&crate::view::COMPOSER_EDITOR_REGION)
    {
        let uid = d.uid.as_str().to_owned();
        let id = d.draft.id.as_ref().to_owned();
        return wrap.retained(&slot.sidebar_draft_region, move |s: &App, cx: &mut rune::Cx<App>| {
            let p = &crate::view::WindowPalette::sync_retained(s, cx);
            let title = crate::tabs::draft_title(super::drafts::draft_text_untracked(s, &id));
            crate::view::note_draft_title_rendered(s, &id);
            render_draft_row_inner(p, &uid, &id, title, true, pos, size)
        });
    }
    let title = crate::tabs::draft_title(Some(&d.draft.preview));
    wrap.child(render_draft_row_inner(p, d.uid.as_str(), d.draft.id.as_ref(), title, selected, pos, size))
}

fn render_draft_row_inner(p: &Pal, uid: &str, id: &str, title: String, selected: bool, pos: usize, size: usize) -> El {
    let ver = {
        use std::hash::{Hash, Hasher};
        let mut h = std::hash::DefaultHasher::new();
        (
            (p.theme, p.generation, p.dark, p.forced, p.readable, quati_ui::readability::stamp()),
            quati_i18n::locale().id(),
            session_view::scroller::device_scale().to_bits(),
            (uid, id, title.as_str(), selected, pos, size),
        )
            .hash(&mut h);
        h.finish()
    };
    with_prefixed_key("nav-draft-", id, |draft_key| {
        rune::memo(draft_key, ver, || {
            let uid = uid.to_owned();
            row()
                .key(draft_key)
                .role("button")
                .label(title.clone())
                .focus_selected(selected)
                .position_in_set(pos, size)
                .w_full()
                .h(28.0)
                .px(8.0)
                .gap(8.0)
                .center_y()
                .radius(6.0)
                .clip_x()
                .fill(if selected { p.pressed } else { Color::TRANSPARENT })
                .hover(if selected { p.pressed } else { p.hover })
                .focus_inset(p)
                .on_press(move |s: &mut App, tx: &mut Tx| s.select_tab(&uid, tx))
                .child(icon(&ic::EDIT, 14.0).color(p.icon_muted))
                .child(
                    // Draft rows match session rows: muted idle and text selected.
                    { let font = section_head::row_font(p, selected); let t = text(title).font(font).color(section_head::row_ink(p, selected)); let t = if !selected { t.group_color(p.text) } else { t }; fade(t.grow(1.0).shrink().min_w(0.0), font) }
                        .dir(rune::Direction::Auto),
                )
        })
    })
}

const TOGGLE_SIZE: f32 = 20.0;

fn subagent_toggle(p: &Pal, sr: &SessionRow, view: SubagentView) -> El {
    let key = sr.session.key.clone();
    let name = t!("navigation.setting.subagents.title");
    let label = if view.folded() { t!("navigation.section.expand", name = name) } else { t!("navigation.section.collapse", name = name) };
    el().key(format!("nav-sub-toggle-{}", sr.uid()))
        .role("button")
        .label(label.clone())
        .help(label)
        .expanded(!view.folded())
        .focusable(true)
        .focus_inset(p)
        .pin(None, None, Some(ROW_END_PAD), None)
        .size(TOGGLE_SIZE, TOGGLE_SIZE)
        .radius(4.0)
        .center()
        .hover(p.layer2)
        .on_press(move |s: &mut App, tx: &mut Tx| {
            tx.instant();
            super::subagents::set(s, &key, view.step(SubagentAction::ToggleBranch));
        })
        .child(icon(&ic::CHEVRON_DOWN, 14.0).color(p.icon_muted)
            .icon_rotation(if view.folded() { -std::f32::consts::FRAC_PI_2 } else { 0.0 })
            .mirror_in_rtl())
}

const PR_BADGE: rune::TextStyle = rune::TextStyle::new(11.0, 560.0).lh(14.0).features("'tnum' 1");

fn pull_request_label(number: u32) -> String {
    format!("#{number}")
}

/// The width the pull request badge pill takes on a row, for hover-action clearance.
pub(crate) fn pull_request_badge_width(number: u32) -> f32 {
    let label = pull_request_label(number);
    rune::text::measure(&label, &[], PR_BADGE, None).0.ceil() + 10.0
}

/// The pull request a thread follows, when List options › Show › Pull Request is on.
pub(crate) fn shown_pull_request(s: &App, id: &str) -> Option<u32> {
    s.settings.new_navigation.show_pull_request
        .then(|| crate::plugin_host::services::session::owners::pull_request(s, id))
        .flatten()
}

/// The pull request a thread follows, clickable at the end of its branch line or pinned row:
/// opens the session and then the pull request in its own Pull requests tab.
pub(crate) fn pull_request_badge(p: &Pal, number: u32, server: quati_kit::servers::ServerKey, id: &str) -> El {
    let label = pull_request_label(number);
    let id = id.to_owned();
    row()
        .key("pr-badge")
        .role("button")
        .label(label.clone())
        .h(16.0)
        .px(5.0)
        .gap(3.0)
        .radius(5.0)
        .center()
        .fill(p.layer2)
        .hover(p.layer3)
        .press(p.pressed)
        .focusable(true)
        .focus_inset(p)
        .on_press(move |s: &mut App, tx: &mut Tx| {
            tx.instant();
            if s.active_session_id() != Some(id.as_str()) || *crate::servers::runtime::active(s) != server {
                use crate::session_menu::SessionMenuHost as _;
                s.open_session(&server, &id, tx);
            }
            crate::plugin_host::open_link(s, &format!("quati-pr:{number}"), tx);
        })
        .child(text(label).font(PR_BADGE).color(p.accent))
}

fn render_subagent_more(p: &Pal, nesting: Nesting, more: &SubagentMore, next_depth: usize) -> El {
    let mut depth_buf = [0u8; 20];
    let depth = format_u64(more.depth as u64, &mut depth_buf);
    let ver = {
        use std::hash::{DefaultHasher, Hash, Hasher};
        let mut h = DefaultHasher::new();
        (
            (p.theme, p.generation, p.dark, p.forced, p.readable, quati_ui::readability::stamp()),
            quati_i18n::locale().id(),
            session_view::scroller::device_scale().to_bits(),
            (nesting as u8, more.parent_key.as_str(), more.parent_uid.as_str(), more.count, more.depth, more.expanded, next_depth),
        )
            .hash(&mut h);
        h.finish()
    };
    with_stack_key_parts(&["nav-sub-more-wrap-", more.parent_uid.as_str(), "-", depth], |wrap_key| {
        rune::memo(wrap_key, ver, || {
            let start = row_start(nesting, more.depth);
            let label = if more.expanded { t!("ui.common.showLess").to_owned() } else { t!("navigation.subagents.viewAll", count = more.count) };
            let btn_key = more.element_key();
            let parent_key = more.parent_key.clone();
            let view = if more.expanded { SubagentView::All } else { SubagentView::Preview };
            el().key(wrap_key).w_full()
                .child(
                    row().key(btn_key).role("button").label(label.clone()).expanded(more.expanded)
                        .w_full().h(28.0).pl(start).pr(8.0).center_y().radius(6.0).hover(p.hover).focus_inset(p)
                        .on_press(move |s: &mut App, tx: &mut Tx| {
                            tx.instant();
                            super::subagents::set(s, &parent_key, view.step(SubagentAction::ToggleLimit));
                        })
                        .child(fade(text(label).font(UI_MED).color(p.faint), UI_MED)),
                )
                .children(guides(p, nesting, more.depth, next_depth, 6.0))
        })
    })
}

/// Width available to a title-leads row's title at the sidebar's current width. `indent` is the
/// group container's leading inset when the row sits under a project or server rail.
pub(crate) fn leads_title_width(s: &App, start: f32, end_pad: f32, trailing: f32, indent: f32) -> f32 {
    (crate::view::sidebar::effective_w(s)
        - crate::view::sidebar::INSET_START
        - crate::view::sidebar::INSET_END
        - indent
        - start
        - end_pad
        - trailing)
        .max(24.0)
}

/// The leading inset a section's rows column adds under a project or server rail.
fn group_indent(under_project: bool, under_server: bool) -> f32 {
    if under_project || under_server { section_head::GROUP_INDENT } else { 0.0 }
}

/// Height of a thread row that leads with its title, matching [`render_session_row`]; used by
/// the list's virtual band to place rows it hasn't built.
pub(crate) fn leads_thread_height(s: &App, sr: &SessionRow, design: Design, under_project: bool, under_server: bool) -> f32 {
    let nesting = nesting_of(design, under_project);
    let end_pad = ROW_END_PAD + if sr.subagents.is_some() { TOGGLE_SIZE + 4.0 } else { 0.0 };
    let trailing = if sr.subagents.is_some() { TOGGLE_SIZE + 8.0 } else { 0.0 };
    let width = leads_title_width(s, row_start(nesting, sr.depth), end_pad, trailing, group_indent(under_project, under_server));
    design::leads_height(design::title_lines(&crate::tabs::tab_title(&sr.session.title), width), sr.hidden_until_reply)
}

#[allow(clippy::too_many_arguments)]
fn render_session_row(
    s: &App,
    p: &Pal,
    sr: &SessionRow,
    selected: bool,
    next_depth: Option<usize>,
    pos: usize,
    size: usize,
    shown: Shown,
    servers: &[NavServer],
    under_project: bool,
    under_server: bool,
    actions: &[RowAction],
) -> El {
    let info = &sr.session;
    let design = Design::of(shown, under_project, under_server);
    let nesting = nesting_of(design, under_project);
    let thread_row = sr.depth == 0;
    // Subagents nest under their parent's tile instead of repeating it.
    let tile = thread_row && design.tile() && !under_project;
    let pull = thread_row.then(|| shown_pull_request(s, &info.id)).flatten();
    let (has_top, has_bottom) = thread_lines(info, design, under_project, under_server, thread_row, pull.is_some());
    let stacked = has_top || has_bottom || sr.hidden_until_reply;
    let h = session_row_height(has_top, has_bottom, sr.hidden_until_reply);
    // Reserve the trailing slot beside the status column; the title stays at its
    // usual depth when the last running subagent disappears.
    let end_pad = ROW_END_PAD + if sr.subagents.is_some() { TOGGLE_SIZE + 4.0 } else { 0.0 };
    // Thread titles wrap to two lines under the sidebar's current width, so the measured width
    // joins the row's version: a sidebar resize re-measures every visible row.
    let title_w = leads_title_width(
        s,
        row_start(nesting, sr.depth),
        end_pad,
        if sr.subagents.is_some() { TOGGLE_SIZE + 8.0 } else { 0.0 },
        group_indent(under_project, under_server),
    );
    let target_mark = Target::on(&info.server, &info.id, Spot::Row);
    let marked = s.kernel.slots.get(&crate::session_menu::MENUS).on.as_ref() == Some(&target_mark);
    let muted = crate::session_menu::preferences::muted(&info.server, &info.id);
    let has_draft = crate::view::sidebar::pins::session_has_draft(s, &info.server, &info.id, selected);
    let multi_selected = with_prefixed_key("nav:", &sr.session.key, |sel_key| {
        crate::view::sidebar::selection::is_selected(s, sel_key)
    });
    let hover_none = session_view::style::hover_none();
    let age = design.shows_time().then(|| AgeBucket::of(s.now_minute_ms(), info.activity));
    let project_ref = tile.then(|| session_project(s, sr)).flatten();
    let project_key = project_ref
        .as_deref()
        .map(|pr| (pr.id.as_str(), pr.name.as_str(), pr.directory.as_str(), pr.icon.source(&pr.id), pr.icon.color.as_str()));
    let server_label = design.shows_server().then(|| items::server_name(s, servers, &info.server));
    // Read `PIN_DRAG` outside the row's `rune::memo` so the sidebar region subscribes to it; the
    // row's drag offset and lifted flag join `row_ver` so only rows whose place changes rebuild.
    let draggable = sr.pinned && thread_row && !sr.archived;
    let dock_draggable = thread_row && !sr.pinned && !sr.archived && !selected;
    let (drag_offset, drag_lifted) = if draggable {
        let drag = s.kernel.slots.get(&super::pin_drag::PIN_DRAG);
        (drag.offset(sr.uid()), drag.lifted(sr.uid()))
    } else {
        (0.0, false)
    };
    let heard = s.session_browser_heard(&info.server, &info.id);
    let row_ver = {
        use std::hash::{Hash, Hasher};
        let mut h = std::hash::DefaultHasher::new();
        (
            (p.theme, p.generation, p.dark, p.forced, p.readable, quati_ui::readability::stamp()),
            quati_i18n::locale().id(),
            session_view::scroller::device_scale().to_bits(),
            hover_none,
            (rune::Tracked::id(&s.appearance_state.icons), rune::Tracked::version(&s.appearance_state.icons)),
            (&*info.key, &*info.uid, info.server.as_str(), info.id.as_str(), info.parent_id.as_deref(), &*info.title),
            (&*info.directory, info.project_id.as_deref(), &*info.project_name, project_key),
            (info.running_children, info.status, info.activity, info.archived, info.hidden),
            (sr.status, sr.depth, sr.subagents, sr.pinned, selected, sr.archived, sr.hidden_until_reply, ArchiveAction::for_row(sr)),
            (drag_offset.to_bits(), drag_lifted),
            (pos, size, under_project, under_server, marked, muted, has_draft, multi_selected, heard, title_w.to_bits()),
            ((design, actions, server_label.as_deref(), age), (info.branch.as_deref(), info.worktree.as_deref(), pull)),
        )
            .hash(&mut h);
        h.finish()
    };

    let row_el = with_prefixed_key("nav-row-", sr.uid(), |row_key| {
        rune::memo(row_key, row_ver, || {
            let title = crate::tabs::tab_title(&info.title);
            // A thread row leads with its title, wrapped to two lines, over one metadata line.
            let leads = thread_row;
            let title_rows = if leads { design::title_lines(&title, title_w) } else { 1 };
            let row_h = if leads { design::leads_height(title_rows, sr.hidden_until_reply) } else { h };
            let (srv_open, id_open) = (info.server.clone(), info.id.clone());
            let (srv_hover, id_hover) = (info.server.clone(), info.id.clone());
            let (srv_menu, id_menu, archived, pinned, archive_action) = (
                info.server.clone(),
                info.id.clone(),
                sr.archived,
                sr.pinned,
                ArchiveAction::for_row(sr),
            );
            let uid_menu = sr.uid().to_owned();
            let act_menu = info.activity;
            let act_count = visible_action_count(&super::row_actions::ActionRow::of(sr), actions);
            // The actions take the status column's place, ending on it, and cover the slot beside
            // it; the title only gives way to whatever reaches past those.
            let mark = match sr.status {
                Status::Idle if muted => Some(crate::view::sidebar::pins::muted_mark(p)),
                st => status_mark(p, st),
            };
            // A draft takes the status column when there's no mark, as side tabs' rows do.
            let draft_beside = has_draft && mark.is_some();
            let age_label = age.map(AgeBucket::format);
            let trail_w = if draft_beside { 22.0 } else { 0.0 } + 16.0;
            let always_show_actions = act_count > 0 && (marked || hover_none);
            let hover_actions = act_count > 0 && !always_show_actions;
            // On touch (`hover_none`), inline actions stay visible; keep the status mark beside them
            // instead of hiding it, since inactive titles share `p.muted`.
            let keep_status = hover_none && act_count > 0 && (mark.is_some() || has_draft);
            let actions_span = if keep_status { actions_clear(act_count) - STATUS_OVERHANG } else { 0.0 };
            let end_clear = if keep_status {
                0.0
            } else {
                (actions_clear(act_count) - STATUS_OVERHANG - trail_w - 6.0).max(0.0)
            };
            let inline = inline_actions(p, sr, actions, always_show_actions, design::META_H);
            let highlighted = selected || multi_selected;
            // Active rows use text ink; inactive rows stay calm muted ink.
            let title_color = if sr.archived { p.faint } else { section_head::row_ink(p, highlighted) };
            let meta = if highlighted { p.muted } else { p.faint };
            let title_font = section_head::row_font(p, highlighted);
            let title_label = || {
                let label = text(title.clone()).font(title_font).color(title_color);
                let label = if !highlighted && !sr.archived { label.group_color(p.text) } else { label };
                label.grow(1.0).shrink().min_w(0.0).dir(rune::Direction::Auto)
            };
            // Status sits in one column at the row's end: the activity ring while working, a dot
            // when unread (blue), waiting on you (yellow) or failed (red), or the muted bell.
            // Every row reserves it; on hover the actions replace it.
            let stack = if leads {
                // Title leads: the title up to two lines, then one metadata line with the branch,
                // the pull request and the age, matching the approved v5 direction.
                let label = text(title.clone()).font(title_font).color(title_color);
                let label = if !highlighted && !sr.archived { label.group_color(p.text) } else { label };
                let label = label.w_full().shrink().min_w(0.0).max_lines(2).dir(rune::Direction::Auto);
                let left = row()
                    .key("where")
                    .grow(1.0)
                    .shrink()
                    .min_w(0.0)
                    .gap(6.0)
                    .center_y()
                    .children(
                        (design.shows_server() && !under_server)
                            .then_some(server_label.as_deref())
                            .flatten()
                            .map(|name| design::meta_text(name, meta)),
                    )
                    .children(
                        (!under_project && !info.project_name.is_empty())
                            .then(|| design::project_text(&info.project_name, meta)),
                    )
                    .children(
                        info.worktree
                            .as_deref()
                            .filter(|s| !s.is_empty())
                            .map(|name| design::context_item("worktree", p, &ic::OUTLINE_WORKTREE, name, meta)),
                    )
                    .children(
                        info.branch
                            .as_deref()
                            .filter(|s| !s.is_empty())
                            .map(|name| design::context_item("branch", p, &ic::BRANCH, name, meta)),
                    );
                let pull_badge = pull.map(|number| pull_request_badge(p, number, info.server.clone(), info.id.as_str()));
                let trail = row()
                    .key("trail")
                    .gap(6.0)
                    .center_y()
                    .children(age_label.as_deref().map(|a| text(a.to_owned()).key("time").font(design::TIME).color(meta)))
                    .children((draft_beside && !keep_status).then(|| el().key("nav-row-draft").size(16.0, 16.0).center().child(crate::view::sidebar::pins::draft_mark(p))))
                    .child(el().key("nav-row-status").size(16.0, 16.0).center().children(match mark {
                        Some(mark) => Some(mark),
                        None if has_draft => Some(crate::view::sidebar::pins::draft_mark(p)),
                        None => None,
                    }));
                let trail = match () {
                    _ if keep_status => trail.mr(actions_span),
                    _ if always_show_actions => trail.opacity(0.0),
                    _ if hover_actions => trail.group_opacity(1.0, 0.0),
                    _ => trail,
                };
                let hidden = sr.hidden_until_reply.then(|| fade(text(t!("navigation.archived.hidden")).font(SUB_META).color(p.faint), SUB_META));
                col()
                    .grow(1.0)
                    .shrink()
                    .min_w(0.0)
                    .gap(LINE_GAP)
                    .child(el().key("title").w_full().shrink().min_w(0.0).child(label))
                    .child(
                        row().key("meta").w_full().h(design::META_H).gap(6.0).center_y()
                            .child(left)
                            .children(pull_badge)
                            .child(trail)
                            .children(inline),
                    )
                    .children(hidden)
            } else {
                let trail_row = {
                    let trail = row()
                        .key("trail")
                        .gap(6.0)
                        .center_y()
                        .children((draft_beside && !keep_status).then(|| el().key("nav-row-draft").size(16.0, 16.0).center().child(crate::view::sidebar::pins::draft_mark(p))))
                        .child(el().key("nav-row-status").size(16.0, 16.0).center().children(match mark {
                            Some(mark) => Some(mark),
                            None if has_draft => Some(crate::view::sidebar::pins::draft_mark(p)),
                            None => None,
                        }));
                    match () {
                        _ if keep_status => trail.mr(actions_span),
                        _ if always_show_actions => trail.opacity(0.0),
                        _ if hover_actions => trail.group_opacity(1.0, 0.0),
                        _ => trail,
                    }
                };
                let leading = tile.then(|| {
                    el().key("avatar").size(16.0, 16.0).center().child(crate::icons::badge(s, p, project_ref.as_deref(), &info.project_name))
                });
                let facts = ThreadRow::of(
                    ThreadSource {
                        project: &info.project_name,
                        worktree: info.worktree.as_deref(),
                        branch: info.branch.as_deref(),
                    },
                    design,
                    under_project,
                    under_server,
                    thread_row,
                    server_label.as_deref(),
                    age_label.as_deref(),
                    pull.is_some(),
                );
                let (head, title_line) = if let Some(top) = facts.top {
                    // The hover actions overlay the line's end; fade the checkout facts out before
                    // them like the title-only path does.
                    let lane = |key: &'static str, clear: f32| {
                        let place = design.context_top(p, top, meta);
                        let lane = row().key(key).h(16.0).center_y();
                        if clear > 0.0 {
                            lane.pin(Some(0.0), Some(0.0), Some(clear), Some(0.0)).clip_fade_x_linear(0.0, FADE).child(place.mr(-clear))
                        } else {
                            lane.w_full().child(place)
                        }
                    };
                    let space = el().key("space").grow(1.0).shrink().min_w(0.0).h(16.0);
                    let space = if hover_actions && end_clear > 0.0 {
                        space
                            .child(lane("where-rest", 0.0).w_full().group_opacity(1.0, 0.0))
                            .child(lane("where-hovered", end_clear).a11y_hidden().group_opacity(0.0, 1.0))
                    } else if always_show_actions && end_clear > 0.0 {
                        space.child(lane("where-hovered", end_clear))
                    } else {
                        space.child(lane("where", 0.0))
                    };
                    let title_line = row().key("title").w_full().h(16.0).center_y().child(fade(title_label(), title_font));
                    let head = row()
                        .key("line1")
                        .w_full()
                        .h(16.0)
                        .gap(8.0)
                        .center_y()
                        .children(leading)
                        .child(space)
                        .child(trail_row)
                        .children(inline);
                    (head, Some(title_line))
                } else {
                    // A row with no context above its title (root of a project group): the title shares
                    // the head line with the status slot, fading out under the hover actions.
                    let lane = |hovered: bool| {
                        let label = title_label();
                        let title_el = if hovered {
                            row().key("title").grow(1.0).shrink().min_w(0.0).h_full().center_y()
                                .clip_fade_x_linear(0.0, FADE).child(label.truncate_fade_width(0.0).mr(-end_clear))
                        } else {
                            fade(label, title_font)
                        };
                        row().h(16.0).center_y().child(title_el)
                    };
                    let space = el().key("space").grow(1.0).shrink().min_w(0.0).h(16.0);
                    let space = if hover_actions && end_clear > 0.0 {
                        space
                            .child(lane(false).key("rest").w_full().group_opacity(1.0, 0.0))
                            // Not `w_full`: a full width would override the pin's end inset.
                            .child(lane(true).key("hovered").pin(Some(0.0), Some(0.0), Some(end_clear), Some(0.0)).a11y_hidden().group_opacity(0.0, 1.0))
                    } else if always_show_actions && end_clear > 0.0 {
                        space.child(lane(true).w_full().pr(end_clear))
                    } else {
                        space.child(lane(false).w_full())
                    };
                    let head = row()
                        .key("line1")
                        .w_full()
                        .h(16.0)
                        .gap(6.0)
                        .center_y()
                        .child(space)
                        .child(trail_row)
                        .children(inline);
                    (head, None)
                };
                let pull_badge = pull.map(|number| pull_request_badge(p, number, info.server.clone(), info.id.as_str()));
                let bottom_line = facts.bottom.map(|bottom| design.context_bottom(p, bottom, meta, pull_badge));
                let hidden = sr.hidden_until_reply.then(|| fade(text(t!("navigation.archived.hidden")).font(SUB_META).color(p.faint), SUB_META));
                col()
                    .grow(1.0)
                    .shrink()
                    .min_w(0.0)
                    .gap(design.line_gap())
                    .child(head)
                    .children(title_line)
                    .children(bottom_line)
                    .children(hidden)
            };

            let sel_press = format!("nav:{}", sr.session.key);
            let sel_ctx = sel_press.clone();
            let uid_press = sr.uid().to_owned();
            let row_el = row()
                .key(row_key.to_owned())
                .role("button")
                .label(title)
                .focus_selected(selected)
                .position_in_set(pos, size)
                .w_full()
                .min_h(row_h)
                .pl(row_start(nesting, sr.depth))
                .pr(end_pad)
                .pt(6.0)
                .pb(6.0)
                .gap(design.gap());
            let row_el = if stacked || leads { row_el.items_start() } else { row_el.center_y() };
            let row_el = row_el
                .radius(6.0)
                .focus_inset(p)
                .hover_group_focus()
                .fill(if highlighted || marked { p.pressed } else { Color::TRANSPARENT })
                .hover(if highlighted { p.pressed } else { p.hover })
                .press(p.pressed)
                .on_press(move |s: &mut App, tx: &mut Tx| {
                    if draggable && super::pin_drag::take_press(s, &uid_press) {
                        return;
                    }
                    if dock_draggable && crate::view::second_thread::take_press(s, &uid_press) {
                        return;
                    }
                    if crate::view::sidebar::selection::handle_press(s, &sel_press, tx) {
                        return;
                    }
                    // Opening a hidden session shows it again, as opening it from search does.
                    if archive_action == ArchiveAction::ShowAgain {
                        super::hide::unhide(s, &srv_open, &id_open);
                    }
                    use crate::session_menu::SessionMenuHost as _;
                    s.open_session(&srv_open, &id_open, tx);
                })
                .on_hover_change(move |s: &mut App, inside, tx: &mut Tx| {
                    tx.live_only();
                    if srv_hover == *crate::servers::runtime::active(s) {
                        s.hover_prefetch(&id_hover, inside, tx);
                    }
                })
                .on_secondary_press(move |s: &mut App, press, tx| {
                    if crate::view::sidebar::selection::handle_context_menu(s, &sel_ctx, press, tx) {
                        return;
                    }
                    open_session_menu(s, &srv_menu, &id_menu, &uid_menu, act_menu, pinned, archived, archive_action, press, tx);
                })
                .child(stack)
                .children(heard.map(|tab| crate::view::sidebar::pins::speaker_mark(p, tab)))
                .children(sr.subagents.map(|view| subagent_toggle(p, sr, view)));
            let row_el = if draggable {
                pinned_drag(row_el, sr.uid(), drag_offset, drag_lifted)
            } else if dock_draggable {
                crate::view::second_thread::attach_row(row_el, sr.uid(), &info.server, &info.id)
            } else {
                row_el
            };
            if muted || has_draft {
                let tab_status = match sr.status {
                    Status::Working => Some(rune_kit::shell::TabItemStatus::Busy),
                    Status::Approval | Status::Question => Some(rune_kit::shell::TabItemStatus::Attention),
                    Status::Failed => Some(rune_kit::shell::TabItemStatus::Failed),
                    Status::Unread => Some(rune_kit::shell::TabItemStatus::Unread),
                    Status::Idle => None,
                };
                row_el.description(crate::view::sidebar::pins::row_description(tab_status, muted, has_draft))
            } else {
                row_el
            }
        })
    });

    let has_child_next = next_depth.is_some_and(|d| d > sr.depth);
    // Start the parent stem 2 pt below the project tile the children nest under and pin it to the
    // row's bottom edge so it connects down to the first child without crossing text. Rows without
    // a tile draw no stem; the guide starts cleanly at the first child row.
    let stem_top = match nesting {
        _ if !has_child_next => None,
        // The 16 pt tile, centred on a single-line row or at the top of a stacked row's first line.
        Nesting::Compact => Some(if stacked { 6.0 } else { (h - 16.0) * 0.5 } + 16.0 + 2.0),
        // The 14 pt tile at the start of the second line.
        Nesting::Named => Some(6.0 + 16.0 + design.line_gap() + 1.0 + 14.0 + 2.0),
        Nesting::Iconless => None,
    };

    if sr.depth == 0 && stem_top.is_none() {
        return row_el;
    }
    let next = sr.more.first().map(|m| m.depth).or(next_depth).unwrap_or(0);
    el().w_full()
        .child(row_el)
        .children(guides(p, nesting, sr.depth, next, if stacked { 8.0 } else { 6.0 }))
        .children(stem_top.map(|top| stem(p, nesting, sr.depth, top)))
}
/// A pinned row reorders by dragging (`pin_drag.rs`): it reports where it lays out, follows the
/// pointer above its neighbours while lifted, and steps aside as another passes it.
fn pinned_drag(row_el: El, uid: &str, offset: f32, lifted: bool) -> El {
    let (rect_uid, drag_uid) = (uid.to_owned(), uid.to_owned());
    let row_el = row_el
        .on_layout_tx(move |s: &mut App, rect: [f32; 4], tx: &mut Tx| {
            tx.live_only();
            super::pin_drag::note_rect(s, &rect_uid, rect);
        })
        .on_drag(move |s: &mut App, d: &mut rune::Drag, tx: &mut Tx| super::pin_drag::on_drag(s, &drag_uid, d, tx))
        .offset(0.0, offset);
    if lifted {
        row_el.raise().offset_motion(rune::Anim::INSTANT)
    } else {
        row_el.offset_motion(GLIDE)
    }
}

/// Quantized age bucket for a row's relative timestamp ("now", "5m", "2h", "3d", "2w", "4mo",
/// "1y"). Depends solely on the floor-minute delta `(now - then).div_euclid(60_000)`; formatted with
/// the active locale inside `rune::memo` so memo hits allocate nothing and stay invariant across
/// minute ticks that format to the same label.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) enum AgeBucket {
    Now,
    Minutes(i64),
    Hours(i64),
    Days(i64),
    Weeks(i64),
    Months(i64),
    Years(i64),
}

impl AgeBucket {
    #[inline]
    pub(crate) fn of(now: i64, then: i64) -> Self {
        let m = (now - then).div_euclid(60_000);
        let (h, d) = (m.div_euclid(60), m.div_euclid(1_440));
        if m < 1 {
            Self::Now
        } else if m < 60 {
            Self::Minutes(m)
        } else if h < 24 {
            Self::Hours(h)
        } else if d < 7 {
            Self::Days(d)
        } else if d < 35 {
            Self::Weeks(d / 7)
        } else if d / 30 < 12 {
            Self::Months(d / 30)
        } else {
            Self::Years((d / 365).max(1))
        }
    }

    /// Formats the bucket with no "ago": "now", then "5m", "2h", "3d", "2w", "4mo", "1y".
    pub(crate) fn format(self) -> String {
        match self {
            Self::Now => t!("rune.navigation.age.now").into(),
            Self::Minutes(count) => t!("rune.navigation.age.minutes", count = count),
            Self::Hours(count) => t!("rune.navigation.age.hours", count = count),
            Self::Days(count) => t!("rune.navigation.age.days", count = count),
            Self::Weeks(count) => t!("rune.navigation.age.weeks", count = count),
            Self::Months(count) => t!("rune.navigation.age.months", count = count),
            Self::Years(count) => t!("rune.navigation.age.years", count = count),
        }
    }
}
