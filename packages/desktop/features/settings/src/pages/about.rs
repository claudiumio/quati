//! Configurações › Sobre: a versão (apertar copia), a licença, o logo, o que é o Quati e quem faz, os avisos
//! de terceiros e, no fim, os agradecimentos a quem veio antes, numa coluna de 560 pt.

pub mod notices;
#[cfg(target_arch = "wasm32")]
pub mod split_bridge;

use std::cell::Cell;
use std::sync::atomic::{AtomicU64, Ordering};

use quati_i18n::t;
use rune::{Cursor, El, Icon, Link, LinkPaint, TextStyle, Tx, WakeKey, col, el, icon, row, text};
use quati_ui::focus::FocusExt;
use quati_ui::palette::Pal;
use quati_ui::quati;

pub use self::notices::NoticesState;
#[cfg(not(target_arch = "wasm32"))]
pub use self::notices::{close as close_notices, dialog as notices_dialog};
use crate::host::SettingsHost;

/// Closes the Third-party notices dialog if open (delegates through `split_bridge` on `wasm32`).
#[cfg(target_arch = "wasm32")]
pub fn close_notices(host: &mut dyn SettingsHost) {
    split_bridge::close_notices(host);
}

/// The Third-party notices modal dialog, while open (delegates through `split_bridge` on `wasm32`).
#[cfg(target_arch = "wasm32")]
pub fn notices_dialog<H: SettingsHost + 'static>(s: &H, p: &Pal, cx: &rune::Cx<H>) -> Vec<El> {
    split_bridge::notices_dialog(s, p, cx)
}

/// `.settings-about-content`: 13 on 20 at 440, -0.04 tracking.
const BODY: TextStyle = TextStyle::new(13.0, 440.0).lh(20.0).tracking(-0.04);

fn copy_version(host: &mut dyn SettingsHost, value: &str, tx: &mut Tx) {
    tx.copy(value.to_owned());
    host.mark_copied("settings-about-version", tx);
}

fn open_notices(host: &mut dyn SettingsHost, tx: &mut Tx) {
    notices::open(host, tx);
}

fn wire_external_link<H: SettingsHost + 'static>(el: El) -> El {
    el.on_link(|s: &mut H, url: &str, tx: &mut Tx| crate::open_external(s, url, tx))
}

fn credit_line(p: &Pal, key: &str, words: String, entries: &[(String, String)], wire_link: fn(El) -> El) -> El {
    let hover = LinkPaint::new().color(p.text).underline(p.text);
    let mut el = text(words.clone()).key(key.to_owned()).font(BODY).color(p.muted).wrap().align(rune::Align::Center);
    let mut cursor = 0usize;
    for (label, url) in entries {
        if let Some(rel) = words[cursor..].find(label.as_str()) {
            let start = cursor + rel;
            let end = start + label.len();
            el = el.link(Link::new(start..end, url.clone()).role("link").label(label.clone()).hover(hover));
            cursor = end;
        }
    }
    wire_link(el)
}

pub fn view<H: SettingsHost + 'static>(s: &H, p: &Pal) -> El {
    #[cfg(target_arch = "wasm32")]
    {
        split_bridge::view(s, p)
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        view_impl(s, p)
    }
}

