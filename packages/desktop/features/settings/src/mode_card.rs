//! The Threads card of Settings › Preferences' Layout row (`interface-mode.tsx`'s `ModeCheck` style):
//! a 120 pt card whose window previews the sidebar's thread rows and fades into the card's name. Tabs
//! are gone, so it is the only model a person can be on; the card still names and shows it.

use quati_ui::focus::FocusExt;
use quati_ui::palette::{Pal, kit};
use rune::{Color, El, col, el, row, text};

/// The card's name (`navigation-mode-name`): 12 pt, medium (530), the compact line height.
const NAME: rune::TextStyle = rune::TextStyle::new(12.0, 530.0).lh(16.0);
/// The card's width; paired with 2-line centered wrapping so longer localized labels fit.
const CARD_W: f32 = 128.0;
/// The window's height (`height: 56px`); the name starts 14 pt above its foot.
const WINDOW_H: f32 = 56.0;

/// A `CARD_W` `bg-base` card with 8 pt corners and a 1 pt border that takes its room, sizing
/// intrinsically to its preview and label so 1- and 2-line labels never clip. The chosen card has a
/// 2 pt neutral border and a check badge tucked inside its top end corner, so it never reads as the
/// blue keyboard ring or overflows the card frame.
pub(crate) fn card(p: &Pal, key: &'static str, label: &'static str, checked: bool) -> El {
    let k = kit(p);
    let c = &k.c;
    let narrow = crate::rows_wrap();
    let ease = rune::Curve::tween(0.12, rune::Easing::cubic(0.25, 0.1, 0.25, 1.0));
    let name = text(label)
        .font(NAME)
        .color(if checked { c.text_base } else { c.text_muted })
        .group_color(c.text_base)
        .w_full()
        .shrink()
        .min_w(0.0)
        .align(rune::Align::Center)
        .max_lines(2);
    let sketch_px = if narrow { 6.0 } else { 10.0 };
    let name_px = if narrow { 4.0 } else { 8.0 };
    let place = |e: El| e.pin(Some(sketch_px), Some(10.0), Some(sketch_px), None).h(WINDOW_H);
    // `mask-image: linear-gradient(to bottom, #000 45%, transparent calc(100% - 12px))`, as the card's ground laid over the window: fully faded
    // before the name's text starts. Outside the window, whose opacity it must not share.
    let clear = c.bg_base.alpha(0.0);
    let fade = place(el().key("fade")).linear_gradient(
        std::f32::consts::PI,
        [(0.0, clear), (0.45, clear), ((WINDOW_H - 12.0) / WINDOW_H, c.bg_base), (1.0, c.bg_base)],
    );
    // `margin: 10px 10px 0` round the window, less the name's `margin-top: -14px`.
    let sketch_box = el()
        .key("sketch-box")
        .w_full()
        .h(10.0 + WINDOW_H - 14.0)
        .a11y_hidden()
        .child(place(window(p, checked)).opacity(if checked { 1.0 } else { 0.45 }))
        .child(fade);
    // overflow: hidden, here rather than on the card, which would clip its own focus ring.
    // Keep intrinsic auto height on `body` and `name` (no `grow(1.0)`, which sets `flex-basis: 0` and collapses the label row to `pb(8)`).
    let body = col()
        .key("body")
        .w_full()
        .shrink()
        .min_w(0.0)
        .border(1.0, Color::TRANSPARENT)
        .border_layout()
        .clip_rounded(8.0)
        .child(sketch_box)
        .child(row().key("name").w_full().px(name_px).pb(8.0).center().child(name));
    let ring = |key: &'static str, color: Color, w: f32| {
        el().key(key).pin(Some(0.0), Some(0.0), Some(0.0), Some(0.0)).radius(8.0).border(w, color)
    };
    // `:has(input:focus-visible)`: a 2pt `border-focus` outline 2pt out. `cursor: pointer` (`interface-mode.css:23`), which Desktop's cursor
    // reset does not name.
    el().key(key)
        .role("radio")
        .label_static(label)
        .focusable(true)
        .focus_selected(checked)
        .focus_default(p)
        .w(CARD_W)
        .items_stretch()
        .shrink()
        .min_w(0.0)
        .radius(8.0)
        .fill(c.bg_base)
        .cursor(rune::Cursor::Pointer)
        .hover_group()
        .child(body)
        .children((!checked).then(|| ring("border", c.border_muted, 1.0).group_opacity(1.0, 0.0)))
        .children((!checked).then(|| ring("hover-border", c.border_strong, 1.0).group_opacity(0.0, 1.0)))
        .child(ring("checked-border", c.border_strong, 2.0).opacity(if checked { 1.0 } else { 0.0 }).opacity_motion(ease))
        .children(checked.then(|| check_badge(p)))
}

