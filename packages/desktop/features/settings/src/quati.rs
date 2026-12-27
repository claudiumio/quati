//! Quati: as configurações com a busca no topo e os temas na frente. O modo de cor e os temas viram
//! miniaturas do app, e as páginas ganham títulos por assunto.

use quati_i18n::t;
use quati_ui::focus::FocusExt;
use quati_ui::palette::Pal;
use quati_ui::theme_swatch::{self, ThemeSwatch};
use quati_ui::{quati as marca, themes, visual};
use rune::{Color, Cursor, El, TextStyle, Tx, col, el, row, text};

use crate::host::SettingsHost;
use crate::types::Scheme;

/// A altura da barra de busca presa no topo, com as folgas dela.
pub(crate) const TOPO: f32 = 88.0;
/// Os temas que aparecem antes de "Ver todos". O escolhido entra na frente quando não está aqui.
const VITRINE: [&str; 8] = [visual::TEMA, "tokyonight", "catppuccin", "gruvbox", "dracula", "nord", "rosepine", "vercel"];
const LEGENDA: TextStyle = TextStyle::new(13.0, 530.0).lh(18.0);

/// O texto nosso, que ainda não está nos arquivos de tradução do quati.
/// shortcut: só português e inglês, passar para os locales quando outra língua for prioridade.
fn diz(br: &'static str, en: &'static str) -> &'static str {
    if quati_i18n::locale().id() == "br" { br } else { en }
}

/// O título do grupo `g` de páginas na lateral, pela primeira página dele.
pub(crate) fn grupo(primeira: &str) -> &'static str {
    match primeira {
        "appearance" => diz("Do seu jeito", "Yours"),
        "providers" => diz("Agente e projetos", "Agent and projects"),
        "experimental" => diz("Quati", "Quati"),
        _ => diz("Plugins", "Plugins"),
    }
}

/// Os títulos das partes da página Aparência.
pub(crate) fn partes() -> [&'static str; 3] {
    [diz("Letras e tamanho", "Fonts and size"), diz("Movimento e leitura", "Motion and reading"), diz("Desenho na tela", "Rendering")]
}

fn amostra(id: &str, dark: bool, p: &Pal) -> ThemeSwatch {
    let mut s = theme_swatch::resolve(id, dark, p);
    // A moldura do Quati é preta também no modo claro.
    if id == visual::TEMA {
        s.sidebar = marca::tinta(false);
        if !dark { s.surface = Color::srgb(0xed_eef3); }
    }
    s
}

/// O app em miniatura nas cores de um tema: a moldura, uma conversa e o rabo na cor de destaque.
fn miniatura(s: ThemeSwatch) -> El {
    let linha = |w: f32, h: f32, c: Color| el().w(w).h(h).radius(h / 2.0).fill(c);
    let claro = |c: Color| 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b > 0.3;
    let na_moldura = if claro(s.sidebar) { Color::BLACK } else { Color::WHITE };
    let lado = col().w(34.0).h_full().px(7.0).pt(12.0).gap(6.0)
        .child(linha(20.0, 7.0, s.accent))
        .child(linha(16.0, 3.0, na_moldura.alpha(0.35)))
        .child(linha(19.0, 3.0, na_moldura.alpha(0.35)))
        .child(linha(13.0, 3.0, na_moldura.alpha(0.35)));
    let palco = col().grow(1.0).min_w(0.0).mt(6.0).corners([7.0, 0.0, 0.0, 0.0]).fill(s.stage).px(12.0).pt(12.0).gap(6.0)
        .child(row().self_end().corners([5.0, 5.0, 0.0, 5.0]).fill(s.surface).px(7.0).py(5.0).child(linha(32.0, 3.0, s.primary.alpha(0.7))))
        .child(linha(58.0, 3.0, s.primary.alpha(0.7)))
        .child(linha(42.0, 3.0, s.primary.alpha(0.35)))
        .child(marca::rabo_quieto(s.accent, s.accent, 5, 5, 1.0).mt(2.0));
    row().w_full().h_full().items_stretch().fill(s.sidebar).child(lado).child(palco)
}

