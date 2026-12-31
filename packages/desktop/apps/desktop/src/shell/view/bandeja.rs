//! A Bandeja: a barra sob o composer com projeto, onde trabalhar, branch e, na sessão, o uso
//! de contexto. No rascunho os itens abrem os menus de projeto e de local; na sessão ativa são
//! texto informativo.

use quati_i18n::t;
use quati_kit::model::project_git;
use quati_kit::path;
use quati_plugin_runtime::i18n::number as format_number;
use quati_plugin_runtime::ui_nodes::ring_icons;
use quati_plugin_spec::{NumberFormat, NumberNotation, NumberStyle};
use quati_ui::style::COMPOSER_RADIUS;

use super::*;
use super::header::plugins::context_snapshot;
use crate::keymap::Bind;
use crate::popup::{self, Item, Menu, MenuButton as _};

const TUCK: f32 = 10.0;
const PAD_TOP: f32 = 14.0;
const PAD_BOTTOM: f32 = 4.0;
const ITEM_H: f32 = 26.0;
const BANDEJA_H: f32 = PAD_TOP + ITEM_H + PAD_BOTTOM + 1.0;
const ICON: f32 = 14.0;
const CHEVRON: f32 = 12.0;
const RING_VIEW: f32 = 14.0;
const RING_STROKE: f32 = 1.5;
const RING_SIZE: f32 = 16.0;
const PROJECT_POPUP: &str = "bandeja-project";
const PLACE_POPUP: &str = "bandeja-place";

const USAGE: TextStyle = TextStyle::new(12.0, 440.0).lh(16.0).features("\"tnum\"");

fn tray(p: &Pal) -> El {
    row()
        .role("group")
        .label(t!("rune.quati.bandeja.aria"))
        .w_full()
        .pt(PAD_TOP)
        .pb(PAD_BOTTOM)
        .px(7.0)
        .gap(2.0)
        .center_y()
        .fill(if p.dark { p.bg_base } else { p.layer2 })
        .corners([0.0, 0.0, COMPOSER_RADIUS, COMPOSER_RADIUS])
        .border_sides([0.5, 0.5, 0.5, 0.5], p.border)
        .border_layout()
        .paint_order(-1)
}

fn item_ink(p: &Pal, open: bool) -> Color {
    if open { p.text } else { p.muted }
}

fn chevron(p: &Pal) -> El {
    icon(&ic::CHEVRON_DOWN, CHEVRON).color(p.icon_muted)
}

fn draft_item(p: &Pal, key: &str, label: &str, open: bool, glyph: &'static rune::Icon) -> El {
    row()
        .key(key)
        .role("button")
        .label(label.to_owned())
        .expanded(open)
        .h(ITEM_H)
        .px(7.0)
        .gap(6.0)
        .center_y()
        .radius(7.0)
        .shrink()
        .min_w(0.0)
        .focus_default(p)
        .fill(if open { p.hover } else { Color::TRANSPARENT })
        .hover(p.hover)
        .press(p.pressed)
        .child(icon(glyph, ICON).color(if open { p.icon } else { p.icon_muted }))
}

fn session_item(p: &Pal, key: &str, glyph: &'static rune::Icon) -> El {
    row()
        .key(key)
        .h(ITEM_H)
        .px(7.0)
        .gap(6.0)
        .center_y()
        .radius(7.0)
        .shrink()
        .min_w(0.0)
        .child(icon(glyph, ICON).color(p.icon_muted))
}

fn session_text(p: &Pal, label: String) -> El {
    text(label).font(UI_SMALL).color(p.muted).group_color(p.text).shrink().truncate_fade()
}

fn skeleton(p: &Pal) -> El {
    el().key("branch-skeleton").size(48.0, 8.0).radius(4.0).fill(p.layer2).a11y_hidden()
}

fn focus_composer(s: &mut App, tx: &mut Tx) {
    if s.fixture_run.stage.is_none()
        && !crate::location_missing::replaces_composer(s)
        && crate::auto_focus_composer(tx)
    {
        s.composer.focused = true;
    }
}

fn open_project_menu(s: &mut App, tx: &mut Tx) {
    tx.instant();
    let selected = s.draft_project().map(|project| project.id.clone());
    let mut menu = Menu::new(t!("rune.quati.bandeja.projeto"))
        .width(288.0)
        .group(t!("rune.quati.bandeja.projeto"));
    for project in crate::projects::unique_projects(s) {
        menu = menu.item(
            Item::new(project.id.clone(), project.name.clone())
                .weak_icon(&ic::FOLDER)
                .subtitle(project.directory.clone())
                .radio(selected.as_deref() == Some(project.id.as_str())),
        );
    }
    popup::open_drawn(s, menu, PROJECT_POPUP, tx, move |s, picked, tx| {
        let Some(id) = picked else { return };
        let Some(project) = s.project(id).cloned() else { return };
        tx.instant();
        let server = crate::servers::runtime::active(s).clone();
        s.sidebar_inbox.branches.enqueue(&server, [project.directory.clone()]);
        s.touch_project(&project.id);
        s.sort_projects();
        s.set_draft_project(project.directory.clone());
        focus_composer(s, tx);
    });
}