fn view_impl<H: SettingsHost + 'static>(s: &H, p: &Pal) -> El {
    let info = s.about_info();
    let version = if info.version.is_empty() { crate::build_version().to_owned() } else { info.version };
    let label = t!("settings.about.version", version = version);
    let copied = s.is_copied("settings-about-version");
    let copy = label.clone();
    let version_button = row()
        .key("settings-about-version")
        .role("button")
        .label(if copied { t!("common.copied").to_owned() } else { format!("{label}, {}", t!("ui.message.copy")) })
        .help(if copied { t!("common.copied") } else { t!("ui.message.copy") })
        .help_above()
        .help_open(copied)
        .h(24.0)
        .my(-2.0)
        .px(6.0)
        .mx(-6.0)
        .radius(4.0)
        .center_y()
        .cursor(Cursor::Pointer)
        .hover_group_focus()
        .hover(p.layer2)
        // The ring follows the hover fill, which reaches past the label (`settings.css`, opencode#65215).
        .focus_default(p)
        .on_press(move |s: &mut H, tx: &mut Tx| copy_version(s, &copy, tx))
        .child(text(label).font(BODY).color(p.muted).group_color(p.text));
    let notices_words = t!("settings.about.notices.title");
    let notices = row()
        .key(notices::TRIGGER_KEY)
        .role("button")
        .label_static(notices_words)
        .cursor(Cursor::Pointer)
        .focus_default(p)
        .hover_group_focus()
        .radius(4.0)
        .on_press(|s: &mut H, tx: &mut Tx| open_notices(s, tx))
        .child(
            col()
                .child(text(notices_words).font(BODY).color(p.muted).group_color(p.text))
                .child(
                    el()
                        .pin(Some(0.0), None, Some(0.0), Some(1.0))
                        .h(1.0)
                        .fill(p.text)
                        .group_opacity(0.0, 1.0),
                ),
        );
    build_about_page(s, p, version_button, notices, wire_external_link::<H>)
}

const REPOSITORIO: &str = "https://github.com/claudiumio/quati";

#[inline(never)]
fn build_about_page(s: &dyn SettingsHost, p: &Pal, version_button: El, notices: El, wire_link: fn(El) -> El) -> El {
    // O rabo cresce um anel por vez, conforme as letras do sorteio original vão assentando.
    let certas = s.settings_pages().wordmark.letters.iter().zip(TARGET).filter(|(l, t)| **l == *t).count();
    let wordmark = quati::nome(400.0 / quati::NOME.0, p.dark, quati::ANEIS.len() * certas / TARGET.len()).key("settings-about-wordmark");
    let heading = el()
        .key("settings-about-heading")
        .absolute(0.0, 0.0).w(1.0).h(1.0).clip_soft(0.0)
        .role("heading").level(1).label_static(t!("settings.tab.about"))
        .child(text(t!("settings.tab.about")).color(rune::Color::TRANSPARENT).nowrap());
    let fala = |key: &str, words: &str, links: &[(&str, &str)]| {
        let links: Vec<(String, String)> = links.iter().map(|(nome, url)| ((*nome).to_owned(), (*url).to_owned())).collect();
        credit_line(p, key, words.to_owned(), &links, wire_link)
    };
    let titulo = |key: &str, words: &str| {
        text(words.to_owned()).key(key.to_owned()).font(TextStyle::new(15.0, 600.0).lh(22.0)).color(p.text).role("heading").level(2)
    };
    let bloco = |key: &str| col().key(key.to_owned()).w_full().items_center().gap(12.0);
    let content = col()
        .key("settings-about-content")
        .child(heading)
        .w_full()
        .max_w(560.0)
        .pt(80.0)
        .pb(80.0)
        .gap(40.0)
        .items_center()
        .child(wordmark)
        .child(
            bloco("settings-about-intro")
                .child(fala("description", t!("rune.settings.about.description"), &[]))
                .child(fala("maker", t!("rune.settings.about.maker"), &[("Claudio", "https://github.com/claudiumio"), ("github.com/claudiumio/quati", REPOSITORIO)]))
                .child(version_button)
                .child(fala("license", t!("rune.settings.about.license"), &[]).color(p.faint))
                .child(notices),
        )
        .child(
            bloco("settings-about-credits")
                .child(titulo("thanks", t!("rune.settings.about.thanks")))
                .child(fala(
                    "fork",
                    t!("rune.settings.about.fork"),
                    &[
                        ("opencode", "https://github.com/anomalyco/opencode"),
                        ("T3 Code", "https://github.com/pingdotgg/t3code"),
                        ("Rune", "https://github.com/anomalyco/rune"),
                    ],
                ))
                .child(fala(
                    "typeset",
                    t!("rune.settings.about.fonts"),
                    &[("Instrument Sans", "https://github.com/Instrument/instrument-sans"), ("Spline Sans Mono", "https://github.com/SorkinType/SplineSansMono")],
                ))
                .child(fala("independent", t!("rune.settings.about.independent"), &[]).color(p.faint)),
        );
    col().key("settings-about").w_full().px(24.0).items_center().child(content)
}