/// `mode-option-check`: the chosen card's 16 pt check tucked inside its top end corner, the accent blue with `text-contrast` inked, in a 2 pt
/// `bg-base` halo so it separates cleanly from the preview without overflowing the card frame.
fn check_badge(p: &Pal) -> El {
    let k = kit(p);
    let c = &k.c;
    el().key("check")
        .pin(None, Some(6.0), Some(6.0), None)
        .size(16.0, 16.0)
        .radius(8.0)
        .center()
        .fill(c.bg_accent)
        .box_shadow(rune::Shadow { spread: 2.0, color: c.bg_base, ..rune::Shadow::default() })
        .a11y_hidden()
        .child(rune::icon(&rune_theme_opencode::icons::CHECK_SMALL, 16.0).color(c.text_contrast))
}

/// `navigation-mode-sketch`: colour gives the structure, the window on `layer-01`, the sidebar on
/// `layer-02`, and the chosen card's accent marks a thread's title.
fn window(p: &Pal, checked: bool) -> El {
    let k = kit(p);
    let c = &k.c;
    let accent = |f: f32| c.bg_accent.alpha(f * c.bg_accent.a);
    let frame = |inner: El| {
        inner
            .key("sketch")
            .corners([5.0, 5.0, 0.0, 0.0])
            .clip_corners([5.0, 5.0, 0.0, 0.0])
            .fill(c.layer_01)
            .box_shadow(Pal::ring_in(c.border_muted))
    };
    // A thread row: project and worktree above the title, branch below it.
    let bar = |w: f32, h: f32, fill: Color| el().w(w).h(h).radius(h * 0.5).fill(fill);
    let row_thread = |lead: bool| {
        col().w_full().gap(2.0).pt(3.0).pb(2.0)
            .child(
                row().h(4.0).w_full().gap(3.0).center_y()
                    .child(el().size(4.0, 4.0).radius(1.0).fill(c.layer_04))
                    .child(bar(14.0, 2.0, c.layer_04))
                    .child(bar(11.0, 2.0, c.layer_04)),
            )
            .child(
                row().h(4.0).w_full().gap(3.0).center_y()
                    .child(bar(38.0, 3.0, if lead && checked { accent(0.9) } else { c.text_faint })),
            )
            .child(
                row().h(4.0).w_full().gap(3.0).center_y()
                    .child(bar(20.0, 2.0, c.layer_04)),
            )
    };
    let threads = (0..2).fold(
        col().key("threads").w_full().h_full().px(5.0).py(4.0).gap(2.0).fill(c.layer_02),
        |l, i| l.child(row_thread(i == 0)),
    );
    frame(row().w_full()).child(threads)
}

/// Shared radiogroup container for layout/navigation mode cards (`gap: 10px`).
/// Wraps cards onto subsequent lines when the row is narrower than their combined width so cards
/// stay side-by-side at normal widths and stack cleanly at narrow or zoomed widths.
pub(crate) fn group(key: &'static str, label: &'static str) -> El {
    let g = row()
        .key(key)
        .role("radiogroup")
        .label_static(label)
        .focus_group()
        .flex_wrap()
        .items_stretch()
        .gap(10.0)
        .shrink()
        .min_w(0.0);
    if crate::rows_wrap() { g.w_full().justify_end() } else { g }
}
