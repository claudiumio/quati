//! O erro de um provedor, dito na voz do quati: o que houve, o que está salvo e a troca de modelo.

use quati_ui::focus::FocusExt as _;
use rune::{El, Tx, col, row, text};

use crate::TimelineHost;
use crate::palette::Pal;
use crate::style::{UI, readable};

pub(crate) fn cartao<S: TimelineHost>(s: &S, p: &Pal, kind: &str, message: String, marca: El) -> El {
    let titulo = match kind {
        "provider.auth" => quati_i18n::t!("rune.quati.erro.chave"),
        "provider.rate-limit" => quati_i18n::t!("rune.quati.erro.limite"),
        "provider.quota" => quati_i18n::t!("rune.quati.erro.saldo"),
        "provider.transport" | "provider.timeout" => quati_i18n::t!("rune.quati.erro.conexao"),
        _ => quati_i18n::t!("rune.quati.erro.modelo"),
    };
    let salvo = quati_i18n::t!("rune.quati.erro.salvo");
    let trocar = s.can_switch_model().then(|| {
        let nome = quati_i18n::t!("ui.sessionTurn.budgetLimit.switchModel");
        row().key("error-switch").role("button").label_static(nome).h(32.0).px(12.0).mt(4.0).center_y().radius(8.0)
            .focus_default(p).box_shadow(Pal::ring_in(p.border)).hover(p.hover).press(p.pressed)
            .on_press(|s: &mut S, tx: &mut Tx| {
                tx.instant();
                s.switch_model(tx);
            })
            .child(text(nome).font(UI).color(p.text))
    });
    let linha = |chave: &'static str, dito: String, cor| readable(p, text(dito).key(chave).font(UI).color(cor).wrap().w_full());
    row().key("error").w_full().px(16.0).py(14.0).gap(10.0).radius(12.0).box_shadow(Pal::ring_in(p.border))
        .role("alert").label(format!("{titulo}. {message} {salvo}"))
        .child(marca.mt(2.0))
        .child(col().key("error-body").grow(1.0).shrink().min_w(0.0).gap(4.0).items_start()
            .child(text(titulo).key("title").font(rune::TextStyle::new(15.0, 600.0).lh(22.0)).color(p.text).wrap())
            .child(linha("message", message, p.muted))
            .child(linha("saved", salvo.to_owned(), p.muted))
            .children(trocar))
}

/// A falha de rede vem do servidor em inglês; aqui ela sai no idioma do app. As mensagens do provedor ficam como vieram.
pub fn no_idioma(message: String) -> String {
    if message.starts_with("Timed out waiting for ") {
        return quati_i18n::t!("rune.quati.erro.demora").to_owned();
    }
    if let Some(modelo) = message.strip_prefix("Model unavailable: ").filter(|m| !m.contains(' ')) {
        return quati_i18n::t!("rune.quati.erro.semModelo", modelo = modelo);
    }
    match message.strip_prefix("Can't reach ").and_then(|m| m.split_once(". Check the network connection.")) {
        Some((host, _)) => quati_i18n::t!("rune.quati.erro.semRede", host = host),
        None => message,
    }
}
