//! Quati: o rabo como indicador do esforço na linha, na lista de modelos e na barra de raciocínio,
//! e os números dos modelos nos menus.

use quati_kit::model::{Model, effort_label};
use quati_ui::palette::Pal;
use quati_ui::popover::{self as pop, MENU};
use quati_ui::quati as marca;
use rune::{Align, El, Key, KeyEvent, Side, Span, TextStyle, Tx, col, el, rich, row, spacer, text};

use crate::presets::effort_scale;
use crate::{Kind, PickerHost, Pickers};

const NIVEL: TextStyle = TextStyle::new(17.0, 600.0).lh(22.0).tracking(-0.01);

/// O nome do nível aceso, ou o padrão do modelo quando ninguém escolheu.
pub(crate) fn nivel(p: &Pal, niveis: &[String], atual: Option<usize>) -> El {
    let (nome, cor) = atual.map_or_else(|| (quati_i18n::t!("common.default").to_owned(), p.muted), |i| (effort_label(&niveis[i]), p.text));
    text(nome).key("quati-nivel").font(NIVEL).color(cor)
}

/// O contexto de um modelo, curto: `200K`, `1M`.
pub(crate) fn contexto(pk: &Pickers, key: &str) -> Option<String> {
    let n = pk.catalog.limits.get(key).copied().filter(|n| *n > 0)?;
    let (v, u) = if n >= 950_000 { (n as f64 / 1e6, "M") } else { (n as f64 / 1e3, "K") };
    Some(format!("{}{u}", quati_i18n::decimal(v, u8::from(v < 10.0 && (v - v.round()).abs() >= 0.1))))
}

/// De um a quatro cifrões, pelo preço da entrada por milhão de tokens.
fn faixa(entrada: f64) -> usize {
    match entrada { v if v < 0.5 => 1, v if v < 2.0 => 2, v if v < 5.0 => 3, _ => 4 }
}

/// O preço de um modelo perto dos outros, em cifrões, com o número na dica.
pub(crate) fn cifras(p: &Pal, pk: &Pickers, model: &Model) -> Option<El> {
    let (entrada, saida) = pk.catalog.input_costs.par(&model.key)?;
    let dica = format!("{} {} · {} {} / 1M", quati_i18n::t!("model.details.input"), quati_i18n::usd(entrada, 0),
        quati_i18n::t!("model.details.output"), quati_i18n::usd(saida, 0));
    Some(rich("$$$$".to_owned(), vec![Span::new(0, faixa(entrada)).color(p.text)])
        .key("preset-preco").font(TextStyle::new(11.5, 560.0).lh(16.0)).color(p.text.alpha(0.2))
        .label(dica.clone()).help(dica).help_above())
}

/// O que muda numa linha da lista quando o catálogo troca o preço ou o contexto.
pub(crate) fn numeros(pk: &Pickers, key: &str) -> (bool, Option<u64>, Option<(u64, u64)>) {
    (pk.preset_menu.painel.get(), pk.catalog.limits.get(key).copied(), pk.catalog.input_costs.par(key).map(|(a, b)| (a.to_bits(), b.to_bits())))
}

/// Os níveis do modelo escolhido e o que está valendo.
fn niveis<S: PickerHost>(s: &S) -> (Vec<String>, Option<usize>) {
    let sel = s.selection().model;
    let niveis = s.pickers().catalog.models.find_first_ref(&sel.provider, &sel.id).map(|m| effort_scale(m.effort_levels())).unwrap_or_default();
    let atual = niveis.iter().position(|n| *n == sel.variant);
    (niveis, atual)
}

/// O quati resumido em quatro barras, uma mais alta que a outra: acesas as que o esforço acende.
pub fn barras(p: &Pal, acesas: usize) -> El {
    let mut r = row().key("quati-barras").h(15.0).items_end().gap(2.0).a11y_hidden();
    for (i, altura) in [5.0_f32, 9.0, 12.0, 15.0].into_iter().enumerate() {
        r = r.child(
            el().size(4.0, altura).radius(1.5)
                .fill(if i < acesas { p.accent } else { p.text.alpha(0.2) }),
        );
    }
    r
}