/// As letras da marca do Quati: q u a t i.
const TARGET: [u8; 5] = [0, 1, 2, 3, 4];
/// The letters a scramble draws from.
const CHOICES: u8 = 5;
/// A scramble's step (`tick * 75` ms).
const TICK: f64 = 0.075;

/// Per-instance even `WakeKey` allocator (`0x0700_0A00_...`, step `+2`) for wordmark scramble ticks.
static NEXT_ABOUT_WAKE_KEY: AtomicU64 = AtomicU64::new(0x0700_0A00_0000_0000);

/// The wordmark's letters while the page shows (`AnimatedWordmark`'s `active`): each opening
/// starts every letter on a random one, which changes each 75 ms tick until its own settle tick,
/// 6 to 13, then stays right. Under Reduce Motion it is spelled at once.
#[derive(Clone)]
pub struct Wordmark {
    pub letters: [u8; 5],
    scramble: Scramble,
    /// Interior-mutable so idle `poll` frames update the clock without dirtying `SETTINGS_PAGES`.
    clock: Cell<f64>,
    /// Preserved across `Clone` so `poll`'s scratch clone keeps the same runtime wake slot.
    wake_key: WakeKey,
    wake_armed: Cell<bool>,
    #[cfg(target_arch = "wasm32")]
    brush_rev: u64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Scramble {
    Still,
    Pending { since: f64 },
    Running { start: f64, settles: [u8; 5], drawn: u8 },
}

#[derive(Default)]
struct Effects {
    drew: bool,
    wake: Option<f64>,
}

impl Default for Wordmark {
    fn default() -> Self {
        Wordmark {
            letters: TARGET,
            scramble: Scramble::Still,
            clock: Cell::new(0.0),
            wake_key: WakeKey::new(NEXT_ABOUT_WAKE_KEY.fetch_add(2, Ordering::Relaxed)),
            wake_armed: Cell::new(false),
            #[cfg(target_arch = "wasm32")]
            brush_rev: 0,
        }
    }
}

impl Wordmark {
    pub fn activate(&mut self, active: bool, now: f64) {
        self.clock.set(now);
        // Inline so eager `show_page` / `open_page` callers do not pull `step` into `settings.wasm`.
        self.scramble = if active { Scramble::Pending { since: now } } else { Scramble::Still };
        self.letters = TARGET;
    }

    /// Formats the current letters as a string (for diagnostic traces).
    pub fn letters_string(&self) -> String {
        const NAMES: [char; 5] = ['q', 'u', 'a', 't', 'i'];
        self.letters.iter().map(|&l| NAMES[usize::from(l) % NAMES.len()]).collect()
    }

