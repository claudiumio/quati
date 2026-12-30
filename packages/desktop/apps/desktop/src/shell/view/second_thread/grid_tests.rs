use quati_kit::servers::ServerKey;

use super::*;

const MAIN: [f32; 4] = [10.0, 20.0, 1208.0, 808.0];

fn thread(id: &str) -> ThreadRef {
    ThreadRef::new(ServerKey::new("http://127.0.0.1:4096"), id)
}

fn cell(id: &str) -> Cell {
    Cell::Thread(thread(id))
}

fn grid(columns: &[&[&str]]) -> Grid {
    let of = |id: &&str| if *id == "*" { Cell::Focused } else { cell(id) };
    Grid { columns: columns.iter().map(|rows| rows.iter().map(of).collect()).collect() }
}

fn spot(column: usize, row: usize, edge: Edge) -> Spot {
    Spot { column, row, edge }
}

fn landing(grid: &Grid, dragged: &Cell, spot: Spot) -> Option<[f32; 4]> {
    grid.plan(dragged, spot, MAIN).into_iter().find(|(cell, _)| cell == dragged).map(|(_, rect)| rect)
}

#[test]
fn a_lone_card_splits_toward_the_nearer_side() {
    let lone = Grid::default();
    let at = |x, y| lone.spot_at(&cell("b"), MAIN, x, y).map(|s| s.edge);
    assert_eq!(at(100.0, 400.0), Some(Edge::Left));
    assert_eq!(at(600.0, 400.0), Some(Edge::Left));
    assert_eq!(at(700.0, 400.0), Some(Edge::Right));
    assert_eq!(at(600.0, 40.0), Some(Edge::Top));
    assert_eq!(at(600.0, 820.0), Some(Edge::Bottom));
    assert_eq!(at(5.0, 400.0), None);
    assert_eq!(lone.spot_at(&cell("b"), [0.0; 4], 0.0, 0.0), None);
    assert_eq!(lone.place(&cell("b"), spot(0, 0, Edge::Right)), grid(&[&["*"], &["b"]]));
}

#[test]
fn threads_pile_up_beside_and_under_the_open_ones() {
    let two = Grid::default().place(&cell("b"), spot(0, 0, Edge::Right));
    let three = two.place(&cell("c"), spot(1, 0, Edge::Bottom));
    assert_eq!(three, grid(&[&["*"], &["b", "c"]]));
    let four = three.place(&cell("d"), spot(0, 0, Edge::Left));
    assert_eq!(four, grid(&[&["d"], &["*"], &["b", "c"]]));
    assert_eq!(four.threads().map(|t| t.id.as_str()).collect::<Vec<_>>(), ["d", "b", "c"]);
}

#[test]
fn dropping_a_docked_thread_moves_it_instead_of_copying_it() {
    let three = grid(&[&["*"], &["b", "c"]]);
    assert_eq!(three.place(&cell("c"), spot(0, 0, Edge::Left)), grid(&[&["c"], &["*"], &["b"]]));
    assert_eq!(three.place(&Cell::Focused, spot(1, 1, Edge::Bottom)), grid(&[&["b", "c", "*"]]));
    assert_eq!(three.place(&cell("c"), spot(0, 0, Edge::Center)), grid(&[&["c"], &["b", "*"]]));
    assert_eq!(three.place(&cell("d"), spot(1, 0, Edge::Center)), grid(&[&["*"], &["d", "c"]]));
}

#[test]
fn a_new_thread_on_the_focused_card_opens_there() {
    let two = grid(&[&["*"], &["b"]]);
    let center = spot(0, 0, Edge::Center);
    assert_eq!(two.spot_at(&cell("c"), MAIN, 310.0, 420.0), Some(center));
    assert!(two.opens_in_focus(&cell("c"), center));
    assert!(!two.opens_in_focus(&cell("b"), center));
    assert_eq!(two.place(&cell("c"), center), two);
    assert_eq!(landing(&two, &cell("c"), center), Some([10.0, 20.0, 600.0, 808.0]));
}

#[test]
fn a_drop_that_changes_nothing_is_not_offered() {
    let two = grid(&[&["*"], &["b"]]);
    assert_eq!(two.spot_at(&cell("b"), MAIN, 900.0, 420.0), None);
    assert_eq!(two.spot_at(&cell("b"), MAIN, 600.0, 420.0), None);
    assert_eq!(Grid::default().spot_at(&Cell::Focused, MAIN, 100.0, 400.0), None);
}

#[test]
fn a_side_without_room_replaces_the_card() {
    let narrow = [0.0, 0.0, 700.0, 400.0];
    let two = grid(&[&["*"], &["b"]]);
    assert_eq!(two.spot_at(&cell("c"), narrow, 690.0, 200.0), Some(spot(1, 0, Edge::Center)));
    assert_eq!(two.spot_at(&cell("c"), narrow, 500.0, 395.0), Some(spot(1, 0, Edge::Center)));
    let full = grid(&[&["*", "b"], &["c", "d"], &["e", "f"]]);
    let huge = [0.0, 0.0, 6000.0, 3000.0];
    assert_eq!(full.spot_at(&cell("g"), huge, 5999.0, 700.0), Some(spot(2, 0, Edge::Center)));
}

#[test]
fn the_highlight_is_where_the_card_lands() {
    let two = grid(&[&["*"], &["b"]]);
    assert_eq!(landing(&two, &cell("c"), spot(1, 0, Edge::Bottom)), Some([618.0, 428.0, 600.0, 400.0]));
    assert_eq!(landing(&Grid::default(), &cell("b"), spot(0, 0, Edge::Left)), Some([10.0, 20.0, 600.0, 808.0]));
}

#[test]
fn the_plan_shows_where_every_other_card_goes() {
    let two = grid(&[&["*"], &["b"]]);
    let (left, right) = ([10.0, 20.0, 600.0, 808.0], [618.0, 20.0, 600.0, 808.0]);
    let center = spot(0, 0, Edge::Center);
    assert_eq!(two.plan(&cell("b"), center, MAIN), [(cell("b"), left), (Cell::Focused, right)]);
    assert_eq!(two.plan(&cell("c"), center, MAIN), [(cell("c"), left), (cell("b"), right)]);
    assert_eq!(
        two.plan(&cell("c"), spot(1, 0, Edge::Top), MAIN),
        [(Cell::Focused, left), (cell("c"), [618.0, 20.0, 600.0, 400.0]), (cell("b"), [618.0, 428.0, 600.0, 400.0])]
    );
}

#[test]
fn opening_a_docked_thread_moves_the_focus_and_no_card() {
    let three = grid(&[&["*"], &["b", "c"]]);
    assert_eq!(three.follow(&thread("c"), Some(&thread("a"))), grid(&[&["a"], &["b", "*"]]));
    assert_eq!(three.follow(&thread("z"), Some(&thread("a"))), three);
}

#[test]
fn a_session_that_is_gone_gives_its_card_up() {
    let three = grid(&[&["*"], &["b", "c"]]);
    assert_eq!(three.follow(&thread("c"), None), grid(&[&["b", "*"]]));
    assert_eq!(three.follow(&thread("c"), Some(&thread("b"))), grid(&[&["b", "*"]]));
    assert_eq!(three.without(&cell("b")), grid(&[&["*"], &["c"]]));
}