/// Quantas das quatro barras acendem para o nível `atual` dos `niveis` do modelo: nenhuma no que
/// desliga, todas no último, e as do meio na proporção dos níveis.
pub fn barras_acesas(niveis: &[String], atual: Option<usize>) -> usize {
    let desliga = usize::from(niveis.first().is_some_and(|n| matches!(n.as_str(), "off" | "none")));
    let de = niveis.len().saturating_sub(desliga);
    let Some(atual) = atual else { return 0 };
    if de == 0 { return 0; }
    let n = (atual + 1).saturating_sub(desliga);
    if n == 0 { 0 } else if de <= 4 { n.min(4) } else { (n * 4).div_ceil(de).min(4) }
}

/// O indicador do esforço do modelo escolhido, quando ele tem níveis.
pub(crate) fn indicador<S: PickerHost>(s: &S, p: &Pal) -> Option<El> {
    let (niveis, atual) = niveis(s);
    (!niveis.is_empty()).then(|| barras(p, barras_acesas(&niveis, atual)))
}

/// O nome do esforço do modelo escolhido, quando ele tem níveis.
pub(crate) fn nome_do_esforco<S: PickerHost>(s: &S) -> Option<String> {
    let (niveis, atual) = niveis(s);
    (!niveis.is_empty()).then(|| atual.map_or_else(|| quati_i18n::t!("common.default").to_owned(), |i| effort_label(&niveis[i])))
}

/// A janelinha da barra de raciocínio: abre em cima do botão do modelo, que leva o rabo do esforço.
pub(crate) fn janela<S: PickerHost>(s: &S, p: &Pal) -> Option<El> {
    let (niveis, atual) = niveis(s);
    if niveis.is_empty() { return None; }
    let rotulo = quati_i18n::t!("model.tooltip.reasoning");
    let escolhe = |s: &mut S, nivel: &str, _: &mut Tx| { s.apply_selection_for(Kind::Effort, nivel); };
    let menu = pop::surface::<S>(p, MENU, "picker-effort", rotulo)
        .on_key(|s: &mut S, ev, tx| s.picker_key(ev, tx))
        .focusable(true).tab_index(-1).no_focus_ring()
        .child(col().key("quati-raciocinio").w(marca::tamanho_da_barra(4.0).0 + 32.0).px(16.0).pt(12.0).pb(14.0)
            .child(row().w_full().center_y()
                .child(text(rotulo).font(quati_ui::style::UI).color(p.muted))
                .child(spacer())
                .child(nivel(p, &niveis, atual)))
            .child(marca::barra(p, rotulo, &niveis, atual, 4.0, escolhe).mt(10.0)));
    Some(pop::place(s.knobs(), menu, Kind::Model.key(), Side::Top, Align::End, 6.0))
}

/// As setas movem a barra aberta, um nível por vez e sem dar a volta.
pub(crate) fn tecla<S: PickerHost>(s: &mut S, ev: &KeyEvent) -> bool {
    if s.pickers().open() != Some(Kind::Effort) || s.picker_uses_drawer(Kind::Effort) || ev.mods != Default::default() { return false; }
    let rtl = quati_i18n::direction() == quati_i18n::Direction::Rtl;
    let (niveis, atual) = niveis(s);
    let Some(ultimo) = niveis.len().checked_sub(1) else { return false };
    let novo = match ev.key {
        Key::Home => 0,
        Key::End => ultimo,
        Key::Up => atual.map_or(0, |i| (i + 1).min(ultimo)),
        Key::Down => atual.map_or(0, |i| i.saturating_sub(1)),
        Key::Right if !rtl => atual.map_or(0, |i| (i + 1).min(ultimo)),
        Key::Left if rtl => atual.map_or(0, |i| (i + 1).min(ultimo)),
        Key::Left | Key::Right => atual.map_or(0, |i| i.saturating_sub(1)),
        _ => return false,
    };
    if Some(novo) != atual { s.apply_selection_for(Kind::Effort, &niveis[novo]); }
    true
}
