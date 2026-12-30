//! Show on row's details and inline hover actions on pinned rows, which side tabs' pinned area
//! draws in both sorts (`view/sidebar/pinned_area.rs`), so they match every other row.

use std::hash::{Hash, Hasher};

use quati_feature_settings::new_navigation::RowAction;
use quati_kit::model::Project;
use quati_kit::servers::ServerKey;
use quati_ui::palette::Pal;
use rune::{Color, El, col, el, row, text};

use super::super::row_actions::{ACTION_BTN, ActionRow, ROW_END_PAD, STATUS_OVERHANG, action_bar, actions_clear, visible_action_count};
use super::{AgeBucket, Design, Shown};
use crate::App;
use crate::view::sidebar::section_head;

const ROW_PR: f32 = 4.0;
const ACTIONS_END: f32 = ROW_END_PAD - STATUS_OVERHANG;

/// Either a pinned row's displayed label or its active inline rename field.
pub(crate) enum PinTitle<'a> {
    Text(&'a str, Color),
    Edit(El),
}

/// Hover actions wired onto a vertical pinned row via the shared [`action_bar`].
pub(crate) struct PinActions<'a> {
    pub(crate) server: &'a ServerKey,
    pub(crate) id: &'a str,
    pub(crate) uid: &'a str,
    pub(crate) unread: bool,
    pub(crate) actions: &'a [RowAction],
    pub(crate) always_show: bool,
    pub(crate) hover_none: bool,
}

/// One pinned row's details: its design under no project or server heading, what its second line
/// shows, and the session facts needed by its Hide action when enabled in Recent.
pub(crate) struct PinDetails<'a> {
    pub(crate) design: Design,
    pub(crate) age: Option<AgeBucket>,
    pub(crate) project: Option<&'a Project>,
    pub(crate) server: Option<String>,
    pub(crate) activity: i64,
    pub(crate) hideable: bool,
}

impl Hash for PinDetails<'_> {
    fn hash<H: Hasher>(&self, state: &mut H) {
        self.design.hash(state);
        self.age.hash(state);
        self.project
            .map(|pr| (pr.id.as_str(), pr.name.as_str(), pr.directory.as_str(), pr.icon.source(&pr.id), pr.icon.color.as_str()))
            .hash(state);
        self.server.hash(state);
        self.activity.hash(state);
        self.hideable.hash(state);
    }
}

fn fade_for_actions(e: El, always_show: bool, hover_actions: bool) -> El {
    if always_show {
        e.opacity(0.0)
    } else if hover_actions {
        e.group_opacity(1.0, 0.0)
    } else {
        e
    }
}

impl<'a> PinDetails<'a> {
    pub(crate) fn of(
        s: &App,
        server: &ServerKey,
        id: &str,
        project: Option<&'a Project>,
        recent: bool,
        has_hide: bool,
    ) -> Self {
        let shown = Shown::of(&s.settings.new_navigation, crate::servers::registry::visible(s).len());
        let design = Design::of(shown, false, false);
        let wants_hide = recent && has_hide;
        let facts = if design.shows_time() || wants_hide {
            crate::view::sidebar::sections::session_facts(s, server, id)
        } else {
            None
        };
        let activity = facts.map_or(0, |(activity, _)| activity);
        Self {
            design,
            age: design.shows_time().then(|| AgeBucket::of(s.now_minute_ms(), activity)),
            project,
            server: design.shows_server().then(|| crate::servers::registry::label_of(s, server)),
            activity: if wants_hide { activity } else { 0 },
            hideable: wants_hide && facts.is_some_and(|(_, archived)| !archived),
        }
    }

