//! The split's state: the drag gesture's machine, its wiring to sidebar rows and card headers, and
//! the kernel feature that keeps the grid in step with the routed session.
//!
//! The grid, the drag and what was last laid out live in `quati_kernel::StateSlots` (`DOCK`,
//! `DOCK_DRAG`, `DOCK_LIVE`), registered by [`SecondThreadFeature`]. The routed session is always
//! the focused card, so opening a docked thread, by its card, the sidebar, a tab or Back, is what
//! moves the focus ([`Grid::follow`]); nothing else tracks it.

use std::cell::{Cell as StdCell, RefCell};
use std::time::Duration;

use quati_kernel::{Feature, KernelBuilder, Slot};
use quati_kit::servers::ServerKey;
use rune::{Cursor, Drag, El, Phase, Tx};

use super::grid::{Cell, Grid, Spot};
use crate::App;
use crate::Route;

/// Pointer travel (window points) before a press becomes a drag, as in the prototype and `pin_drag`.
const DRAG_SLOP: f32 = 6.0;

/// A thread on a server, independent of which card shows it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct ThreadRef {
    pub(crate) server: ServerKey,
    pub(crate) id: String,
}

impl ThreadRef {
    pub(crate) fn new(server: ServerKey, id: &str) -> Self {
        Self { server, id: id.to_owned() }
    }
}

/// The drag gesture's explicit state machine: press, lift past the slop, follow the pointer over
/// a drop target, release. `Dropped` swallows the click the release would otherwise send to the
/// row, and clears on the next poll tick if no press arrives.
#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) enum DockDrag {
    #[default]
    Idle,
    Pressed { uid: String, thread: ThreadRef },
    Dragging { uid: String, thread: ThreadRef, x: f32, y: f32, spot: Option<Spot> },
    Dropped { uid: String },
}

