//! Settings > Preferences > Navigation: the Sidebar list, now drawn as threads. Tabs are no
//! longer offered, so the Layout row shows the one model a person can be on.

use quati_i18n::t;
use quati_ui::palette::Pal;
use quati_ui::popup::PopupHost;
use rune::{El, Tx};

use crate::host::SettingsHost;
use crate::mode_card::{card, group};
use crate::new_navigation::NavMode;
use crate::preferences::PreferenceRow;
use crate::{change_settings, setting_at};

fn pick_threads(host: &mut dyn SettingsHost, tx: &mut Tx) {
    change_settings(host, |x| {
        x.new_navigation.mode = NavMode::Sessions;
        x.new_navigation.sidebar_sort = crate::new_navigation::SidebarSort::Recent;
    });
    host.sync_tab_layout(tx);
}

pub(crate) const PREFERENCES: &[PreferenceRow] = &[];

/// Navigation rows at the top of Settings > Preferences.
pub(crate) fn rows<H: SettingsHost + PopupHost + 'static>(_s: &H, p: &Pal) -> Vec<(&'static str, El)> {
    let cards = group("new-navigation-mode", t!("navigation.setting.mode.title")).child(
        card(p, "new-nav-mode-threads", t!("navigation.setting.mode.threads"), true)
            .on_press(move |s: &mut H, tx: &mut Tx| pick_threads(s, tx)),
    );
    vec![(
        "settings-navigation-mode",
        setting_at(
            p,
            "settings-navigation-mode",
            t!("navigation.setting.mode.title"),
            t!("navigation.setting.mode.threadsDescription"),
            cards,
            true,
        ),
    )]
}
