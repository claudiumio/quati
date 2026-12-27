//! Quati: o painel ao lado da lista de modelos. Mostra o modelo aceso por inteiro (preço, contexto,
//! o que ele lê) e a barra de raciocínio, no lugar do cartão que abria por fora do menu.

use quati_kit::model::Model;
use quati_ui::palette::Pal;
use rune::{El, TextStyle, Tx, col, el, icon, row, spacer, text};
use rune_theme_opencode::icons as ic;

use super::details::fact;
use super::{HEADING, SMALL, maker_icon, provider_name};
use crate::presets::actions::set_effort;
use crate::presets::state::Row;
use crate::presets::{Speed, effort_scale, tune};
use crate::{PickerHost, Pickers, quati};

/// A largura do menu com o painel, e a do painel.
pub(super) const LARGO: f32 = 752.0;
const W: f32 = 268.0;
const PAD: f32 = 16.0;
/// A busca mais a lista cheia, para o menu não mudar de altura a cada letra.
const ALTO: f32 = super::LIST_MAX_H + 39.0;
const NOME: TextStyle = TextStyle::new(16.0, 600.0).lh(22.0).tracking(-0.01);

/// O contexto e o preço de um modelo, no fim da linha dele.
pub(super) fn colunas(p: &Pal, pk: &Pickers, model: &Model) -> Option<El> {
    pk.preset_menu.painel.get().then(|| {
        row().key("preset-colunas").center_y().gap(8.0)
            .child(row().w(40.0).justify_end().children(quati::contexto(pk, &model.key).map(|t| text(t).font(SMALL).color(p.faint))))
            .child(row().w(34.0).justify_end().children(quati::cifras(p, pk, model)))
    })
}

#[inline(never)]
fn face(p: &Pal, pk: &Pickers, model: &Model) -> El {
    let (entrada, saida) = pk.catalog.input_costs.par(&model.key).unzip();
    let preco = |v: Option<f64>| match v {
        Some(v) => format!("{} / 1M", quati_i18n::usd(v, 0)),
        None if model.free() => quati_i18n::t!("model.tag.free").to_owned(),
        None => "—".to_owned(),
    };
    let contexto = quati::contexto(pk, &model.key).unwrap_or_else(|| "—".to_owned());
    let le = |tipo: &str| model.inputs.contains(tipo);
    let mut sabe = row().key("painel-sabe").w_full().gap(4.0).center_y().mt(12.0);
    for (chave, glifo, nome, tem) in [
        ("imagem", &ic::OUTLINE_PHOTO, quati_i18n::t!("model.details.input.image"), le("image")),
        ("pdf", &ic::FILE_DOCUMENT, quati_i18n::t!("model.details.input.pdf"), le("pdf")),
        ("audio", &ic::OUTLINE_AUDIO, quati_i18n::t!("model.details.input.audio"), le("audio")),
        ("video", &ic::OUTLINE_VIDEO, quati_i18n::t!("model.details.input.video"), le("video")),
        ("ferramentas", &ic::TERMINAL, quati_i18n::t!("model.details.tools"), model.tools()),
    ] {
        let estado = if tem { quati_i18n::t!("model.details.supported") } else { quati_i18n::t!("rune.model.details.unsupported") };
        sabe = sabe.child(
            row().key(chave).size(28.0, 28.0).center().radius(8.0).role("img")
                .label(format!("{nome}: {estado}")).help(format!("{nome}: {estado}")).help_above()
                .fill(if tem { p.text.alpha(0.07) } else { rune::Color::TRANSPARENT })
                .child(icon(glifo, 16.0).color(if tem { p.text } else { p.icon_faint }).opacity(if tem { 1.0 } else { 0.5 })),
        );
    }
    col().w_full()
        .child(row().w_full().gap(8.0).center_y().child(maker_icon(p, pk, model))
            .child(text(model.name.to_string()).key("painel-nome").font(NOME).color(p.text).shrink().min_w(0.0).truncate_fade()))
        .child(col().w(W - 2.0 * PAD + 20.0).mt(10.0).ml(-10.0)
            .child(fact(p, "painel-provedor", quati_i18n::t!("model.tooltip.provider"), provider_name(pk, model).to_owned()))
            .child(fact(p, "painel-contexto", quati_i18n::t!("model.tooltip.context.label"), contexto))
            .child(fact(p, "painel-entrada", quati_i18n::t!("model.details.input"), preco(entrada)))
            .child(fact(p, "painel-saida", quati_i18n::t!("model.details.output"), preco(saida))))
        .child(sabe)
}

pub(super) fn painel<S: PickerHost>(s: &S, p: &Pal, aceso: Option<&Row<'_>>, velocidades: &[Speed]) -> El {
    let mut c = col().key("model-painel").w(W).shrink_by(0.0).self_stretch().min_h(ALTO).padding(PAD).fill(p.text.alpha(0.03));
    let Some(linha) = aceso else {
        return c.center().child(quati_ui::quati::mascote(p, quati_ui::quati::Pose::Dorme, 3));
    };
    c = c.child(face(p, s.pickers(), linha.model)).child(spacer());
    let niveis = effort_scale(linha.model.effort_levels());
    let velocidade = tune::speed_button::<S>(s, p, linha.preset.speed.as_deref(), velocidades);
    if niveis.is_empty() {
        return c.children(velocidade.map(|v| row().w_full().child(v)));
    }
    let atual = linha.preset.variant.as_deref().and_then(|v| niveis.iter().position(|n| n == v));
    c.child(el().w_full().h(24.0).child(text(quati_i18n::t!("model.tooltip.reasoning")).font(HEADING).color(p.muted)))
        .child(row().w_full().items_end()
            .child(quati::nivel(p, &niveis, atual))
            .child(spacer())
            .children(velocidade))
        .child(quati_ui::quati::barra(p, quati_i18n::t!("model.tooltip.reasoning"), &niveis, atual, 3.0,
            |s: &mut S, nivel: &str, _: &mut Tx| set_effort(s, nivel.to_owned(), true)).mt(8.0))
}
