//! The second-thread dock's state machine, drop geometry, drag wiring and kernel feature.
//!
//! The dock, the drag gesture and the last known main-area rect live in `quati_kernel::StateSlots`
//! (`DOCK`, `DOCK_DRAG`, `DOCK_LIVE`), registered by [`SecondThreadFeature`]. The drop geometry
//! and drag transitions are plain functions ([`drop_target`], [`drop_rect`], [`DockDrag::step`])
//! so they can be tested without a window.

use std::cell::Cell;
use std::time::Duration;

use quati_i18n::t;
use quati_kernel::{Feature, KernelBuilder, Slot};
use quati_kit::servers::ServerKey;
use rune::{Cursor, Drag, El, Phase, Tx};

use crate::App;
use crate::Route;

/// Gap between the two cards when split.
pub(super) const DOCK_GAP: f32 = 8.0;
/// Pointer travel (window points) before a press becomes a drag, as in the prototype and `pin_drag`.
pub(super) const DRAG_SLOP: f32 = 6.0;

/// A thread on a server, independent of which pane shows it.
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

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Side {
    Left,
    Right,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) enum Dock {
    #[default]
    Closed,
    Docked { thread: ThreadRef, side: Side },
}

/// Where a dragged thread would land if released now.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum DropSpot {
    Left,
    Right,
    ReplaceMain,
    ReplaceDock,
}

impl DropSpot {
    pub(super) fn label(self) -> &'static str {
        match self {
            Self::Left => t!("rune.secondThread.dockLeft"),
            Self::Right => t!("rune.secondThread.dockRight"),
            Self::ReplaceMain | Self::ReplaceDock => t!("rune.secondThread.replace"),
        }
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
    Dragging { uid: String, thread: ThreadRef, x: f32, y: f32, spot: Option<DropSpot> },
    Dropped { uid: String },
}