fn worktree_target(s: &App, project: &quati_kit::model::Project, creates: bool) -> bool {
    creates || super::location::worktree_name(s, Some(project), s.draft_dir()).is_some()
}

fn open_place_menu(s: &mut App, tx: &mut Tx) {
    let Some(project) = s.draft_project().cloned() else { return };
    tx.instant();
    let server = crate::servers::runtime::active(s).clone();
    let worktree = worktree_target(s, &project, s.draft_creates());
    let can_worktree = project_git(&project.id)
        || s.sidebar_inbox.branches.get(&server, &project.directory).is_some();
    let menu = Menu::new(t!("rune.quati.bandeja.onde"))
        .width(288.0)
        .group(t!("rune.quati.bandeja.onde"))
        .item(
            Item::new("local", t!("rune.quati.bandeja.local"))
                .weak_icon(&ic::MONITOR)
                .subtitle(t!("rune.quati.bandeja.local.dica"))
                .radio(!worktree),
        )
        .item(
            Item::new("worktree", t!("rune.quati.bandeja.worktree"))
                .weak_icon(&ic::OUTLINE_WORKTREE)
                .subtitle(t!("rune.quati.bandeja.worktree.dica"))
                .radio(worktree)
                .enabled(can_worktree),
        );
    popup::open_drawn(s, menu, PLACE_POPUP, tx, move |s, picked, tx| match picked {
        Some("local") => {
            tx.instant();
            s.set_draft_base(None);
            s.forget_new_worktree();
            s.set_draft_dir(project.directory.clone());
            focus_composer(s, tx);
        }
        Some("worktree") => {
            tx.instant();
            s.choose_new_worktree(&project.id, project.directory.clone());
            s.sort_projects();
            focus_composer(s, tx);
        }
        _ => {}
    });
}

