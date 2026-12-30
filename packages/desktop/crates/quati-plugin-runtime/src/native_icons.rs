//! Desktop's icons the core panels draw that the theme's set doesn't name: the review toolbar's
//! file arrows and its segmented controls' marks (`review-arrow-left`, `review-arrow-right`,
//! `review-unified`, `review-split`, `review-expand-lines`, `review-collapse-lines`,
//! `select-chevron`), and the Quati settings gear (`settings-gear`), under the names plugins pass
//! to `ui.icon` and `ui.segmented`.

use rune::Icon;

static ARROW_LEFT: Icon = Icon {
    name: "review-arrow-left",
    view: 16.0,
    body: r#"<g transform="rotate(270 8 8)"><path d="M8 12.5V3.5M11.5 7L8 3.5L4.5 7" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" fill="none"/></g>"#,
};
static ARROW_RIGHT: Icon = Icon {
    name: "review-arrow-right",
    view: 16.0,
    body: r#"<g transform="rotate(90 8 8)"><path d="M8 12.5V3.5M11.5 7L8 3.5L4.5 7" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" fill="none"/></g>"#,
};
static UNIFIED: Icon = Icon {
    name: "review-unified",
    view: 16.0,
    body: r#"<path d="M4.75 2.25H11.25A3.0 3.0 0 0 1 14.25 5.25V13.75H4.75A3.0 3.0 0 0 1 1.75 10.75V5.25A3.0 3.0 0 0 1 4.75 2.25Z" stroke="currentColor" stroke-width="1.5"/><path d="M4 4.75H12V7.1H4Z" fill="currentColor" fill-opacity="0.45"/><path d="M4 8.9H12V11.25H4Z" fill="currentColor"/>"#,
};
static SPLIT: Icon = Icon {
    name: "review-split",
    view: 16.0,
    body: r#"<path d="M4.75 2.25H11.25A3.0 3.0 0 0 1 14.25 5.25V13.75H4.75A3.0 3.0 0 0 1 1.75 10.75V5.25A3.0 3.0 0 0 1 4.75 2.25Z" stroke="currentColor" stroke-width="1.5"/><path d="M4 4.75H7.1V11.25H4Z" fill="currentColor" fill-opacity="0.45"/><path d="M8.9 4.75H12V11.25H8.9Z" fill="currentColor"/>"#,
};
static EXPAND_LINES: Icon = Icon {
    name: "review-expand-lines",
    view: 16.0,
    body: r#"<path d="M10.5 4.5L8 2L5.5 4.5M10.5 11.5L8 14L5.5 11.5" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M2.5 8H13.5" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" fill="none"/>"#,
};
static COLLAPSE_LINES: Icon = Icon {
    name: "review-collapse-lines",
    view: 16.0,
    body: r#"<path d="M5.5 2.5L8 5L10.5 2.5M5.5 13.5L8 11L10.5 13.5" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M2.5 8H13.5" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" fill="none"/>"#,
};

/// select-v2's chevron (`ChevronDown`, turned to point down).
static SELECT_CHEVRON: Icon = Icon {
    name: "select-chevron",
    view: 16.0,
    body: r#"<path d="M4.25 6.25L8 10L11.75 6.25" stroke="currentColor" stroke-width="1.5"/>"#,
};

const ALL: [&Icon; 8] = [&ARROW_LEFT, &ARROW_RIGHT, &UNIFIED, &SPLIT, &EXPAND_LINES, &COLLAPSE_LINES, &SELECT_CHEVRON, &quati_ui::quati::ENGRENAGEM];

/// The icon named `name`, if it is one of these.
pub fn named(name: &str) -> Option<&'static Icon> {
    ALL.iter().copied().find(|i| i.name == name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plugins_querying_the_settings_gear_get_the_quati_drawing() {
        let gear = named("settings-gear").expect("settings-gear is a native icon");
        assert_eq!(gear.name, quati_ui::quati::ENGRENAGEM.name);
        assert_eq!(gear.body, quati_ui::quati::ENGRENAGEM.body);
    }
}