pub(crate) enum Event<'a> {
    Down { uid: &'a str, thread: ThreadRef },
    /// The pointer at `(x, y)`, `dx`/`dy` from the press, and the drop it is over.
    Move { dx: f32, dy: f32, x: f32, y: f32, spot: Option<Spot> },
    Up { cancelled: bool },
    Press { uid: &'a str },
    Flush,
}

#[derive(Debug, PartialEq)]
pub(crate) enum Effect {
    None,
    Redraw,
    Dock { thread: ThreadRef, spot: Spot },
    Swallow,
}

impl DockDrag {
    pub(crate) fn step(&mut self, event: Event<'_>) -> Effect {
        match (std::mem::take(self), event) {
            (_, Event::Down { uid, thread }) => {
                *self = Self::Pressed { uid: uid.to_owned(), thread };
                Effect::None
            }
            (Self::Pressed { uid, thread }, Event::Move { dx, dy, x, y, spot }) => {
                let lifted = [dx, dy, x, y].iter().all(|v| v.is_finite()) && dx.hypot(dy) >= DRAG_SLOP;
                if !lifted {
                    *self = Self::Pressed { uid, thread };
                    return Effect::None;
                }
                *self = Self::Dragging { uid, thread, x, y, spot };
                Effect::Redraw
            }
            (Self::Dragging { uid, thread, x: ox, y: oy, spot: old }, Event::Move { x, y, spot, .. }) => {
                if !x.is_finite() || !y.is_finite() {
                    *self = Self::Dragging { uid, thread, x: ox, y: oy, spot: old };
                    return Effect::None;
                }
                *self = Self::Dragging { uid, thread, x, y, spot };
                Effect::Redraw
            }
            (Self::Dragging { uid, thread, spot, .. }, Event::Up { cancelled }) => {
                if cancelled {
                    return Effect::Redraw;
                }
                *self = Self::Dropped { uid };
                match spot {
                    Some(spot) => Effect::Dock { thread, spot },
                    None => Effect::Redraw,
                }
            }
            (Self::Pressed { .. }, Event::Up { .. }) => Effect::None,
            (Self::Dropped { uid }, Event::Press { uid: pressed }) => {
                if uid == pressed {
                    Effect::Swallow
                } else {
                    Effect::None
                }
            }
            (Self::Dropped { .. }, Event::Flush) => Effect::None,
            (state, _) => {
                *self = state;
                Effect::None
            }
        }
    }

    fn held(&self) -> bool {
        matches!(self, Self::Pressed { .. } | Self::Dragging { .. })
    }
}

pub(crate) static DOCK: Slot<Grid> = Slot::new();
pub(super) static DOCK_DRAG: Slot<DockDrag> = Slot::new();
pub(super) static DOCK_LIVE: Slot<DockLive> = Slot::new();

/// The last laid-out main-area rect in window points, read by drag hit-testing without
/// subscribing the shell to layout reports, the session the route last showed, the threads whose
/// messages were requested, and the version of the docked threads last drawn.
#[derive(Default)]
pub(crate) struct DockLive {
    pub(super) main: StdCell<[f32; 4]>,
    active: RefCell<Option<ThreadRef>>,
    requested: RefCell<Vec<ThreadRef>>,
    version: StdCell<Option<u64>>,
    /// A card pressed where the press carries no `Tx`; the next poll opens its thread.
    pressed: RefCell<Option<ThreadRef>>,
    /// Whether the split's shared side strip was last synced with the grid.
    split_strip: StdCell<bool>,
}

pub(super) fn can_dock(s: &App) -> bool {
    crate::session::meta::flags::any_server_flag(s, "second_thread_dock")
        && !s.narrow()
        && !s.settings_open()
        && matches!(*s.route, Route::Session { .. })
}

pub(super) fn is_active_server(s: &App, server: &ServerKey) -> bool {
    crate::servers::runtime::same_peer_key(crate::servers::runtime::active(s), server)
}

/// The ids of the docked sessions on `server`.
pub(crate) fn docked_ids_for<'a>(s: &'a App, server: &'a ServerKey) -> impl Iterator<Item = &'a str> {
    s.kernel
        .slots
        .try_untracked(&DOCK)
        .into_iter()
        .flat_map(Grid::threads)
        .filter(|thread| crate::servers::runtime::same_peer_key(&thread.server, server))
        .map(|thread| thread.id.as_str())
}

/// Whether session `id` is docked with its server the active checkout.
pub(crate) fn is_docked_on_active(s: &App, id: &str) -> bool {
    docked_ids_for(s, crate::servers::runtime::active(s)).any(|docked| docked == id)
}

/// Sessions this window shows on `server`: sibling windows' visible sessions plus the ones docked
/// from that server.
pub(crate) fn shown_on_server(s: &App, win_id: &str, server: &ServerKey) -> Vec<String> {
    let mut shown = crate::windows::other_windows_shown(win_id, server);
    for id in docked_ids_for(s, server) {
        if !shown.iter().any(|existing| existing == id) {
            shown.push(id.to_owned());
        }
    }
    shown
}

/// Whether the grid is split, so every visible thread shares one side panel strip.
pub(crate) fn split_strip(s: &App) -> bool {
    s.kernel.slots.try_untracked(&DOCK).is_some_and(|grid| grid.is_split())
}

/// Whether `sid` is a thread the split grid shows, or a child sharing its root's strip.
pub(crate) fn grid_shows(s: &App, sid: &str) -> bool {
    let Some(grid) = s.kernel.slots.try_untracked(&DOCK) else { return false };
    if !grid.is_split() {
        return false;
    }
    let root = s.panel_root(sid);
    let active = match &*rune::Tracked::untracked(&s.route) {
        Route::Session { id, .. } => Some(id.as_str()),
        _ => None,
    };
    if active.is_some_and(|active| s.panel_root(active) == root) {
        return true;
    }
    grid.threads()
        .any(|thread| thread.id.as_str() == sid || s.panel_root(&thread.id) == root)
}

pub(super) fn routed(s: &App) -> Option<ThreadRef> {
    match &*s.route {
        Route::Session { server, id } => Some(ThreadRef::new(server.clone(), id)),
        _ => None,
    }
}

/// Whether `thread` still has something to show: not archived, not deleted.
fn alive(s: &App, thread: &ThreadRef) -> bool {
    !is_active_server(s, &thread.server)
        || !(crate::session_state::is_missing(s, &thread.id)
            || s.session_untracked(&thread.id).is_some_and(|info| info.archived().is_some()))
}

/// The session the route showed before this one, unless the user closed its tab to leave it.
fn left(s: &App) -> Option<ThreadRef> {
    let thread = s.kernel.slots.untracked(&DOCK_LIVE).active.borrow().clone()?;
    let closed = !rune::Tracked::untracked(&s.tabs).iter().any(|tab| tab.is(&thread.server, &thread.id))
        && rune::Tracked::untracked(&s.gestures.closed)
            .entries()
            .any(|entry| entry.tab.is(&thread.server, &thread.id));
    (!closed && alive(s, &thread)).then_some(thread)
}

/// The grid with the routed session focused, whichever frame the poll last ran in.
fn followed(s: &App, grid: &Grid) -> Grid {
    match routed(s) {
        Some(active) => grid.follow(&active, left(s).as_ref()),
        None => grid.clone(),
    }
}

/// The split to show now, if any: hidden on narrow windows, in Settings and outside a session.
pub(super) fn current(s: &App) -> Option<Grid> {
    if !can_dock(s) {
        return None;
    }
    let grid = s.kernel.slots.get(&DOCK);
    grid.is_split().then(|| followed(s, grid)).filter(Grid::is_split)
}

fn main_w(s: &App) -> Option<f32> {
    let laid = s.kernel.slots.untracked(&DOCK_LIVE).main.get()[2];
    if laid.is_finite() && laid > 0.0 {
        return Some(laid);
    }
    let window_w = s.layout.narrow.width();
    (window_w.is_finite() && window_w > 0.0).then(|| window_w - s.sidebar_shown_w() - 16.0)
}

/// Timeline column available to every card while the main area is split: the card minus the
/// timeline's own side padding, so conversations wrap inside their narrowed cards instead of
/// clipping at the right edge.
pub(crate) fn split_content_width(s: &App) -> Option<f32> {
    let card_w = current(s)?.card_w(main_w(s)?);
    (card_w > 0.0).then(|| (card_w - session_view::style::sides()).max(240.0))
}

pub(super) fn note_main(s: &App, rect: [f32; 4]) -> bool {
    if !rect.iter().all(|v| v.is_finite()) {
        return false;
    }
    let previous = s.kernel.slots.untracked(&DOCK_LIVE).main.replace(rect);
    width_changed(previous, rect)
}

fn width_changed(previous: [f32; 4], rect: [f32; 4]) -> bool {
    (previous[2] - rect[2]).abs() > 0.5
}

/// Whether a drag was just let go, this frame or the last.
pub(crate) fn dropped(s: &App) -> bool {
    matches!(s.kernel.slots.untracked(&DOCK_DRAG), DockDrag::Dropped { .. })
}

/// Whether a thread is held by the pointer, for a list that has a new order to show. A row that
/// moves takes a new key, which would end the drag holding it, so the list keeps its order. It
/// subscribes the caller to the drag, so the list catches up once the thread is let go.
pub(crate) fn holds_rows(s: &App) -> bool {
    s.kernel.slots.get(&DOCK_DRAG).held()
}

pub(crate) fn take_press(s: &mut App, uid: &str) -> bool {
    if matches!(s.kernel.slots.untracked(&DOCK_DRAG), DockDrag::Idle) {
        return false;
    }
    matches!(s.kernel.slots.get_mut(&DOCK_DRAG).step(Event::Press { uid }), Effect::Swallow)
}

/// Wires the dock drag onto a sidebar row or a docked card's header.
pub(crate) fn attach_row(row_el: El, uid: &str, server: &ServerKey, id: &str) -> El {
    let uid = uid.to_owned();
    let thread = ThreadRef::new(server.clone(), id);
    row_el.on_drag(move |s: &mut App, d: &mut Drag, tx: &mut Tx| on_row_drag(s, &uid, &thread, d, tx))
}

fn reset_drag(s: &mut App) {
    if !matches!(s.kernel.slots.untracked(&DOCK_DRAG), DockDrag::Idle) {
        *s.kernel.slots.get_mut(&DOCK_DRAG) = DockDrag::Idle;
    }
}

/// The dragged thread as the grid knows it: the routed session is the focused card.
pub(super) fn cell_of(s: &App, thread: &ThreadRef) -> Cell {
    if routed(s).as_ref() == Some(thread) {
        Cell::Focused
    } else {
        Cell::Thread(thread.clone())
    }
}

/// Whether the drag is over a place to dock, for a pinned row that also reorders by drag.
pub(crate) fn over_target(s: &App) -> bool {
    matches!(s.kernel.slots.untracked(&DOCK_DRAG), DockDrag::Dragging { spot: Some(_), .. })
}

pub(crate) fn on_row_drag(s: &mut App, uid: &str, thread: &ThreadRef, d: &mut Drag, tx: &mut Tx) {
    if tx.button() != rune::PointerButton::Primary {
        return;
    }
    let effect = match d.phase {
        Phase::Down => {
            let mods = tx.mods();
            let alone = routed(s).as_ref() == Some(thread) && current(s).is_none();
            if d.touch() || mods.cmd || mods.shift || alone || !can_dock(s) {
                reset_drag(s);
                return;
            }
            s.kernel.slots.get_mut(&DOCK_DRAG).step(Event::Down { uid, thread: thread.clone() })
        }
        Phase::Move => {
            let main = s.kernel.slots.untracked(&DOCK_LIVE).main.get();
            // The cards and the pins that draw the drag mirror in right-to-left; the pointer doesn't.
            let x = match crate::view::ui_direction() {
                rune::Direction::Rtl => main[0] * 2.0 + main[2] - d.window[0],
                _ => d.window[0],
            };
            let y = d.window[1];
            let grid = followed(s, s.kernel.slots.untracked(&DOCK));
            let spot = can_dock(s).then(|| grid.spot_at(&cell_of(s, thread), main, x, y)).flatten();
            s.kernel.slots.get_mut(&DOCK_DRAG).step(Event::Move { dx: d.dx, dy: d.dy, x, y, spot })
        }
        Phase::Up => s.kernel.slots.get_mut(&DOCK_DRAG).step(Event::Up { cancelled: d.cancelled() }),
    };
    match effect {
        Effect::None | Effect::Swallow => {}
        Effect::Redraw => {
            tx.animated();
            let grabbing = matches!(s.kernel.slots.untracked(&DOCK_DRAG), DockDrag::Dragging { .. });
            tx.set_cursor(grabbing.then_some(Cursor::Grabbing));
        }
        Effect::Dock { thread, spot } => {
            tx.set_cursor(None);
            dock(s, &thread, spot, tx);
        }
    }
    if matches!(s.kernel.slots.untracked(&DOCK_DRAG), DockDrag::Dropped { .. }) {
        // Wake the next poll tick to flush `Dropped` after any same-frame trailing press had its
        // chance to swallow it (same contract as `pin_drag`)
        tx.wake_after(Duration::ZERO);
    }
}

fn dock(s: &mut App, thread: &ThreadRef, spot: Spot, tx: &mut Tx) {
    tx.animated();
    let dragged = cell_of(s, thread);
    let grid = followed(s, s.kernel.slots.untracked(&DOCK));
    if grid.opens_in_focus(&dragged, spot) {
        focus(s, thread, tx);
        return;
    }
    *s.kernel.slots.get_mut(&DOCK) = grid.place(&dragged, spot);
    request_docked(s);
}

/// Opens `thread` where the focus is, or moves the focus to the card that already shows it.
pub(super) fn focus(s: &mut App, thread: &ThreadRef, tx: &mut Tx) {
    use crate::session_menu::SessionMenuHost as _;
    s.open_session(&thread.server, &thread.id, tx);
}

/// The docked card key a timeline action belongs to, or `None` for the routed card. Keyboard
/// actions follow the focused element; pointer actions follow the hovered card.
pub(crate) fn docked_origin(by_keys: bool, docked_keys: &[String], within: impl Fn(&str) -> bool, hovered: impl Fn(&str) -> bool) -> Option<String> {
    if by_keys {
        return docked_keys.iter().find(|key| within(key)).cloned();
    }
    docked_keys.iter().find(|key| hovered(key)).cloned()
}

/// Focuses the docked card a timeline action came from. Timeline actions that carry no session act
/// on the routed one, so they call this first.
pub(crate) fn focus_hovered(s: &mut App, tx: &mut Tx) {
    let docked: Vec<(String, ThreadRef)> = current(s)
        .into_iter()
        .flat_map(|grid| grid.threads().cloned().collect::<Vec<_>>())
        .map(|thread| (super::card_uid(&thread), thread))
        .collect();
    let keys: Vec<String> = docked.iter().map(|(key, _)| key.clone()).collect();
    let origin = docked_origin(tx.by_keys(), &keys, |key| tx.focus_within(key), |key| tx.is_hovered(key));
    let Some((_, thread)) = origin.and_then(|origin| docked.into_iter().find(|(key, _)| *key == origin)) else { return };
    focus(s, &thread, tx);
}

pub(super) fn focus_later(s: &App, thread: &ThreadRef) {
    s.kernel.slots.untracked(&DOCK_LIVE).pressed.replace(Some(thread.clone()));
}

pub(super) fn close(s: &mut App, thread: &ThreadRef, tx: &mut Tx) {
    let next = s.kernel.slots.untracked(&DOCK).without(&Cell::Thread(thread.clone()));
    *s.kernel.slots.get_mut(&DOCK) = next;
    tx.animated();
}

/// Closes the focused card and moves the focus to the first of the others.
pub(super) fn close_focused(s: &mut App, tx: &mut Tx) {
    let grid = followed(s, s.kernel.slots.untracked(&DOCK));
    let Some(next) = grid.threads().next().cloned() else { return };
    *s.kernel.slots.get_mut(&DOCK) = grid.follow(&next, None);
    tx.animated();
    focus(s, &next, tx);
}

/// Asks for the messages of docked threads that aren't loaded, once per thread while it's docked.
fn request_docked(s: &App) {
    let docked: Vec<ThreadRef> = s.kernel.slots.untracked(&DOCK).threads().cloned().collect();
    let live = s.kernel.slots.untracked(&DOCK_LIVE);
    let before = live.requested.replace(docked.clone());
    for thread in docked.iter().filter(|thread| !before.contains(thread)) {
        ensure_loaded(s, thread);
    }
}

fn ensure_loaded(s: &App, thread: &ThreadRef) {
    if is_active_server(s, &thread.server) {
        if rune::Tracked::untracked(&s.transcripts).contains_key(&thread.id)
            || s.session_untracked(&thread.id).is_none()
        {
            return;
        }
        s.reload_session(&thread.id);
        return;
    }
    s.checkout.with_parked_home_data(&thread.server, |_, sessions, transcripts, pages| {
        if transcripts.contains_key(&thread.id) {
            return;
        }
        let Some(info) = sessions.iter().find(|info| info.id == thread.id) else {
            return;
        };
        let updated = info.updated.max(info.busy.unwrap_or(0)).max(info.idle.unwrap_or(0));
        pages.request_resident(crate::session_pages::Key { id: thread.id.clone(), updated });
    });
}

/// Changes whenever a docked card would draw differently, as nothing else redraws the shell for a
/// session it isn't routed to.
fn docked_version(s: &App, grid: &Grid) -> u64 {
    use std::hash::{Hash, Hasher};
    let mut h = rustc_hash::FxHasher::default();
    for thread in grid.threads() {
        if !is_active_server(s, &thread.server) {
            s.checkout.parked_preview_stamp(&thread.server).hash(&mut h);
            continue;
        }
        (
            rune::Tracked::version(&s.projects),
            rune::Tracked::version(&s.sessions),
            s.own_transcript_version(&thread.id),
            crate::view::session::stamps::timeline_fx_stamp(s, &thread.id),
            crate::session::media::version(s, &thread.id),
        )
            .hash(&mut h);
    }
    h.finish()
}

/// Shares the side strip while the grid is split and gives it back when the split ends.
fn sync_split_strip(s: &mut App, changed: &mut bool) {
    let split = s.kernel.slots.untracked(&DOCK).is_split();
    let was_split = s.kernel.slots.untracked(&DOCK_LIVE).split_strip.replace(split);
    if split == was_split {
        return;
    }
    if split {
        crate::panels::share_side_strip(s);
    } else {
        crate::panels::unshare_side_strip(s);
    }
    *changed = true;
}

pub(crate) fn poll(s: &mut App, tx: &mut Tx) -> bool {
    let mut changed = false;
    sync_split_strip(s, &mut changed);
    let pressed = s.kernel.slots.untracked(&DOCK_LIVE).pressed.take();
    if let Some(thread) = pressed {
        focus(s, &thread, tx);
        changed = true;
    }
    if matches!(s.kernel.slots.untracked(&DOCK_DRAG), DockDrag::Dropped { .. }) {
        s.kernel.slots.get_mut(&DOCK_DRAG).step(Event::Flush);
        changed = true;
    }
    if s.kernel.slots.untracked(&DOCK).is_split() {
        let mut next = followed(s, s.kernel.slots.untracked(&DOCK));
        let gone: Vec<ThreadRef> = next.threads().filter(|thread| !alive(s, thread)).cloned().collect();
        for thread in gone {
            next = next.without(&Cell::Thread(thread));
        }
        if next != *s.kernel.slots.untracked(&DOCK) {
            *s.kernel.slots.get_mut(&DOCK) = next;
            changed = true;
        }
    }
    sync_split_strip(s, &mut changed);
    if let Some(active) = routed(s) {
        let live = s.kernel.slots.untracked(&DOCK_LIVE);
        if live.active.borrow().as_ref() != Some(&active) {
            live.active.replace(Some(active));
        }
    }
    request_docked(s);
    let grid = s.kernel.slots.untracked(&DOCK);
    let version = grid.is_split().then(|| docked_version(s, grid));
    changed | (s.kernel.slots.untracked(&DOCK_LIVE).version.replace(version) != version)
}

/// Holds a drag in flight at window point `(x, y)` over `spot`, for storybook scenes.
pub(crate) fn scene_drag(s: &mut App, thread: ThreadRef, spot: Spot, x: f32, y: f32) {
    *s.kernel.slots.get_mut(&DOCK_DRAG) = DockDrag::Dragging { uid: String::new(), thread, x, y, spot: Some(spot) };
}

pub(crate) struct SecondThreadFeature;

impl Feature<App> for SecondThreadFeature {
    fn id(&self) -> &'static str {
        "feature.second_thread"
    }

    fn register(&self, builder: &mut KernelBuilder<App>) {
        builder.register_slot(&DOCK);
        builder.register_slot(&DOCK_DRAG);
        builder.register_slot(&DOCK_LIVE);
        builder.schedule(crate::tick::stage::REACT_SHELL, "second_thread.poll", |s, _now, tx| poll(s, tx));
    }
}

