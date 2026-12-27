//! Claude Agent's setup: the sign-in through the app, the question before installing Claude Code,
//! and the terminal's way in.

use quati_i18n::t;
use quati_ui::palette::{Pal, kit};
use rune::{El, Tx, col, icon, row, text};
#[allow(deprecated)]
use rune_kit::{ButtonSize, ButtonVariant};
use rune_theme_opencode::icons as ic;

use super::{auth, current, input, step_text};
use crate::ConnectHost;
use crate::catalog;
use crate::dialog::{self, Event};
use crate::form;
use crate::machine::{self as conn, Event as Input, State as Conn};
use crate::ui::{self, BODY, BODY_MED};

/// The server's method ids and form field (`claude-agent/integration.ts`).
pub(super) const SUBSCRIPTION: &str = "claude-subscription";
pub(super) const CONSOLE: &str = "claude-console";
const INSTALL: &str = "install";
const SIGN_IN: &str = "claude auth login";

/// The server speaks English; what it says about Claude Code, in the app's words.
pub(super) fn words(message: &str) -> String {
    let known = [
        ("Claude Code is not installed", t!("rune.quati.claude.falta")),
        ("Claude Code is not logged in", t!("rune.quati.claude.semLogin")),
        ("Claude Code did not finish the sign-in", t!("rune.quati.claude.incompleto")),
        ("including the # in the middle", t!("rune.quati.claude.codigoIncompleto")),
        ("is too old", t!("rune.quati.claude.antigo")),
    ];
    if let Some((_, words)) = known.iter().find(|(start, _)| message.contains(start)) {
        return (*words).to_owned();
    }
    match message.split_once("Claude Code could not be installed") {
        Some((_, detail)) => t!("rune.quati.claude.falhaInstalar", detalhe = detail.trim_start_matches([':', '.', ' '])),
        None => message.to_owned(),
    }
}

/// The form is the question before Anthropic's installer runs.
pub(super) fn installs(c: &Conn) -> bool {
    matches!(c, Conn::Form(_, f) if f.step.field.key == INSTALL && conn::method(c).and_then(|m| m.id.as_deref()).is_some_and(|id| id == SUBSCRIPTION || id == CONSOLE))
}

pub(super) fn busy(c: &Conn) -> Option<&'static str> {
    let answer = conn::sel(c)?.answer.as_ref()?;
    (answer.get(INSTALL)?.as_bool()? && matches!(c, Conn::Starting(_))).then(|| t!("rune.quati.claude.instalando"))
}

pub(super) fn install<H: ConnectHost + 'static>(s: &H, p: &Pal) -> El {
    let Conn::Form(_, f) = current(s) else { return col() };
    // The server ends the description with the command it will run.
    let command = f.step.field.description.as_deref().and_then(|d| d.rsplit_once(": ")).map(|(_, c)| c.to_owned()).unwrap_or_default();
    let go = ui::button(t!("rune.quati.claude.instalar.botao"), ButtonVariant::Submit)
        .on_press(|s: &mut H, tx: &mut Tx| {
            input(s, Input::Form(form::Input::ChoiceSelected("true".into())), tx);
            input(s, Input::Form(form::Input::Submitted), tx);
        })
        .build(&kit(p))
        .key("claude-install");
    col().key("claude-install-step").px(8.0).gap(20.0)
        .child(
            col().w_full().gap(4.0)
                .child(text(t!("rune.quati.claude.instalar.titulo")).font(BODY_MED).color(p.text).wrap())
                .child(step_text(p, t!("rune.quati.claude.instalar.texto").into())),
        )
        .child(auth::copy_field::<H>(p, "claude-install-command", None, Some(t!("rune.quati.claude.instalar.comando")), None, command))
        .child(ui::step_actions().child(go))
}

#[inline(never)]
fn setup_words(s: &dyn ConnectHost, timed_out: bool) -> (Option<String>, bool) {
    let problem = catalog::dialog_integration_of(s, dialog::CLAUDE)
        .and_then(|i| i.accounts().first().and_then(|a| a.status.clone()))
        .map(|status| words(&status.message))
        .or_else(|| timed_out.then(|| t!("provider.connect.claudeAgent.timeout").to_owned()));
    (problem, crate::accounts_of(s, dialog::CLAUDE).count > 0)
}

#[inline(never)]
fn layout(p: &Pal, words: Option<String>, sign_in: Option<El>, command: El, terminal: El) -> El {
    let mut e = col().key("claude-agent-setup").px(8.0).gap(20.0).child(step_text(p, t!("rune.quati.claude.descricao").into()).key("claude-about"));
    if let Some(w) = words {
        e = e.child(
            row().key("claude-problem").gap(8.0)
                .child(icon(&ic::CIRCLE_BAN_SIGN, 14.0).color(p.danger).mt(3.0))
                .child(text(w).role("alert").font(BODY).color(p.text).wrap().grow(1.0).shrink()),
        );
    }
    e.children(sign_in).child(
        col().key("claude-terminal").w_full().gap(8.0)
            .child(text(t!("rune.quati.claude.terminal")).font(BODY).color(p.muted).wrap())
            .child(command)
            .child(ui::step_actions().child(terminal)),
    )
}

#[allow(deprecated)]
pub(super) fn view<H: ConnectHost + 'static>(s: &H, p: &Pal, checking: bool, can_check: bool, timed_out: bool) -> El {
    let (problem, again) = setup_words(s, timed_out);
    let methods = conn::catalog(current(s)).map(|c| c.methods.as_slice()).unwrap_or_default();
    let at = |id: &str| methods.iter().position(|m| m.id.as_deref() == Some(id));
    let command = auth::copy_field::<H>(p, "claude-command", None, Some(t!("provider.connect.claudeAgent.signIn.command")), None, SIGN_IN.into());
    if checking {
        return layout(p, problem, None, command, auth::wait_button(p, t!("provider.connect.claudeAgent.checking")).key("claude-checking"));
    }
    let subscription = at(SUBSCRIPTION).map(|method| {
        ui::button(t!("rune.quati.claude.assinatura"), ButtonVariant::Submit)
            .size(ButtonSize::Large)
            .on_press(move |s: &mut H, tx: &mut Tx| connect(s, method, tx))
            .build(&kit(p))
            .key("claude-subscription")
            .w_full()
    });
    let console = at(CONSOLE).map(|method| {
        ui::button(t!("rune.quati.claude.console"), ButtonVariant::GhostMuted)
            .on_press(move |s: &mut H, tx: &mut Tx| connect(s, method, tx))
            .build(&kit(p))
            .key("claude-console")
    });
    let sign_in = subscription.map(|button| col().key("claude-sign-in").w_full().items_center().gap(8.0).child(button).children(console));
    let label = if again { t!("provider.connect.claudeAgent.checkAgain") } else { t!("rune.quati.claude.jaEntrei") };
    let terminal = quati_ui::widgets::not_allowed(
        ui::button(label, ButtonVariant::Ghost)
            .disabled(!can_check)
            .on_press(|s: &mut H, tx: &mut Tx| connect(s, 0, tx))
            .build(&kit(p))
            .key("connect-submit"),
        !can_check,
    );
    layout(p, problem, sign_in, command, terminal)
}

fn connect(host: &mut dyn ConnectHost, method: usize, tx: &mut Tx) {
    tx.instant();
    let replacing = catalog::dialog_integration_of(host, dialog::CLAUDE)
        .map(|i| i.accounts().iter().map(|a| a.id.clone()).collect())
        .unwrap_or_default();
    crate::connect_event(host, Event::ClaudeCheck { method, replacing }, tx);
}
