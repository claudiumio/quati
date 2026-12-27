//! Quati: a barra de raciocínio na barra de ferramentas e os números dos modelos nos menus.

use quati_kit::model::{Model, effort_label};
use quati_ui::palette::Pal;
use quati_ui::popover::{self as pop, MENU};
use quati_ui::quati as marca;
use rune::{Align, El, Key, KeyEvent, Side, Span, TextStyle, Tx, col, rich, row, spacer, text};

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

/// O botão do raciocínio, ao lado do modelo: um rabo pequeno e o nome do nível.
pub(crate) fn botao<S: PickerHost>(s: &S, p: &Pal, chevron: bool) -> Option<El> {
    let (niveis, atual) = niveis(s);
    if niveis.is_empty() { return None; }
    let nome = atual.map_or_else(|| quati_i18n::t!("common.default").to_owned(), |i| effort_label(&niveis[i]));
    let aberto = s.pickers().open() == Some(Kind::Effort);
    let palavras = row().gap(LACUNA).center_y()
        .child(marca::medida(p, &niveis, atual))
        .child(text(nome.clone()).key("preset-variant").font(quati_ui::style::UI.lh(20.0)).color(if aberto { p.text } else { p.muted }));
    Some(crate::view::wrap(s, p, Kind::Effort, &nome, crate::chrome::ghost_with(p, Kind::Effort.key(), palavras, chevron, aberto)).shrink_by(0.0))
}

const LACUNA: f32 = 7.0;
/// O que o botão do raciocínio ocupa além do nome do nível: o rabo e as folgas do botão.
pub(crate) const SOBRA_DO_BOTAO: f32 = 22.0 + LACUNA + 22.0;

/// A janelinha que o botão abre, só com a barra.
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
    Some(pop::place(s.knobs(), menu, Kind::Effort.key(), Side::Top, Align::Start, 6.0))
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