#[cfg(test)]
mod tests {
    use super::super::grid::Edge;
    use super::*;

    const RIGHT: Spot = Spot { column: 0, row: 0, edge: Edge::Right };

    fn thread(id: &str) -> ThreadRef {
        ThreadRef::new(ServerKey::new("http://127.0.0.1:4096"), id)
    }

    fn lifted(spot: Option<Spot>) -> DockDrag {
        let mut drag = DockDrag::Idle;
        drag.step(Event::Down { uid: "a", thread: thread("ses_b") });
        drag.step(Event::Move { dx: 7.0, dy: 0.0, x: 100.0, y: 300.0, spot });
        drag
    }

    #[test]
    fn drag_waits_for_slop_then_tracks_spot() {
        let mut drag = DockDrag::Idle;
        assert_eq!(drag.step(Event::Down { uid: "a", thread: thread("ses_b") }), Effect::None);
        assert_eq!(drag.step(Event::Move { dx: 3.0, dy: 4.0, x: 100.0, y: 300.0, spot: Some(RIGHT) }), Effect::None);
        assert_eq!(drag, DockDrag::Pressed { uid: "a".into(), thread: thread("ses_b") });
        assert_eq!(drag.step(Event::Move { dx: 7.0, dy: 0.0, x: 100.0, y: 300.0, spot: Some(RIGHT) }), Effect::Redraw);
        assert!(matches!(drag, DockDrag::Dragging { spot: Some(RIGHT), .. }));
        assert_eq!(drag.step(Event::Move { dx: 9.0, dy: 0.0, x: 5.0, y: 300.0, spot: None }), Effect::Redraw);
        assert!(matches!(drag, DockDrag::Dragging { spot: None, .. }));
    }