    /// Lays out a pinned row `item` (its hint tile already in, when shortcuts show): the title
    /// over one metadata line as the list's rows (`navigation/row.rs`), the title up to two lines,
    /// then the project badge and name, pull request, age and status. Enabled `actions` pin over
    /// the metadata line's end on hover or focus (or stay visible when `always_show`) without
    /// shifting layout.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn lay_out(
        &self,
        s: &App,
        p: &Pal,
        item: El,
        title: PinTitle<'_>,
        pull: Option<(El, f32)>,
        draft: Option<El>,
        mark: Option<El>,
        highlighted: bool,
        actions: Option<&PinActions<'_>>,
        title_w: f32,
    ) -> El {
        let built = actions.filter(|a| !matches!(title, PinTitle::Edit(_)) && !a.actions.is_empty()).and_then(|a| {
            let target = ActionRow {
                server: a.server,
                id: a.id,
                uid: a.uid,
                activity: self.activity,
                pinned: true,
                unread: a.unread,
                hideable: self.hideable,
                unhide: false,
            };
            let count = visible_action_count(&target, a.actions);
            if count == 0 {
                return None;
            }
            Some((action_bar(p, &target, a.actions)?, count, a.always_show, a.hover_none))
        });
        let (bar_el, act_count, always_show, hover_none) =
            built.map_or((None, 0, false, false), |(bar, count, always, touch)| (Some(bar), count, always, touch));
        let hover_actions = act_count > 0 && !always_show;
        let meta = if highlighted { p.muted } else { p.faint };
        let age = self.age.map(AgeBucket::format);
        // On touch (`hover_none`), inline actions stay visible; keep the status mark beside them
        // instead of hiding it, since inactive titles share `p.muted`.
        let keep_status = hover_none && act_count > 0 && (mark.is_some() || age.is_some());
        let actions_in = if act_count > 0 { (ACTIONS_END + actions_clear(act_count) - ROW_PR).max(0.0) } else { 0.0 };
        let lines = match &title {
            PinTitle::Text(label_text, _) => super::design::title_lines(label_text, title_w),
            PinTitle::Edit(_) => 1,
        };
        let row_h = 6.0 + f32::from(lines) * super::design::TITLE_LINE_H + super::design::LINE_GAP + super::design::META_H + 6.0;
        let inline = bar_el.map(|bar| {
            let pinned = bar.pin(None, Some((super::design::META_H - ACTION_BTN) * 0.5), Some(ACTIONS_END), None);
            if always_show { pinned } else { pinned.group_opacity(0.0, 1.0) }
        });
        let font = section_head::row_font(p, highlighted);
        let title_el = match title {
            PinTitle::Edit(field) => field,
            PinTitle::Text(label_text, ink) => {
                let t = text(label_text.to_owned()).font(font).color(ink);
                let t = if !highlighted { t.group_color(p.text) } else { t };
                t.w_full().shrink().min_w(0.0).max_lines(2).dir(rune::Direction::Auto)
            }
        };
        let mut draft = draft;
        let mut mark = mark;
        let draft_beside = draft.is_some() && mark.is_some();
        if mark.is_none() {
            mark = draft.take();
        }
        let mut trail = row().key("trail").gap(6.0).center_y()
            .children(age.as_deref().map(|a| text(a.to_owned()).key("time").font(super::design::TIME).color(meta)));
        if draft_beside && !keep_status && let Some(d) = draft.take() {
            trail = trail.child(fade_for_actions(d, always_show, hover_actions));
        }
        if let Some(m) = mark {
            let slot = el().key("status").size(16.0, 16.0).center().child(m);
            trail = trail.child(if keep_status { slot } else { fade_for_actions(slot, always_show, hover_actions) });
        }
        if keep_status {
            trail = trail.mr(actions_in);
        }
        let meta_row = row()
            .key("meta")
            .w_full()
            .h(super::design::META_H)
            .gap(6.0)
            .center_y()
            .children(self.project.map(|pr| super::design::project_mark(s, p, Some(pr), pr.name.as_str(), meta)))
            .children(self.server.as_deref().map(|name| super::design::meta_text(name, meta)))
            .children(pull.map(|(e, _)| e))
            .child(el().key("space").grow(1.0).shrink().min_w(0.0).h(16.0))
            .child(trail)
            .children(inline);
        item.min_h(row_h)
            .pt(6.0)
            .pb(6.0)
            .items_start()
            .child(
                col()
                    .grow(1.0)
                    .shrink()
                    .min_w(0.0)
                    .gap(super::design::LINE_GAP)
                    .child(el().key("title").w_full().shrink().min_w(0.0).child(title_el))
                    .child(meta_row),
            )
    }
}
