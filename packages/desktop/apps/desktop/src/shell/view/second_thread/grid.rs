//! The split's layout: equal-width columns of equal-height cards, and where a dragged thread lands.
//!
//! Exactly one cell is [`Cell::Focused`]: it shows the routed session, with the composer. The
//! others name their thread. Every rule here is a plain function of the grid, so it tests without
//! a window. Columns stay equal because the timeline has one content width per frame
//! (`session_view::style::content_w`), shared by every card.

use super::state::ThreadRef;

/// Gap between two cards.
pub(super) const GAP: f32 = 8.0;
/// A drop never makes a card smaller than this, nor more than `MAX_CARDS` of them.
const MIN_W: f32 = 320.0;
const MIN_H: f32 = 240.0;
const MAX_CARDS: usize = 6;
/// How far into a card, as a share of its size, a drop still means "beside it".
const EDGE: f32 = 0.25;

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Cell {
    Focused,
    Thread(ThreadRef),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Edge {
    Left,
    Right,
    Top,
    Bottom,
    Center,
}

/// Where a dragged thread would land if released now, relative to the card under the pointer.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Spot {
    pub(crate) column: usize,
    pub(crate) row: usize,
    pub(crate) edge: Edge,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Grid {
    columns: Vec<Vec<Cell>>,
}

impl Default for Grid {
    fn default() -> Self {
        Self { columns: vec![vec![Cell::Focused]] }
    }
}

impl Grid {
    pub(super) fn columns(&self) -> &[Vec<Cell>] {
        &self.columns
    }

    fn cells(&self) -> impl Iterator<Item = &Cell> {
        self.columns.iter().flatten()
    }

    pub(super) fn is_split(&self) -> bool {
        self.cells().nth(1).is_some()
    }

    /// The threads beside the focused one, in reading order.
    pub(crate) fn threads(&self) -> impl Iterator<Item = &ThreadRef> {
        self.cells().filter_map(|cell| match cell {
            Cell::Focused => None,
            Cell::Thread(thread) => Some(thread),
        })
    }

    pub(super) fn find(&self, cell: &Cell) -> Option<(usize, usize)> {
        self.columns
            .iter()
            .enumerate()
            .find_map(|(c, rows)| rows.iter().position(|other| other == cell).map(|r| (c, r)))
    }

    pub(super) fn without(&self, cell: &Cell) -> Self {
        Self {
            columns: self
                .columns
                .iter()
                .map(|rows| rows.iter().filter(|other| *other != cell).cloned().collect::<Vec<_>>())
                .filter(|rows| !rows.is_empty())
                .collect(),
        }
    }

    /// The width of every card when the main area is `main_w` wide.
    pub(super) fn card_w(&self, main_w: f32) -> f32 {
        share(main_w, self.columns.len())
    }

    fn rect(&self, column: usize, row: usize, main: [f32; 4]) -> [f32; 4] {
        let [x, y, w, h] = main;
        let (card_w, card_h) = (self.card_w(w), share(h, self.columns[column].len()));
        [x + column as f32 * (card_w + GAP), y + row as f32 * (card_h + GAP), card_w, card_h]
    }

    fn fits(&self, main: [f32; 4]) -> bool {
        self.cells().count() <= MAX_CARDS
            && self.card_w(main[2]) >= MIN_W
            && self.columns.iter().all(|rows| share(main[3], rows.len()) >= MIN_H)
    }

    /// The grid after dropping `dragged` at `spot`: beside the card there, or in its place. A
    /// thread already in the grid moves, and trades places with the card it is dropped onto.
    pub(crate) fn place(&self, dragged: &Cell, spot: Spot) -> Self {
        let target = &self.columns[spot.column][spot.row];
        if target == dragged {
            return self.clone();
        }
        if spot.edge == Edge::Center {
            let from = self.find(dragged);
            let mut next = self.clone();
            match from {
                Some((c, r)) => {
                    next.columns[c][r] = target.clone();
                    next.columns[spot.column][spot.row] = dragged.clone();
                }
                None if *target != Cell::Focused => next.columns[spot.column][spot.row] = dragged.clone(),
                None => {}
            }
            return next;
        }
        let mut next = self.without(dragged);
        let Some((c, r)) = next.find(target) else { return self.clone() };
        match spot.edge {
            Edge::Left => next.columns.insert(c, vec![dragged.clone()]),
            Edge::Right => next.columns.insert(c + 1, vec![dragged.clone()]),
            Edge::Top => next.columns[c].insert(r, dragged.clone()),
            Edge::Bottom => next.columns[c].insert(r + 1, dragged.clone()),
            Edge::Center => {}
        }
        next
    }

    /// Whether the drop opens a new thread in the focused card, which [`Self::place`] leaves be.
    pub(super) fn opens_in_focus(&self, dragged: &Cell, spot: Spot) -> bool {
        spot.edge == Edge::Center
            && self.columns[spot.column][spot.row] == Cell::Focused
            && self.find(dragged).is_none()
    }

    /// The spot for `dragged` with the pointer at `(x, y)` over the main area, or `None` when
    /// letting go there would change nothing. A side without room for another card counts as the
    /// card itself; a lone card always splits toward the nearer half while there is room.
    pub(super) fn spot_at(&self, dragged: &Cell, main: [f32; 4], x: f32, y: f32) -> Option<Spot> {
        let [mx, my, mw, mh] = main;
        let inside = mw > 0.0 && mh > 0.0 && x >= mx && x <= mx + mw && y >= my && y <= my + mh;
        if !inside {
            return None;
        }
        let column = slot(x - mx, mw, self.columns.len());
        let row = slot(y - my, mh, self.columns[column].len());
        let [cx, cy, cw, ch] = self.rect(column, row, main);
        let (fx, fy) = (((x - cx) / cw).clamp(0.0, 1.0), ((y - cy) / ch).clamp(0.0, 1.0));
        let side = if fx < 0.5 { (Edge::Left, fx) } else { (Edge::Right, 1.0 - fx) };
        let end = if fy < 0.5 { (Edge::Top, fy) } else { (Edge::Bottom, 1.0 - fy) };
        let near = if end.1 < side.1 { end } else { side };
        let edge = match near {
            (edge, depth) if depth <= EDGE => edge,
            _ if !self.is_split() => side.0,
            _ => Edge::Center,
        };
        let spot = Spot { column, row, edge };
        let spot = if self.place(dragged, spot).fits(main) { spot } else { Spot { edge: Edge::Center, ..spot } };
        (self.opens_in_focus(dragged, spot) || self.place(dragged, spot) != *self).then_some(spot)
    }

    /// Every card after dropping `dragged` at `spot`, with where it ends up in window points.
    pub(super) fn plan(&self, dragged: &Cell, spot: Spot, main: [f32; 4]) -> Vec<(Cell, [f32; 4])> {
        let mut next = self.place(dragged, spot);
        if self.opens_in_focus(dragged, spot) {
            next.columns[spot.column][spot.row] = dragged.clone();
        }
        let placed = |(c, rows): (usize, &Vec<Cell>)| {
            rows.iter().enumerate().map(|(r, cell)| (cell.clone(), next.rect(c, r, main))).collect::<Vec<_>>()
        };
        next.columns.iter().enumerate().flat_map(placed).collect()
    }

    /// The grid once `active` is the routed session. Opening a thread that already has a card
    /// moves the focus there, and the session it `left` keeps the card it had. Opening any other
    /// thread shows it in the focused card, which changes nothing here.
    pub(super) fn follow(&self, active: &ThreadRef, left: Option<&ThreadRef>) -> Self {
        let Some((c, r)) = self.find(&Cell::Thread(active.clone())) else { return self.clone() };
        let stays = left
            .filter(|left| *left != active)
            .map(|left| Cell::Thread(left.clone()))
            .filter(|left| self.find(left).is_none());
        let mut next = match (&stays, self.find(&Cell::Focused)) {
            (Some(stays), Some((fc, fr))) => {
                let mut next = self.clone();
                next.columns[fc][fr] = stays.clone();
                next.columns[c][r] = Cell::Focused;
                return next;
            }
            _ => self.without(&Cell::Focused),
        };
        if let Some((c, r)) = next.find(&Cell::Thread(active.clone())) {
            next.columns[c][r] = Cell::Focused;
        }
        next
    }
}

/// One of `n` equal shares of `total`, with a gap between each.
fn share(total: f32, n: usize) -> f32 {
    ((total - GAP * (n as f32 - 1.0)) / n as f32).max(0.0)
}

/// Which of `n` equal shares of `total` holds `at`; a gap belongs to the share before it.
fn slot(at: f32, total: f32, n: usize) -> usize {
    ((at / (share(total, n) + GAP)) as usize).min(n - 1)
}

#[cfg(test)]
#[path = "grid_tests.rs"]
mod tests;