/// A Bandeja do rascunho de nova sessão: projeto, local/worktree e branch.
pub(in crate::shell::view) fn draft(s: &App, p: &Pal) -> El {
    let dir = s.draft_dir();
    let project = s.draft_project();
    let creates = s.draft_creates();
    let source = s.draft_branch_dir();
    let server = crate::servers::runtime::active(s);
    let branches = &s.sidebar_inbox.branches;
    let observed = branches.get(server, source);
    let settled = !s.live() || branches.settled(server, source);
    let detached = branches.is_detached(server, source);
    let skeleton_on = branches.skeleton(server, source);
    let projectless = dir.is_empty() || path::is_scratch(dir);
    let project_menu_open = s.popup.open_at(PROJECT_POPUP);
    let place_menu_open = s.popup.open_at(PLACE_POPUP);
    let project_label = if projectless {
        t!("session.new.project.trigger.tooltip").to_owned()
    } else {
        project_or_dir(project, dir)
    };
    let project_a11y = t!("session.new.project.trigger.tooltip").to_owned();
    let project_item = draft_item(p, "bandeja-project", &project_a11y, project_menu_open, &ic::FOLDER)
        .help(t!("session.new.project.trigger.tooltip"))
        .help_keys(Bind::SelectProject.keycaps())
        .menu_button(PROJECT_POPUP, open_project_menu)
        .child(
            text(project_label)
                .font(UI_SMALL)
                .color(item_ink(p, project_menu_open))
                .group_color(p.text)
                .shrink()
                .truncate_fade(),
        )
        .child(chevron(p));
    let mut bar = tray(p)
        .mt(-TUCK)
        .paint_order(-1)
        .child(project_item);
    let Some(project) = project else { return bar };
    let worktree = worktree_target(s, project, creates);
    let place_label = if worktree { t!("rune.quati.bandeja.worktree") } else { t!("rune.quati.bandeja.local") };
    let place_icon = if worktree { &ic::OUTLINE_WORKTREE } else { &ic::MONITOR };
    let place_item = draft_item(p, "bandeja-place", place_label, place_menu_open, place_icon)
        .help(place_label)
        .menu_button(PLACE_POPUP, open_place_menu)
        .child(
            text(place_label)
                .font(UI_SMALL)
                .color(item_ink(p, place_menu_open))
                .group_color(p.text)
                .shrink()
                .truncate_fade(),
        )
        .child(chevron(p));
    bar = bar.child(place_item);
    if !project_git(&project.id) && observed.is_none() {
        return bar;
    }
    let picker_open = s.kernel.slots.untracked(&crate::new_worktree::NEW_WORKTREE).picker.is_open();
    let open = creates && picker_open;
    // Until the default branch lands there is no name to show: the checked-out one would be wrong.
    let finding = creates && s.draft_base().is_none() && branches.defaults.loading(server, source);
    let label = if finding {
        None
    } else if creates {
        // With no answer, the checked-out branch may not be the one the server picks.
        let unknown = branches.defaults.unanswered(server, source);
        s.draft_base()
            .or(branches.defaults.get(server, source))
            .or(observed.filter(|_| !unknown))
            .map(|branch| t!("session.new.workspace.fromBranch", branch = branch))
            .or_else(|| (detached && !unknown).then(|| t!("session.new.workspace.fromBranch", branch = "HEAD")))
            .or_else(|| (settled || unknown).then(|| t!("rune.branch.choose").to_owned()))
    } else {
        s.draft_base()
            .or(observed)
            .map(str::to_owned)
            .or_else(|| detached.then(|| "HEAD".to_owned()))
            .or_else(|| settled.then(|| t!("session.location.noBranch").to_owned()))
    };
    let onboarding = !creates && !super::draft_location::used();
    let show_skeleton = label.is_none() && (finding || skeleton_on);
    let help = if onboarding {
        format!(
            "{}\n{}\n{}",
            t!("workspace.onboarding.title"),
            t!("workspace.onboarding.description"),
            t!("session.location.worktree")
        )
    } else {
        t!("session.location.worktree").to_owned()
    };
    let a11y = label.clone().unwrap_or_else(|| t!("session.location.worktree").to_owned());
    let project_id = project.id.clone();
    let mut branch_item = draft_item(
        p,
        "location-branch",
        &a11y,
        open,
        if creates { &ic::BRANCH_OUT } else { &ic::BRANCH },
    )
    .help(help)
    .on_press(move |s: &mut App, tx: &mut Tx| {
        if s.draft_creates() {
            if s.kernel.slots.untracked(&crate::new_worktree::NEW_WORKTREE).picker.is_open() {
                s.close_branch_picker(tx);
            } else {
                s.open_branch_picker(tx);
            }
        } else {
            s.open_project_worktrees(&project_id, tx);
        }
    })
    .children(label.map(|label| {
        text(label)
            .font(UI_SMALL)
            .color(item_ink(p, open))
            .group_color(p.text)
            .shrink()
            .truncate_fade()
    }))
    .children(show_skeleton.then(|| skeleton(p)))
    .children(onboarding.then(|| el().key("workspace-onboarding-dot").size(6.0, 6.0).radius(3.0).fill(p.accent)));
    branch_item = if creates {
        branch_item
            .help_keys(Bind::LocationSelect.keycaps())
            .help_row(t!("command.session.branch.choose"))
            .help_keys(Bind::BranchChoose.keycaps())
    } else {
        branch_item.help_keys(Bind::LocationSelect.keycaps())
    };
    bar.child(branch_item.child(chevron(p)))
}

/// A Bandeja da sessão ativa: projeto, local/worktree, branch e uso de contexto.
pub(in crate::shell::view) fn session(s: &App, p: &Pal) -> El {
    let Some(slot) = s.kernel.slots.try_untracked(&super::session::SESSION_OVERLAY_REGIONS) else {
        return tray(p)
            .key("bandeja-session")
            .mt(-TUCK)
            .max_w(session_view::style::dock_w())
            .w_full()
            .paint_order(-1)
            .children(session_items(s, p));
    };
    col()
        .key("session-bandeja-retained")
        .w_full()
        .max_w(session_view::style::dock_w())
        .h(BANDEJA_H)
        .mt(-TUCK)
        .paint_order(-1)
        .retained(&slot.bandeja, move |s: &App, cx: &mut Cx<App>| {
            let pal = crate::view::WindowPalette::sync_retained(s, cx);
            let p: &Pal = &pal;
            tray(p).key("bandeja-session").w_full().children(session_items(s, p))
        })
}

fn route_session_id(s: &App) -> Option<&str> {
    match rune::Tracked::untracked(&s.route) {
        Route::Session { id, .. } => Some(id.as_str()),
        _ => None,
    }
}

fn saved_tab_dir(s: &App, id: &str) -> Option<String> {
    rune::Tracked::untracked(&s.tabs)
        .iter()
        .find(|tab| tab.id == id && !tab.directory.is_empty())
        .map(|tab| tab.directory.clone())
}