    fn step(&mut self, now: f64, reduced: bool, mut next_unit: impl FnMut(u64) -> f64) -> Effects {
        match self.scramble {
            Scramble::Still => Effects::default(),
            _ if reduced => {
                self.scramble = Scramble::Still;
                let drew = self.letters != TARGET;
                self.letters = TARGET;
                Effects { drew, wake: None }
            }
            Scramble::Pending { since } => {
                let seed = now.to_bits();
                let starts: [u8; 5] = std::array::from_fn(|_| pick(&mut next_unit, seed, CHOICES));
                let settles: [u8; 5] = std::array::from_fn(|_| 6 + pick(&mut next_unit, seed, 8));
                self.letters = starts;
                self.scramble = Scramble::Running { start: since, settles, drawn: 0 };
                let fx = self.step(now, false, next_unit);
                Effects { drew: true, wake: fx.wake }
            }
            Scramble::Running { start, settles, drawn } => {
                let tick = ((now - start + 1e-9) / TICK).floor().clamp(0.0, 255.0) as u8;
                let last = settles.iter().copied().max().unwrap_or(0);
                let tick = tick.min(last);
                let seed = now.to_bits();
                for at in drawn + 1..=tick {
                    for i in 0..self.letters.len() {
                        self.letters[i] = if at >= settles[i] { TARGET[i] } else { pick(&mut next_unit, seed, CHOICES) };
                    }
                }
                let drew = tick > drawn;
                if tick >= last {
                    self.scramble = Scramble::Still;
                    return Effects { drew, wake: None };
                }
                self.scramble = Scramble::Running { start, settles, drawn: tick.max(drawn) };
                Effects { drew, wake: Some(start + f64::from(tick + 1) * TICK) }
            }
        }
    }
}

thread_local! {
    static LOCAL_RNG: Cell<u64> = const { Cell::new(0) };
}

fn local_unit(seed: u64) -> f64 {
    LOCAL_RNG.with(|cell| {
        let mut s = cell.get();
        if s == 0 {
            s = seed | 1;
        }
        s ^= s >> 12;
        s ^= s << 25;
        s ^= s >> 27;
        cell.set(s);
        (s.wrapping_mul(0x2545_F491_4F6C_DD1D) >> 11) as f64 / (1u64 << 53) as f64
    })
}

fn pick(next_unit: &mut impl FnMut(u64) -> f64, seed: u64, below: u8) -> u8 {
    (next_unit(seed).clamp(0.0, 0.999_999_999_999) * f64::from(below)).floor() as u8
}

/// Runs the scramble on the app's clock: an opening's first letters, then each tick's.
pub fn poll(s: &mut dyn SettingsHost, now: f64, tx: &mut Tx) -> bool {
    #[cfg(target_arch = "wasm32")]
    {
        split_bridge::poll(s, now, tx)
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        poll_impl(s, now, tx)
    }
}

fn poll_impl(s: &mut dyn SettingsHost, now: f64, tx: &mut Tx) -> bool {
    #[cfg(target_arch = "wasm32")]
    let web_changed = poll_web_assets(s, tx);
    #[cfg(not(target_arch = "wasm32"))]
    let web_changed = false;
    let reduced = s.reduced_motion();
    let wm = &s.settings_pages().wordmark;
    if wm.scramble == Scramble::Still {
        wm.clock.set(now);
        if wm.wake_armed.get() {
            wm.wake_armed.set(false);
            tx.cancel_wake(wm.wake_key);
        }
        return web_changed;
    }
    let wake_key = wm.wake_key;
    let mut w = wm.clone();
    let fx = w.step(now, reduced, |seed| s.about_random_unit(seed).unwrap_or_else(|| local_unit(seed)));
    if fx.drew || w.scramble != wm.scramble || w.letters != wm.letters {
        w.clock.set(now);
        let letters = w.letters_string();
        s.settings_pages_mut().wordmark = w;
        s.on_wordmark_tick(now, &letters);
    } else {
        wm.clock.set(now);
    }
    if fx.drew {
        tx.instant();
    }
    let wm = &s.settings_pages().wordmark;
    match fx.wake {
        Some(due) if due.is_finite() => {
            wm.wake_armed.set(true);
            tx.wake_at_key(wake_key, due);
        }
        _ if wm.wake_armed.get() => {
            wm.wake_armed.set(false);
            tx.cancel_wake(wake_key);
        }
        _ => {}
    }
    fx.drew || web_changed
}

#[cfg(target_arch = "wasm32")]
pub(super) fn request_brush_on_open(waker: Option<rune::Waker>) {
    split_bridge::request_brush_on_open(waker);
}

#[cfg(target_arch = "wasm32")]
fn request_brush_on_open_impl(waker: Option<rune::Waker>) {
    brush_web::request_on_open(waker);
}

#[cfg(target_arch = "wasm32")]
fn poll_web_assets(s: &mut dyn SettingsHost, tx: &mut Tx) -> bool {
    let mut changed = false;
    let rev = brush_web::revision();
    if s.settings_pages().wordmark.brush_rev != rev {
        s.settings_pages_mut().wordmark.brush_rev = rev;
        changed = true;
    }
    if notices::poll(s) {
        changed = true;
    }
    if changed {
        tx.instant();
    }
    changed
}

#[cfg(target_arch = "wasm32")]
mod brush_web {
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::{Mutex, PoisonError};

    use rune::{OwnedIcon, SvgLimits, Waker};