/// Uma miniatura que se escolhe, com o nome embaixo.
fn cartao(p: &Pal, chave: String, nome: &str, largura: f32, escolhido: bool, desenho: El) -> El {
    const ALTO: f32 = 104.0;
    let anel = |c: Color, w: f32| el().pin(Some(0.0), Some(0.0), Some(0.0), Some(0.0)).radius(9.0).border(w, c);
    col().key(chave).role("radio").label(nome.to_owned()).focusable(true).focus_selected(escolhido).focus_default(p)
        .w(largura).gap(8.0).radius(9.0).cursor(Cursor::Pointer).hover_group()
        .child(el().w_full().h(ALTO)
            .child(el().w_full().h_full().clip_rounded(9.0).child(desenho))
            .child(if escolhido { anel(p.accent, 2.0) } else { anel(p.border, 1.0) })
            .children((!escolhido).then(|| anel(p.text.alpha(0.45), 1.0).group_opacity(0.0, 1.0))))
        .child(row().w_full().gap(6.0).center_y().px(2.0)
            .child(text(nome.to_owned()).font(LEGENDA).color(if escolhido { p.text } else { p.muted }).group_color(p.text).truncate().shrink().min_w(0.0)))
}

/// O sistema, o claro e o escuro, no tema escolhido.
pub(crate) fn modos<H: SettingsHost + 'static>(s: &H, p: &Pal, tema: &str) -> El {
    let atual = s.settings().scheme;
    let mut r = row().key("settings-color-scheme-select").role("radiogroup").label_static(t!("settings.general.row.colorScheme.title"))
        .focus_group().w_full().flex_wrap().gap(16.0);
    for modo in Scheme::ALL {
        let desenho = match modo {
            Scheme::Light => miniatura(amostra(tema, false, p)),
            Scheme::Dark => miniatura(amostra(tema, true, p)),
            Scheme::System => el().w_full().h_full()
                .child(miniatura(amostra(tema, false, p)))
                .child(el().pin(Some(0.0), Some(0.0), None, Some(0.0)).w_frac(0.5).clip_rounded(0.0)
                    .child(el().pin(Some(0.0), Some(0.0), None, Some(0.0)).w(CARTAO_DO_MODO).child(miniatura(amostra(tema, true, p))))),
        };
        r = r.child(cartao(p, format!("quati-modo-{}", modo.name()), modo.label(), CARTAO_DO_MODO, modo == atual, desenho)
            .on_press(move |s: &mut H, tx: &mut Tx| s.set_scheme(modo, tx)));
    }
    r
}

const CARTAO_DO_MODO: f32 = 229.0;

/// A vitrine de temas: oito de saída, e todos quando pedem.
pub(crate) fn temas<H: SettingsHost + 'static>(s: &H, p: &Pal, tema: &str) -> El {
    let todos = themes::all();
    let abertos = s.settings_pages().todos_os_temas;
    let mut ids: Vec<&str> = VITRINE.into_iter().filter(|id| todos.iter().any(|t| t.id == *id)).collect();
    if !ids.contains(&tema) {
        ids.insert(1.min(ids.len()), tema);
        ids.truncate(VITRINE.len());
    }
    if abertos {
        let resto: Vec<&str> = todos.iter().map(|t| t.id.as_str()).filter(|id| !ids.contains(id)).collect();
        ids.extend(resto);
    }
    let mut grade = row().key("quati-temas").role("radiogroup").label_static(t!("settings.general.row.theme.title"))
        .focus_group().w_full().flex_wrap().gap(16.0);
    for t in ids.iter().filter_map(|id| todos.iter().find(|t| t.id == *id)) {
        let id = t.id.clone();
        grade = grade.child(cartao(p, format!("quati-tema-{id}"), &t.name, 168.0, id == tema, miniatura(amostra(&id, p.dark, p)))
            .on_press(move |s: &mut H, tx: &mut Tx| s.set_theme(&id, tx)));
    }
    let palavras = if abertos { diz("Mostrar menos", "Show fewer").to_owned() } else { format!("{} ({})", diz("Ver todos os temas", "See all themes"), todos.len()) };
    col().w_full().gap(20.0).child(grade).child(
        row().key("quati-temas-todos").role("button").label(palavras.clone()).expanded(abertos).self_start().h(32.0).px(12.0).center()
            .radius(8.0).border(1.0, p.border).focus_default(p).hover(p.hover).press(p.pressed)
            .on_press(|s: &mut H, _: &mut Tx| { let e = &mut s.settings_pages_mut().todos_os_temas; *e = !*e; })
            .child(text(palavras).font(LEGENDA).color(p.text)))
}
