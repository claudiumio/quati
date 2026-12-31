//! Session row designs and the thread context line every Recent row carries: project, worktree,
//! and branch, with Show on row's optional age and server.

use quati_feature_settings::new_navigation::NavigationSettings;
use quati_kit::model::Project;
use quati_ui::metrics_cache::StampCache;
use quati_ui::palette::Pal;
use rune::{Color, El, TextStyle, el, icon, row, text};
use rune_theme_opencode::icons as ic;

use super::super::model::NavSession;
use super::items::SUB_META;
use crate::App;
use crate::view::sidebar::section_head::fade;

/// The gap between a two-line row's lines: 3 pt more than the review's mocks, so the lines read apart.
pub(crate) const LINE_GAP: f32 = 3.0;
pub(crate) const TWO_LINE_H: f32 = 6.0 + 16.0 + LINE_GAP + 16.0 + 6.0;
/// A title-leads row's title line box (`UI`, 13 pt / lh 16).
pub(crate) const TITLE_LINE_H: f32 = 16.0;
/// The metadata line under a title-leads row's title.
pub(crate) const META_H: f32 = 16.0;
/// `pub(super)` so row.rs reads the age in the same tabular figures.
pub(super) const TIME: TextStyle = SUB_META.features("'tnum' 1");

/// How many lines a thread title takes at `width`, clamped to the two the row shows.
pub(crate) fn title_lines(title: &str, width: f32) -> u8 {
    if title.is_empty() {
        return 1;
    }
    let (_, h) = rune::text::measure(title, &[], crate::view::UI, Some(width.max(1.0)));
    ((h / TITLE_LINE_H).round() as u8).clamp(1, 2)
}

/// A title-leads row's height: the row's 6 pt padding, the title's lines, `LINE_GAP`, the
/// metadata line and the optional hidden notice.
pub(crate) fn leads_height(lines: u8, hidden: bool) -> f32 {
    6.0 + f32::from(lines) * TITLE_LINE_H + LINE_GAP + META_H + if hidden { LINE_GAP + META_H } else { 0.0 } + 6.0
}
/// About 44% of a row's second line at the sidebar's usual width, so a host keeps its name beside a long project.
const HOST_MAX: f32 = 112.0;

/// What the Show on row menu turns on. Server counts only while more than one server is connected.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub(crate) struct Shown {
    pub(crate) time: bool,
    pub(crate) project: bool,
    pub(crate) server: bool,
}

impl Shown {
    /// The project always names the row's thread context line, so only age and server are
    /// optional (a legacy `show_project` value no longer takes it off the row).
    pub(crate) fn of(nav: &NavigationSettings, servers: usize) -> Self {
        Self { time: nav.show_time, project: false, server: nav.show_server && servers > 1 }
    }
}

/// The session fields a thread row's context lines read, so the model stays testable without a
/// session store.
#[derive(Clone, Copy, Debug)]
pub(crate) struct ThreadSource<'a> {
    pub(crate) project: &'a str,
    pub(crate) worktree: Option<&'a str>,
    pub(crate) branch: Option<&'a str>,
}

/// The line above a thread's title: `[server / ]project [worktree]`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct ThreadTop<'a> {
    pub(crate) server: Option<&'a str>,
    pub(crate) project: Option<&'a str>,
    pub(crate) worktree: Option<&'a str>,
}

/// The line under a thread's title: `[branch]` and the optional age.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct ThreadBottom<'a> {
    pub(crate) branch: Option<&'a str>,
    pub(crate) age: Option<&'a str>,
}

/// What a thread row draws above and below its title: the source filtered by the row design and
/// the section heading it sits under. Subagent rows draw neither line.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct ThreadRow<'a> {
    pub(crate) top: Option<ThreadTop<'a>>,
    pub(crate) bottom: Option<ThreadBottom<'a>>,
}