    const URL: &str = "assets/anomaly-brush.svg.body";
    /// Leaves room for the `<svg viewBox="0 0 110 110">...</svg>` wrapper within `LIMITS.max_svg_bytes`.
    const MAX_BYTES: u64 = (256 * 1024 - 64) as u64;
    /// Restricted sanitizer limits sized for `anomaly-brush.svg.body` (~73.0 KiB, 5 paths, max 2,411 cmds, 0.01 viewBox precision).
    const LIMITS: SvgLimits = SvgLimits {
        max_svg_bytes: 256 * 1024,
        max_output_bytes: 256 * 1024,
        max_path_bytes: 64 * 1024,
        max_path_commands: 4096,
        ..SvgLimits::DEFAULT_ICON
    };

    enum State {
        Unloaded,
        Loading(Option<Waker>),
        Ready(OwnedIcon),
        Failed,
    }

    enum Event {
        Request(Option<Waker>),
        Retry(Option<Waker>),
        Loaded(OwnedIcon),
        Failed,
    }

    enum Effect {
        None,
        Fetch,
        Wake(Option<Waker>),
    }

    fn step(state: &mut State, event: Event) -> Effect {
        match (std::mem::replace(state, State::Unloaded), event) {
            (State::Unloaded, Event::Request(waker) | Event::Retry(waker))
            | (State::Failed, Event::Retry(waker)) => {
                *state = State::Loading(waker);
                Effect::Fetch
            }
            (State::Loading(existing), Event::Request(waker) | Event::Retry(waker)) => {
                *state = State::Loading(waker.or(existing));
                Effect::None
            }
            (State::Loading(waker), Event::Loaded(icon)) => {
                *state = State::Ready(icon);
                Effect::Wake(waker)
            }
            (State::Loading(_), Event::Failed) => {
                *state = State::Failed;
                Effect::None
            }
            (cur, _) => {
                *state = cur;
                Effect::None
            }
        }
    }

    static STATE: Mutex<State> = Mutex::new(State::Unloaded);
    static REV: AtomicU64 = AtomicU64::new(0);

    pub(super) fn revision() -> u64 {
        REV.load(Ordering::Acquire)
    }

    pub(super) fn request_on_open(waker: Option<Waker>) {
        let effect = {
            let mut state = STATE.lock().unwrap_or_else(PoisonError::into_inner);
            step(&mut state, Event::Retry(waker))
        };
        if matches!(effect, Effect::Fetch) {
            spawn_fetch();
        }
    }

    pub(super) fn icon_for(waker: Option<Waker>) -> Option<OwnedIcon> {
        let effect = {
            let mut state = STATE.lock().unwrap_or_else(PoisonError::into_inner);
            if let State::Ready(ic) = &*state {
                return Some(ic.clone());
            }
            step(&mut state, Event::Request(waker))
        };
        if matches!(effect, Effect::Fetch) {
            spawn_fetch();
        }
        None
    }

    fn spawn_fetch() {
        let started = quati_kit::async_task::spawn_async("about-brush", async {
            let fetched = quati_kit::client::Server::anonymous("")
                .get_bytes_with_limit(URL, MAX_BYTES)
                .await
                .ok()
                .and_then(|bytes| String::from_utf8(bytes).ok())
                .and_then(|body| {
                    let trimmed = body.trim();
                    if trimmed.is_empty() {
                        return None;
                    }
                    let wrapped = ["<svg viewBox=\"0 0 110 110\">", trimmed, "</svg>"].concat();
                    OwnedIcon::from_restricted_svg_with_limits("about-anomaly-brush", &wrapped, &LIMITS).ok()
                });
            let event = match fetched {
                Some(ic) => Event::Loaded(ic),
                None => Event::Failed,
            };
            let effect = {
                let mut state = STATE.lock().unwrap_or_else(PoisonError::into_inner);
                step(&mut state, event)
            };
            if let Effect::Wake(waker) = effect {
                REV.fetch_add(1, Ordering::Release);
                if let Some(wake) = waker {
                    wake();
                }
            }
        });
        if started.is_err() {
            let mut state = STATE.lock().unwrap_or_else(PoisonError::into_inner);
            drop(step(&mut state, Event::Failed));
        }
    }
}