fn progress_ring(p: &Pal, percent: u32) -> El {
    let (track, arc) = ring_icons(RING_VIEW, RING_STROKE, percent.min(100));
    let place = |e: El| e.pin(Some(0.0), Some(0.0), None, None);
    el().key("bandeja-usage-ring")
        .size(RING_SIZE, RING_SIZE)
        .children(track.map(|g| place(icon(g, RING_SIZE).color(p.q.layer4))))
        .children(arc.map(|g| place(icon(g, RING_SIZE).color(p.accent))))
}

fn session_items(s: &App, p: &Pal) -> Vec<El> {
    let Some(id) = route_session_id(s) else { return Vec::new() };
    let (displayed, loading) = {
        let _paused = rune::tracked::Paused::new();
        (s.displayed_session(id), s.loading_session(id))
    };
    let target = displayed.unwrap_or(id);
    let info = s.session_untracked(target);
    let (dir, project) = match info {
        Some(info) => {
            let dir = s.queue.starts.directory(&info.id).unwrap_or(&info.directory);
            let project = s.project_for_session_in(info, dir).cloned();
            (dir.to_owned(), project)
        }
        None => {
            let dir = saved_tab_dir(s, target).unwrap_or_default();
            let project = if dir.is_empty() { None } else { s.project_at(&dir).cloned() };
            (dir, project)
        }
    };
    let projectless = dir.is_empty() || path::is_scratch(&dir);
    let project_label = if projectless {
        t!("navigation.section.noProject").to_owned()
    } else {
        project_or_dir(project.as_ref(), &dir)
    };
    let project_item = session_item(p, "bandeja-session-project", &ic::FOLDER)
        .help(if dir.is_empty() { project_label.clone() } else { dir.clone() })
        .child(session_text(p, project_label));
    let worktree = project
        .as_ref()
        .and_then(|project| super::location::worktree_name(s, Some(project), &dir));
    let (place_icon, place_label) = if worktree.is_some() {
        (&ic::OUTLINE_WORKTREE, t!("rune.quati.bandeja.worktree"))
    } else {
        (&ic::MONITOR, t!("rune.quati.bandeja.local"))
    };
    let place_item = session_item(p, "bandeja-session-place", place_icon)
        .help(place_label)
        .child(session_text(p, place_label.to_owned()));
    let server = crate::servers::runtime::active(s);
    let branches = &s.sidebar_inbox.branches;
    let observed = branches.get(server, &dir);
    let settled = !s.live() || branches.settled(server, &dir);
    let detached = branches.is_detached(server, &dir);
    let skeleton_on = branches.skeleton(server, &dir);
    let branch_label = observed
        .map(str::to_owned)
        .or_else(|| detached.then(|| "HEAD".to_owned()))
        .or_else(|| settled.then(|| t!("session.location.noBranch").to_owned()));
    let show_skeleton = branch_label.is_none() && skeleton_on;
    let branch_item = session_item(p, "bandeja-session-branch", &ic::BRANCH)
        .help(
            branch_label
                .clone()
                .unwrap_or_else(|| t!("rune.branch.choose").to_owned()),
        )
        .children(branch_label.map(|label| session_text(p, label)))
        .children(show_skeleton.then(|| skeleton(p)));
    let transcript = rune::Tracked::untracked(&s.transcripts)
        .get(target)
        .filter(|_| !loading);
    let usage = context_snapshot(s, target, transcript).meter().map(|meter| {
        let percent = meter.percent.unwrap_or(0);
        let tokens = meter
            .total
            .map(|total| {
                format_number(
                    total as f64,
                    &NumberFormat { notation: Some(NumberNotation::Compact), ..Default::default() },
                )
            })
            .unwrap_or_else(|| "—".to_owned());
        let cost = format_number(
            meter.cost,
            &NumberFormat { style: Some(NumberStyle::Currency), ..Default::default() },
        );
        let pct = format!("{percent}%");
        let help = if meter.show_cost {
            t!(
                "rune.quati.bandeja.contexto",
                pct = pct.as_str(),
                tokens = tokens.as_str(),
                cost = cost.as_str()
            )
        } else {
            t!(
                "rune.quati.bandeja.contextoSemCusto",
                pct = pct.as_str(),
                tokens = tokens.as_str()
            )
        };
        row()
            .key("bandeja-session-usage")
            .shrink_by(0.0)
            .h(ITEM_H)
            .px(7.0)
            .gap(6.0)
            .center_y()
            .radius(7.0)
            .help(help)
            .child(progress_ring(p, percent))
            .child(text(pct).font(USAGE).color(p.muted))
    });
    let mut items = vec![project_item];
    if !projectless {
        items.push(place_item);
        items.push(branch_item);
    }
    if let Some(usage) = usage {
        items.push(spacer().key("bandeja-room").min_w(0.0));
        items.push(usage);
    }
    items
}