impl<'a> ThreadRow<'a> {
    pub(crate) fn of(
        source: ThreadSource<'a>,
        design: Design,
        under_project: bool,
        under_server: bool,
        thread_row: bool,
        server_label: Option<&'a str>,
        age_label: Option<&'a str>,
        has_pull_request: bool,
    ) -> Self {
        if !thread_row {
            return Self::default();
        }
        let project = (!under_project).then_some(source.project).filter(|s| !s.is_empty());
        let worktree = source.worktree.filter(|s| !s.is_empty());
        let server = if design.shows_server() && !under_server {
            server_label.filter(|s| !s.is_empty())
        } else {
            None
        };
        let top = (project.is_some() || worktree.is_some() || server.is_some())
            .then_some(ThreadTop { server, project, worktree });
        let branch = source.branch.filter(|s| !s.is_empty());
        let age = design.shows_time().then_some(()).and(age_label.filter(|s| !s.is_empty()));
        let bottom = (branch.is_some() || age.is_some() || has_pull_request).then_some(ThreadBottom { branch, age });
        Self { top, bottom }
    }

    pub(crate) fn present(&self) -> (bool, bool) {
        (self.top.is_some(), self.bottom.is_some())
    }
}

/// Which context lines a session row draws, matching [`ThreadRow::of`] with placeholder labels.
pub(crate) fn thread_lines(
    info: &NavSession,
    design: Design,
    under_project: bool,
    under_server: bool,
    thread_row: bool,
    has_pull_request: bool,
) -> (bool, bool) {
    ThreadRow::of(
        ThreadSource {
            project: info.project_name.as_ref(),
            worktree: info.worktree.as_deref(),
            branch: info.branch.as_deref(),
        },
        design,
        under_project,
        under_server,
        thread_row,
        design.shows_server().then_some("server"),
        design.shows_time().then_some("age"),
        has_pull_request,
    )
    .present()
}

