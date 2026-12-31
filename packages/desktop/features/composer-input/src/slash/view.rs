//! Windowed `/` command popover over the composer, backed by
//! [`quati_ui::popover::composer_popup_with`] so rows read lazily from the shared
//! `Slash::projection` `Rc<[Item]>` without constructing owned rows for offscreen entries.

use std::borrow::Cow;

use quati_ui::popover::{
    ComposerPopupRowRef, ComposerPopupSpec, ComposerPopupStyle, ComposerRowTrailRef,
    composer_popup_with,
};
use rune::{Cx, El, Tx};
use session_view::palette::Pal;

use super::{SlashHost, resolve_matches};
use crate::suggestions::machine::Popover;
use crate::suggestions::popover::{boundary, pick_suggestion, suggest_search};
use crate::suggestions::{SuggestionsHost, suggest_pointed};

fn on_pointed(host: &mut dyn SuggestionsHost, id: &str, tx: &mut Tx) {
    suggest_pointed(host, id, tx);
}

fn on_pick(host: &mut dyn SuggestionsHost, id: &str, tx: &mut Tx) {
    pick_suggestion(host, id, tx);
}

/// The `/` popover over the composer: each command's `/name`, its description, and its keys
/// in words at the end (`editor.tsx:1400-1402`: `keybind.join("+")`, muted), and the skills
/// under a header of their own. A `/` inside the text shows nothing until a skill matches it.
pub fn commands_view<H: SlashHost + SuggestionsHost + 'static>(
    s: &H,
    p: &Pal,
    cx: &Cx<H>,
) -> Option<El> {
    let state = &s.slash_suggest().state;
    let list_state = state.commands()?;
    let query = list_state.query.as_str();
    let active = list_state.active.id();
    let has_search = matches!(state, Popover::CommandMenu(_));
    let width = cx
        .layout_with("composer", |r| {
            if r[2].is_finite() && r[2] > 0.0 {
                r[2].round().to_bits()
            } else {
                0
            }
        })
        .map_or(0.0, f32::from_bits);
    let timeline_h = boundary(cx);
    let (list, matches) = resolve_matches(s, query)?;
    let count = matches.ids.len();
    if count == 0 && state.skills_only() {
        return None;
    }
    let item_at = |idx: usize| &list[matches.ids[idx]];
    let label = quati_i18n::t!("ui.promptInput.commands");
    // The commands menu searches in a field of its own, its placeholder the slash (`editor.tsx:201-211`).
    let search = has_search.then(|| {
        let active_key = active.and_then(|id| {
            (0..count)
                .map(|idx| item_at(idx))
                .find(|item| item.id == id)
                .map(|item| item.row_key.as_str())
        });
        suggest_search::<H>(p, &s.slash_suggest().search, label, "/", active_key)
    });
    let spec = ComposerPopupSpec {
        key: "commands",
        label,
        empty: quati_i18n::t!("ui.promptInput.noMatchingItems"),
        width,
        boundary: timeline_h,
        search,
        section: Some((quati_i18n::t!("settings.extensions.tab.skills").to_owned(), matches.section())),
        style: ComposerPopupStyle::ListSurface,
    };
    Some(composer_popup_with(
        p,
        spec,
        count,
        |idx| active == Some(item_at(idx).id.as_str()),
        |idx| {
            let item = item_at(idx);
            ComposerPopupRowRef {
                id: &item.id,
                key: Cow::Borrowed(&item.row_key),
                label: Cow::Borrowed(&item.label),
                lead: None,
                description: Cow::Borrowed(&item.description),
                trail: ComposerRowTrailRef::Keycaps(&item.keycaps),
            }
        },
        |s: &mut H, id: &str, tx: &mut Tx| on_pointed(s, id, tx),
        |s: &mut H, id: &str, tx: &mut Tx| on_pick(s, id, tx),
    ))
}