    #[test]
    fn release_over_target_docks_and_swallows_press() {
        let mut drag = lifted(Some(RIGHT));
        assert_eq!(drag.step(Event::Up { cancelled: false }), Effect::Dock { thread: thread("ses_b"), spot: RIGHT });
        assert_eq!(drag.step(Event::Press { uid: "a" }), Effect::Swallow);
        assert_eq!(drag, DockDrag::Idle);
    }

    #[test]
    fn release_off_target_docks_nothing_and_still_swallows_press() {
        let mut drag = lifted(None);
        assert_eq!(drag.step(Event::Up { cancelled: false }), Effect::Redraw);
        assert_eq!(drag, DockDrag::Dropped { uid: "a".into() });
        assert_eq!(drag.step(Event::Flush), Effect::None);
        assert_eq!(drag, DockDrag::Idle);
    }

    #[test]
    fn rows_are_held_from_press_to_release() {
        let mut drag = DockDrag::Idle;
        assert!(!drag.held());
        drag.step(Event::Down { uid: "a", thread: thread("ses_b") });
        assert!(drag.held());
        drag.step(Event::Move { dx: 7.0, dy: 0.0, x: 100.0, y: 300.0, spot: None });
        assert!(drag.held());
        drag.step(Event::Up { cancelled: false });
        assert!(!drag.held());
    }