/// A session row's height: the title line, each context line it has, and the hidden notice, 16 pt
/// each with the row's 6 pt padding and `LINE_GAP` between lines.
pub(crate) fn session_row_height(top: bool, bottom: bool, hidden_until_reply: bool) -> f32 {
    let lines = 1 + u8::from(top) + u8::from(bottom) + u8::from(hidden_until_reply);
    28.0 + f32::from(lines - 1) * (16.0 + LINE_GAP)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub(crate) enum Design {
    /// Project tile, title, status.
    Plain,
    /// Project tile, title, and at its end the status, or the age when there's none.
    Time,
    /// Title, status; the project below.
    Project,
    /// Project tile, title, status; the server below.
    Server,
    /// Title, status; the project below, the age at its end.
    TimeProject,
    /// Project tile, title, status; the server below, the age at its end.
    TimeServer,
    /// Title, status; "server / project" below.
    ProjectServer,
    /// Title, status; "server / project" below, the age at its end.
    All,
}

impl Design {
    /// A section headed by a project or a server leaves that item off its rows.
    pub(crate) fn of(shown: Shown, under_project: bool, under_server: bool) -> Self {
        match (shown.time, shown.project && !under_project, shown.server && !under_server) {
            (false, false, false) => Self::Plain,
            (true, false, false) => Self::Time,
            (false, true, false) => Self::Project,
            (false, false, true) => Self::Server,
            (true, true, false) => Self::TimeProject,
            (true, false, true) => Self::TimeServer,
            (false, true, true) => Self::ProjectServer,
            (true, true, true) => Self::All,
        }
    }

    /// Whatever Show on row adds goes on a second line, so the title's line keeps only the status;
    /// the age alone stays on the title's line, in the status's slot.
    pub(crate) fn two_line(self) -> bool {
        !matches!(self, Self::Plain | Self::Time)
    }

    /// The age to show in the end slot, which it takes only when there's no status in it.
    pub(crate) fn slot_age(self, age: Option<&str>, has_status: bool) -> Option<&str> {
        age.filter(|_| self == Self::Time && !has_status)
    }

    pub(crate) fn height(self) -> f32 {
        if self.two_line() { TWO_LINE_H } else { 28.0 }
    }

    /// Whether the project's 16 pt tile leads the row: whenever its name isn't shown.
    pub(crate) fn tile(self) -> bool {
        !self.shows_project()
    }

    pub(crate) fn shows_time(self) -> bool {
        matches!(self, Self::Time | Self::TimeProject | Self::TimeServer | Self::All)
    }

    pub(crate) fn shows_project(self) -> bool {
        matches!(self, Self::Project | Self::TimeProject | Self::ProjectServer | Self::All)
    }

    pub(crate) fn shows_server(self) -> bool {
        matches!(self, Self::Server | Self::TimeServer | Self::ProjectServer | Self::All)
    }

    pub(super) fn line_gap(self) -> f32 {
        LINE_GAP
    }

    pub(super) fn gap(self) -> f32 {
        8.0
    }

    /// Lays out the already-filtered line above the title, `[server / ]project [worktree]`.
    pub(crate) fn context_top(self, p: &Pal, top: ThreadTop<'_>, meta: Color) -> El {
        let has_repo = top.project.is_some() || top.worktree.is_some();
        row()
            .key("where")
            .grow(1.0)
            .shrink()
            .min_w(0.0)
            .gap(6.0)
            .center_y()
            .children(top.server.map(|name| {
                let text = meta_text(name, meta);
                if has_repo { text.max_w(HOST_MAX) } else { text }
            }))
            .children((top.server.is_some() && has_repo).then(|| text("/").font(SUB_META).color(p.icon_faint)))
            .children(top.project.map(|name| meta_text(name, meta)))
            .children(top.worktree.map(|name| context_item("worktree", p, &ic::OUTLINE_WORKTREE, name, meta)))
    }

    /// Lays out the already-filtered line under the title: `[branch]` on the start, on the end
    /// the age when Time is on and the pull request badge.
    pub(crate) fn context_bottom(self, p: &Pal, bottom: ThreadBottom<'_>, meta: Color, pull: Option<El>) -> El {
        let place = row()
            .key("where")
            .grow(1.0)
            .shrink()
            .min_w(0.0)
            .gap(6.0)
            .center_y()
            .children(bottom.branch.map(|name| context_item("branch", p, &ic::BRANCH, name, meta)));
        let age = bottom.age.map(|a| text(a.to_owned()).key("time").font(TIME).color(meta));
        row().key("line3").w_full().h(16.0).gap(8.0).center_y().child(place).children(age).children(pull)
    }

    /// The row's second line, left-aligned: "server / project" (or whichever is shown), with the
    /// age at the line's end beside them, or alone at its start.
    pub(crate) fn second_line(self, p: &Pal, project: &str, server: Option<&str>, age: Option<&str>, meta: Color) -> Option<El> {
        if !self.two_line() {
            return None;
        }
        let server = server.filter(|_| self.shows_server());
        let project = self.shows_project().then_some(project);
        let age = age.filter(|_| self.shows_time()).map(|a| text(a.to_owned()).key("time").font(TIME).color(meta));
        let line = row().key("line2").w_full().h(16.0).gap(8.0).center_y();
        if server.is_none() && project.is_none() {
            return Some(line.children(age));
        }
        let place = row()
            .key("where")
            .grow(1.0)
            .shrink()
            .min_w(0.0)
            .gap(5.0)
            .center_y()
            .children(server.map(|name| {
                let name = meta_text(name, meta);
                if project.is_some() { name.max_w(HOST_MAX) } else { name }
            }))
            .children((server.is_some() && project.is_some()).then(|| text("/").font(SUB_META).color(p.icon_faint)))
            .children(project.map(|name| meta_text(name, meta)));
        Some(line.child(place).children(age))
    }
}

/// The age in a row's end slot: as wide as the slot (`slot_w`) or the age, whichever is wider,
/// and right-aligned, so it ends where the slot does.
pub(crate) fn slot_age_el(age: &str, slot_w: f32, color: Color) -> El {
    let w = slot_age_width(age).max(slot_w);
    row().key("age").w(w).h(16.0).center_y().justify_end().a11y_hidden().child(text(age.to_owned()).font(TIME).color(color))
}

const AGE_WIDTH_CACHE_CAP: usize = 64;
const AGE_WIDTH_MAX_BYTES: usize = 32;

thread_local! {
    static AGE_W: StampCache<Box<str>, f32, AGE_WIDTH_CACHE_CAP> = const { StampCache::new() };
}

/// Releases the sidebar age-width cache and its backing map allocation.
pub(crate) fn clear_age_width_cache() { AGE_W.try_with(StampCache::clear).ok(); }

/// Approximate heap bytes retained by the sidebar age-width measurement cache.
#[cfg(feature = "perf-monitor")]
pub(crate) fn age_width_cache_bytes() -> usize {
    AGE_W.try_with(|cache| cache.estimated_bytes(|age| age.len())).unwrap_or(0)
}

fn measure_age_width(age: &str) -> f32 { rune::text::measure(age, &[], TIME, None).0.ceil() }

/// The age's width in the end slot.
pub(crate) fn slot_age_width(age: &str) -> f32 {
    if age.len() > AGE_WIDTH_MAX_BYTES {
        return measure_age_width(age);
    }
    AGE_W
        .try_with(|cache| {
            cache.get_or_measure_with(
                age,
                |cached, query: &&str| &**cached == *query,
                Box::from,
                clear_age_width_cache,
                || { let w = measure_age_width(age); Some((w, !w.is_nan())) },
            )
        })
        .ok()
        .flatten()
        .unwrap_or_else(|| measure_age_width(age))
}

/// A context fact with its 12 pt glyph: the checkout's worktree or the checked-out branch.
pub(super) fn context_item(key: &'static str, p: &Pal, glyph: &'static rune::Icon, name: &str, meta: Color) -> El {
    row()
        .key(key)
        .shrink()
        .min_w(0.0)
        .gap(3.0)
        .center_y()
        .child(icon(glyph, 12.0).color(p.icon_faint))
        .child(meta_text(name, meta))
}

pub(super) fn meta_text(s: &str, color: Color) -> El {
    fade(text(s.to_owned()).font(SUB_META).color(color).shrink().min_w(0.0), SUB_META).dir(rune::Direction::Auto)
}

/// The project a thread row belongs to when no project heading names it: its badge beside its
/// name in one quiet capsule, so it reads as a project rather than as another checkout fact. The
/// capsule keeps its width up to `HOST_MAX`, while the worktree and branch after it give way.
/// Pinned rows pass `shrink` so a long name gives way to their age and status trail.
pub(super) fn project_mark(s: &App, p: &Pal, project: Option<&Project>, name: &str, shrink: bool) -> El {
    let capsule = row()
        .key("project")
        .h(16.0)
        .gap(4.0)
        .pl(1.0)
        .pr(5.0)
        .radius(5.0)
        .center_y()
        .fill(p.layer2);
    let capsule = if shrink { capsule.shrink().min_w(0.0) } else { capsule.shrink_by(0.0) };
    let label = fade(text(name.to_owned()).font(SUB_META).color(p.muted), SUB_META).max_w(HOST_MAX).dir(rune::Direction::Auto);
    let label = if shrink { label.shrink().min_w(0.0) } else { label.shrink_by(0.0) };
    capsule
        .child(el().key("badge").size(14.0, 14.0).center().a11y_hidden().child(crate::icons::badge_at(s, p, project, name, 14.0)))
        .child(label)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings(time: bool, server: bool) -> NavigationSettings {
        NavigationSettings { show_time: time, show_server: server, ..NavigationSettings::default() }
    }

    fn design(time: bool, server: bool) -> Design {
        Design::of(Shown::of(&settings(time, server), 2), false, false)
    }

    fn thread<'a>(
        project: &'a str,
        worktree: Option<&'a str>,
        branch: Option<&'a str>,
        design: Design,
        under_project: bool,
        under_server: bool,
        thread_row: bool,
    ) -> ThreadRow<'a> {
        ThreadRow::of(
            ThreadSource { project, worktree, branch },
            design,
            under_project,
            under_server,
            thread_row,
            Some("claude"),
            Some("4d"),
            false,
        )
    }

    #[test]
    fn a_root_thread_names_its_project_worktree_and_branch() {
        let r = thread(
            "lumen",
            Some("reconnect-fix"),
            Some("feat/worktree-threads"),
            design(false, false),
            false,
            false,
            true,
        );
        assert_eq!(r.top, Some(ThreadTop { server: None, project: Some("lumen"), worktree: Some("reconnect-fix") }));
        assert_eq!(r.bottom, Some(ThreadBottom { branch: Some("feat/worktree-threads"), age: None }));
        assert_eq!(r.present(), (true, true));
    }

    #[test]
    fn a_root_thread_without_a_worktree_still_names_project_and_branch() {
        let r = thread("lumen", None, Some("fix/reconnect-watchdog"), design(false, false), false, false, true);
        assert_eq!(r.top, Some(ThreadTop { server: None, project: Some("lumen"), worktree: None }));
        assert_eq!(r.bottom.unwrap().branch, Some("fix/reconnect-watchdog"));
    }

    #[test]
    fn missing_or_empty_parts_leave_their_lines_out() {
        let r = thread("lumen", None, None, design(false, false), false, false, true);
        assert_eq!(r.top.unwrap().project, Some("lumen"));
        assert_eq!(r.bottom, None);
        let r = thread("lumen", Some(""), Some(""), design(false, false), false, false, true);
        assert_eq!(r.top.unwrap().worktree, None);
        assert_eq!(r.bottom, None);
        assert_eq!(r.present(), (true, false));
    }

    #[test]
    fn a_row_under_its_project_heading_does_not_repeat_the_project() {
        let r = thread("lumen", None, Some("fix/x"), design(false, false), true, false, true);
        assert_eq!(r.top, None);
        assert_eq!(r.bottom.unwrap().branch, Some("fix/x"));
        let wt = thread("lumen", Some("reconnect-fix"), Some("feat/x"), design(false, false), true, false, true);
        assert_eq!(wt.top, Some(ThreadTop { server: None, project: None, worktree: Some("reconnect-fix") }));
    }

    #[test]
    fn the_server_leads_the_top_line_only_when_asked_and_not_under_its_heading() {
        let r = thread("lumen", None, Some("main"), design(false, true), false, false, true);
        assert_eq!(r.top.unwrap().server, Some("claude"));
        let under = thread("lumen", None, Some("main"), design(false, true), false, true, true);
        assert_eq!(under.top.unwrap().server, None);
        let heading = thread("lumen", None, None, design(false, true), true, false, true);
        assert_eq!(heading.top, Some(ThreadTop { server: Some("claude"), project: None, worktree: None }));
    }

    #[test]
    fn time_puts_the_age_on_the_bottom_line_even_without_a_branch() {
        let r = thread("lumen", None, Some("main"), design(true, false), false, false, true);
        assert_eq!(r.bottom.unwrap().age, Some("4d"));
        let r = thread("lumen", None, None, design(true, false), true, false, true);
        assert_eq!(r.top, None);
        assert_eq!(r.bottom, Some(ThreadBottom { branch: None, age: Some("4d") }));
    }

    #[test]
    fn a_pull_request_gives_a_bottom_line_even_without_branch_or_time() {
        let r = ThreadRow::of(
            ThreadSource { project: "lumen", worktree: None, branch: None },
            design(false, false),
            false,
            false,
            true,
            Some("claude"),
            None,
            true,
        );
        assert_eq!(r.bottom, Some(ThreadBottom { branch: None, age: None }));
        assert!(r.present().1);
    }

    #[test]
    fn subagents_show_neither_context_line() {
        let r = thread("lumen", Some("wt"), Some("feat/x"), design(true, true), false, false, false);
        assert_eq!(r, ThreadRow::default());
    }

    #[test]
    fn show_on_row_ignores_the_legacy_project_toggle() {
        let mut s = NavigationSettings { show_project: true, ..NavigationSettings::default() };
        s.show_time = false;
        s.show_server = false;
        let shown = Shown::of(&s, 1);
        assert!(!shown.project);
        assert!(!shown.time);
        assert!(!shown.server);
    }

    #[test]
    fn server_is_only_an_option_with_more_than_one_server() {
        let s = NavigationSettings { show_server: true, ..NavigationSettings::default() };
        assert!(Shown::of(&s, 2).server);
        assert!(!Shown::of(&s, 1).server);
    }

    #[test]
    fn designs_always_keep_the_project_tile() {
        for (time, server) in [(false, false), (true, false), (false, true), (true, true)] {
            let d = design(time, server);
            assert!(d.tile());
            assert_eq!(d.shows_time(), time);
            assert_eq!(d.shows_server(), server);
        }
    }

    #[test]
    fn session_heights_follow_their_lines() {
        assert_eq!(session_row_height(false, false, false), 28.0);
        assert_eq!(session_row_height(true, false, false), 47.0);
        assert_eq!(session_row_height(false, true, false), 47.0);
        assert_eq!(session_row_height(true, true, false), 66.0);
        assert_eq!(session_row_height(true, true, true), 85.0);
        assert_eq!(session_row_height(false, false, true), 47.0);
    }

    #[test]
    fn a_title_leads_row_takes_one_or_two_title_lines_over_its_metadata() {
        assert_eq!(leads_height(1, false), 47.0);
        assert_eq!(leads_height(2, false), 63.0);
        assert_eq!(leads_height(1, true), 66.0);
        assert_eq!(leads_height(2, true), 82.0);
    }
}