pub(crate) enum Event<'a> {
    Down { uid: &'a str, thread: ThreadRef },
    Move { dx: f32, dy: f32, x: f32, y: f32, main: [f32; 4], dock: &'a Dock },
    Up { cancelled: bool },
    Press { uid: &'a str },
    Flush,
}

#[derive(Debug, PartialEq)]
pub(crate) enum Effect {
    None,
    Redraw,
    Dock { thread: ThreadRef, spot: DropSpot },
    Swallow,
}

impl DockDrag {
    pub(crate) fn step(&mut self, event: Event<'_>) -> Effect {
        match (std::mem::take(self), event) {
            (_, Event::Down { uid, thread }) => {
                *self = Self::Pressed { uid: uid.to_owned(), thread };
                Effect::None
            }
            (Self::Pressed { uid, thread }, Event::Move { dx, dy, x, y, main, dock }) => {
                let lifted = [dx, dy, x, y].iter().all(|v| v.is_finite()) && dx.hypot(dy) >= DRAG_SLOP;
                if !lifted {
                    *self = Self::Pressed { uid, thread };
                    return Effect::None;
                }
                let spot = drop_target(dock, main, x, y);
                *self = Self::Dragging { uid, thread, x, y, spot };
                Effect::Redraw
            }
            (Self::Dragging { uid, thread, x: ox, y: oy, spot: old }, Event::Move { x, y, main, dock, .. }) => {
                if !x.is_finite() || !y.is_finite() {
                    *self = Self::Dragging { uid, thread, x: ox, y: oy, spot: old };
                    return Effect::None;
                }
                let spot = drop_target(dock, main, x, y);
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
}

/// Where a pointer at `(x, y)` lands over the main area `main = [x, y, w, h]` (window points).
///
/// With the dock closed the main card splits in two halves; with the dock open each existing card
/// is a replace target, so the user can swap either thread.
pub(crate) fn drop_target(dock: &Dock, main: [f32; 4], x: f32, y: f32) -> Option<DropSpot> {
    let [mx, my, mw, mh] = main;
    if !(mw > 0.0 && mh > 0.0) || !x.is_finite() || !y.is_finite() {
        return None;
    }
    if x < mx || x > mx + mw || y < my || y > my + mh {
        return None;
    }
    match dock {
        Dock::Closed => Some(if x < mx + mw * 0.5 {
            DropSpot::Left
        } else {
            DropSpot::Right
        }),
        Dock::Docked { side, .. } => {
            let split = mx + ((mw - DOCK_GAP) * 0.5) + DOCK_GAP * 0.5;
            let on_left_half = x < split;
            match (side, on_left_half) {
                (Side::Left, true) | (Side::Right, false) => Some(DropSpot::ReplaceDock),
                (Side::Left, false) | (Side::Right, true) => Some(DropSpot::ReplaceMain),
            }
        }
    }
}

/// The card rect a [`DropSpot`] highlights, in window points.
pub(crate) fn drop_rect(dock: &Dock, spot: DropSpot, main: [f32; 4]) -> Option<[f32; 4]> {
    let [mx, my, mw, mh] = main;
    if !(mw > 0.0 && mh > 0.0) {
        return None;
    }
    let half = ((mw - DOCK_GAP) * 0.5).max(0.0);
    match spot {
        DropSpot::Left => Some([mx, my, half, mh]),
        DropSpot::Right => Some([mx + mw - half, my, half, mh]),
        DropSpot::ReplaceMain => match dock {
            Dock::Closed => Some(main),
            Dock::Docked { side: Side::Left, .. } => Some([mx + mw - half, my, half, mh]),
            Dock::Docked { side: Side::Right, .. } => Some([mx, my, half, mh]),
        },
        DropSpot::ReplaceDock => match dock {
            Dock::Closed => Some(main),
            Dock::Docked { side: Side::Left, .. } => Some([mx, my, half, mh]),
            Dock::Docked { side: Side::Right, .. } => Some([mx + mw - half, my, half, mh]),
        },
    }
}

pub(crate) static DOCK: Slot<Dock> = Slot::new();
pub(super) static DOCK_DRAG: Slot<DockDrag> = Slot::new();
pub(super) static DOCK_LIVE: Slot<DockLive> = Slot::new();

/// The last laid-out main-area rect in window points, read by drag hit-testing without
/// subscribing the shell to layout reports, plus the docked transcript version last drawn so
/// new messages in the docked thread refresh the preview.
#[derive(Default)]
pub(crate) struct DockLive {
    pub(super) main: Cell<[f32; 4]>,
    version: Cell<Option<u64>>,
}

pub(super) fn can_dock(s: &App) -> bool {
    !s.narrow() && !s.settings_open() && matches!(*s.route, Route::Session { .. })
}

/// The dock panel to show now, if any: hidden on narrow windows, in Settings, outside a session
/// route, and while the docked thread is the one already open in the main area.
pub(super) fn current(s: &App) -> Option<Open> {
    if !can_dock(s) {
        return None;
    }
    let Dock::Docked { thread, side } = s.kernel.slots.get(&DOCK) else { return None };
    let open = Open { thread: thread.clone(), side: *side };
    if matches!(&*s.route, Route::Session { server, id } if server == &open.thread.server && id == &open.thread.id) {
        return None;
    }
    Some(open)
}

pub(super) struct Open {
    pub(super) thread: ThreadRef,
    pub(super) side: Side,
}

/// Timeline column available to the main thread while the dock is open: one half of the main
/// area minus the gutter and the timeline's own side padding, so the active conversation wraps
/// inside its narrowed card instead of clipping at its right edge.
pub(crate) fn split_content_width(s: &App) -> Option<f32> {
    current(s)?;
    let live = s.kernel.slots.untracked(&DOCK_LIVE).main.get();
    let area_w = if live[2].is_finite() && live[2] > 0.0 {
        live[2]
    } else {
        let window_w = s.layout.narrow.width();
        if !window_w.is_finite() || window_w <= 0.0 {
            return None;
        }
        window_w - s.sidebar_shown_w() - 16.0
    };
    let card_w = (area_w - DOCK_GAP) * 0.5;
    (card_w > 0.0).then(|| (card_w - session_view::style::sides()).max(240.0))
}

pub(super) fn note_main(s: &App, rect: [f32; 4]) {
    if rect.iter().all(|v| v.is_finite()) {
        s.kernel.slots.untracked(&DOCK_LIVE).main.set(rect);
    }
}

pub(crate) fn take_press(s: &mut App, uid: &str) -> bool {
    if matches!(s.kernel.slots.untracked(&DOCK_DRAG), DockDrag::Idle) {
        return false;
    }
    matches!(s.kernel.slots.get_mut(&DOCK_DRAG).step(Event::Press { uid }), Effect::Swallow)
}

/// Wires the dock drag onto a sidebar row.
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

fn on_row_drag(s: &mut App, uid: &str, thread: &ThreadRef, d: &mut Drag, tx: &mut Tx) {
    if tx.button() != rune::PointerButton::Primary {
        return;
    }
    if d.phase == Phase::Down {
        let mods = tx.mods();
        if d.touch() || mods.cmd || mods.shift || !can_dock(s) {
            reset_drag(s);
            return;
        }
    }
    let effect = match d.phase {
        Phase::Down => s.kernel.slots.get_mut(&DOCK_DRAG).step(Event::Down { uid, thread: thread.clone() }),
        Phase::Move => {
            let main = s.kernel.slots.untracked(&DOCK_LIVE).main.get();
            let dock = s.kernel.slots.untracked(&DOCK).clone();
            s.kernel.slots.get_mut(&DOCK_DRAG).step(Event::Move {
                dx: d.dx,
                dy: d.dy,
                x: d.window[0],
                y: d.window[1],
                main,
                dock: &dock,
            })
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
            tx.animated();
            apply_dock(s, thread, spot, tx);
        }
    }
    if matches!(s.kernel.slots.untracked(&DOCK_DRAG), DockDrag::Dropped { .. }) {
        // Wake the next poll tick to flush `Dropped` after any same-frame trailing press had its
        // chance to swallow it (same contract as `pin_drag`)
        tx.wake_after(Duration::ZERO);
    }
}

fn apply_dock(s: &mut App, thread: ThreadRef, spot: DropSpot, tx: &mut Tx) {
    let active = match &*s.route {
        Route::Session { server, id } => Some(ThreadRef::new(server.clone(), id)),
        _ => None,
    };
    let same_active = active.as_ref().is_some_and(|open| *open == thread);
    match spot {
        DropSpot::Left | DropSpot::Right => {
            if same_active {
                return;
            }
            let side = if spot == DropSpot::Left { Side::Left } else { Side::Right };
            *s.kernel.slots.get_mut(&DOCK) = Dock::Docked { thread, side };
        }
        DropSpot::ReplaceDock => {
            let Dock::Docked { side, .. } = s.kernel.slots.untracked(&DOCK) else { return };
            let side = *side;
            if same_active {
                return;
            }
            *s.kernel.slots.get_mut(&DOCK) = Dock::Docked { thread, side };
        }
        DropSpot::ReplaceMain => {
            if same_active {
                return;
            }
            let docked_side = match s.kernel.slots.untracked(&DOCK) {
                Dock::Docked { thread: docked, side } if *docked == thread => Some(*side),
                _ => None,
            };
            if let Some(side) = docked_side {
                match active {
                    Some(previous) => *s.kernel.slots.get_mut(&DOCK) = Dock::Docked { thread: previous, side },
                    None => *s.kernel.slots.get_mut(&DOCK) = Dock::Closed,
                }
            }
            use crate::session_menu::SessionMenuHost as _;
            s.open_session(&thread.server, &thread.id, tx);
        }
    }
    tx.animated();
}

pub(crate) fn poll(s: &mut App) -> bool {
    let mut changed = false;
    if matches!(s.kernel.slots.untracked(&DOCK_DRAG), DockDrag::Dropped { .. }) {
        s.kernel.slots.get_mut(&DOCK_DRAG).step(Event::Flush);
        changed = true;
    }
    let docked_in_main = match (&*s.route, s.kernel.slots.untracked(&DOCK)) {
        (Route::Session { server, id }, Dock::Docked { thread, .. }) => server == &thread.server && id == &thread.id,
        _ => false,
    };
    if docked_in_main {
        *s.kernel.slots.get_mut(&DOCK) = Dock::Closed;
        changed = true;
    }
    if let Dock::Docked { thread, .. } = s.kernel.slots.untracked(&DOCK) {
        let version = s.own_transcript_version(&thread.id);
        if s.kernel.slots.untracked(&DOCK_LIVE).version.replace(Some(version)) != Some(version) {
            changed = true;
        }
    }
    changed
}

/// Holds a drag in flight at window point `(x, y)` over `spot`, for storybook scenes.
pub(crate) fn scene_drag(s: &mut App, thread: ThreadRef, spot: DropSpot, x: f32, y: f32) {
    *s.kernel.slots.get_mut(&DOCK_DRAG) = DockDrag::Dragging { uid: String::new(), thread, x, y, spot: Some(spot) };
}

pub(super) fn close(s: &mut App, tx: &mut Tx) {
    *s.kernel.slots.get_mut(&DOCK) = Dock::Closed;
    tx.animated();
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
        builder.schedule(crate::tick::stage::REACT_SHELL, "second_thread.poll", |s, _now, _tx| poll(s));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn thread(id: &str) -> ThreadRef {
        ThreadRef::new(ServerKey::new("http://127.0.0.1:4096"), id)
    }

    const MAIN: [f32; 4] = [10.0, 20.0, 1010.0, 600.0];

    #[test]
    fn closed_dock_splits_main_in_half() {
        assert_eq!(drop_target(&Dock::Closed, MAIN, 100.0, 300.0), Some(DropSpot::Left));
        assert_eq!(drop_target(&Dock::Closed, MAIN, 1000.0, 300.0), Some(DropSpot::Right));
        assert_eq!(drop_target(&Dock::Closed, MAIN, 9.0, 300.0), None);
        assert_eq!(drop_target(&Dock::Closed, MAIN, 500.0, 1000.0), None);
        assert_eq!(drop_target(&Dock::Closed, [0.0; 4], 100.0, 300.0), None);
        assert_eq!(drop_rect(&Dock::Closed, DropSpot::Left, MAIN), Some([10.0, 20.0, 501.0, 600.0]));
        assert_eq!(drop_rect(&Dock::Closed, DropSpot::Right, MAIN), Some([519.0, 20.0, 501.0, 600.0]));
    }

    #[test]
    fn open_dock_maps_halves_to_replace_targets() {
        let right = Dock::Docked { thread: thread("ses_b"), side: Side::Right };
        assert_eq!(drop_target(&right, MAIN, 200.0, 300.0), Some(DropSpot::ReplaceMain));
        assert_eq!(drop_target(&right, MAIN, 800.0, 300.0), Some(DropSpot::ReplaceDock));
        assert_eq!(drop_rect(&right, DropSpot::ReplaceMain, MAIN), Some([10.0, 20.0, 501.0, 600.0]));
        assert_eq!(drop_rect(&right, DropSpot::ReplaceDock, MAIN), Some([519.0, 20.0, 501.0, 600.0]));

        let left = Dock::Docked { thread: thread("ses_b"), side: Side::Left };
        assert_eq!(drop_target(&left, MAIN, 200.0, 300.0), Some(DropSpot::ReplaceDock));
        assert_eq!(drop_target(&left, MAIN, 800.0, 300.0), Some(DropSpot::ReplaceMain));
        assert_eq!(drop_rect(&left, DropSpot::ReplaceMain, MAIN), Some([519.0, 20.0, 501.0, 600.0]));
        assert_eq!(drop_rect(&left, DropSpot::ReplaceDock, MAIN), Some([10.0, 20.0, 501.0, 600.0]));
    }

    #[test]
    fn drag_waits_for_slop_then_tracks_spot() {
        let mut drag = DockDrag::Idle;
        assert_eq!(drag.step(Event::Down { uid: "a", thread: thread("ses_b") }), Effect::None);
        let dock = Dock::Closed;
        assert_eq!(
            drag.step(Event::Move { dx: 3.0, dy: 4.0, x: 100.0, y: 300.0, main: MAIN, dock: &dock }),
            Effect::None
        );
        assert_eq!(drag, DockDrag::Pressed { uid: "a".into(), thread: thread("ses_b") });
        assert_eq!(
            drag.step(Event::Move { dx: 7.0, dy: 0.0, x: 100.0, y: 300.0, main: MAIN, dock: &dock }),
            Effect::Redraw
        );
        assert_eq!(
            drag,
            DockDrag::Dragging { uid: "a".into(), thread: thread("ses_b"), x: 100.0, y: 300.0, spot: Some(DropSpot::Left) }
        );
        assert_eq!(
            drag.step(Event::Move { dx: 900.0, dy: 0.0, x: 900.0, y: 300.0, main: MAIN, dock: &dock }),
            Effect::Redraw
        );
        assert!(matches!(drag, DockDrag::Dragging { spot: Some(DropSpot::Right), .. }));
        assert_eq!(
            drag.step(Event::Move { dx: 100.0, dy: 0.0, x: 100.0, y: 300.0, main: [0.0; 4], dock: &dock }),
            Effect::Redraw
        );
        assert!(matches!(drag, DockDrag::Dragging { spot: None, .. }));
    }

    #[test]
    fn release_over_target_emits_dock_and_swallows_press() {
        let mut drag = DockDrag::Idle;
        let dock = Dock::Closed;
        drag.step(Event::Down { uid: "a", thread: thread("ses_b") });
        drag.step(Event::Move { dx: 7.0, dy: 0.0, x: 100.0, y: 300.0, main: MAIN, dock: &dock });
        assert_eq!(
            drag.step(Event::Up { cancelled: false }),
            Effect::Dock { thread: thread("ses_b"), spot: DropSpot::Left }
        );
        assert_eq!(drag, DockDrag::Dropped { uid: "a".into() });
        assert_eq!(drag.step(Event::Press { uid: "a" }), Effect::Swallow);
        assert_eq!(drag, DockDrag::Idle);
    }

    #[test]
    fn release_off_target_emits_no_dock_and_still_swallows_press() {
        let mut drag = DockDrag::Idle;
        let dock = Dock::Closed;
        drag.step(Event::Down { uid: "a", thread: thread("ses_b") });
        drag.step(Event::Move { dx: 7.0, dy: 0.0, x: 5.0, y: 300.0, main: MAIN, dock: &dock });
        assert_eq!(drag.step(Event::Up { cancelled: false }), Effect::Redraw);
        assert_eq!(drag, DockDrag::Dropped { uid: "a".into() });
        assert_eq!(drag.step(Event::Flush), Effect::None);
        assert_eq!(drag, DockDrag::Idle);
    }

    #[test]
    fn cancelled_drag_emits_no_dock() {
        let mut drag = DockDrag::Idle;
        let dock = Dock::Closed;
        drag.step(Event::Down { uid: "a", thread: thread("ses_b") });
        drag.step(Event::Move { dx: 7.0, dy: 0.0, x: 100.0, y: 300.0, main: MAIN, dock: &dock });
        assert_eq!(drag.step(Event::Up { cancelled: true }), Effect::Redraw);
        assert_eq!(drag, DockDrag::Idle);
    }

    #[test]
    fn press_without_drag_has_no_effect() {
        let mut drag = DockDrag::Idle;
        assert_eq!(drag.step(Event::Down { uid: "a", thread: thread("ses_b") }), Effect::None);
        assert_eq!(drag.step(Event::Up { cancelled: false }), Effect::None);
        assert_eq!(drag, DockDrag::Idle);
    }

    #[test]
    fn dragging_over_open_dock_targets_replace_spots() {
        let mut drag = DockDrag::Idle;
        let dock = Dock::Docked { thread: thread("ses_c"), side: Side::Right };
        drag.step(Event::Down { uid: "a", thread: thread("ses_b") });
        assert_eq!(
            drag.step(Event::Move { dx: 7.0, dy: 0.0, x: 900.0, y: 300.0, main: MAIN, dock: &dock }),
            Effect::Redraw
        );
        assert_eq!(
            drag.step(Event::Up { cancelled: false }),
            Effect::Dock { thread: thread("ses_b"), spot: DropSpot::ReplaceDock }
        );
    }
}