    #[test]
    fn cancelled_drag_docks_nothing() {
        let mut drag = lifted(Some(RIGHT));
        assert_eq!(drag.step(Event::Up { cancelled: true }), Effect::Redraw);
        assert_eq!(drag, DockDrag::Idle);
    }

    #[test]
    fn press_without_drag_has_no_effect() {
        let mut drag = DockDrag::Idle;
        drag.step(Event::Down { uid: "a", thread: thread("ses_b") });
        assert_eq!(drag.step(Event::Up { cancelled: false }), Effect::None);
        assert_eq!(drag, DockDrag::Idle);
    }

    #[test]
    fn keyboard_action_ignores_pointer_hovered_card_and_follows_focus() {
        let a = super::super::card_uid(&thread("ses_a"));
        let b = super::super::card_uid(&thread("ses_b"));
        let keys = vec![a.clone(), b.clone()];
        // Pointer rests on b while keyboard acts in a's timeline: follows a, not b.
        assert_eq!(docked_origin(true, &keys, |k| k == a, |_| true), Some(a));
        // Keyboard acts on the routed card's pill while the pointer rests on b: stays on the routed card.
        assert_eq!(docked_origin(true, &keys, |_| false, |_| true), None);
        // Pointer click inside docked card b still focuses b.
        assert_eq!(docked_origin(false, &keys, |_| false, |k| k == b), Some(b));
        // Pointer action outside every docked card stays on the routed card.
        assert_eq!(docked_origin(false, &keys, |_| false, |_| false), None);
    }

    #[test]
    fn width_changes_are_measured_for_split_layout() {
        assert!(width_changed([0.0, 0.0, 0.0, 0.0], [0.0, 0.0, 1010.0, 600.0]));
        assert!(width_changed([0.0, 0.0, 1010.0, 600.0], [0.0, 0.0, 900.0, 600.0]));
        assert!(!width_changed([0.0, 0.0, 1010.0, 600.0], [0.0, 10.0, 1010.0, 590.0]));
    }
}