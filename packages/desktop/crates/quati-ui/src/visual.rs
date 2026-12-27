//! O visual do Quati: preto, branco e um azul só, com a forma do "q" do logo. O que é nosso fica
//! aqui; as telas do quati só chamam estas funções. Nos outros temas, valem as cores do tema.

use rune::{Color, El, Shadow, TextStyle, el, row};

use crate::palette::Pal;
use crate::quati;

/// O tema com que o app abre.
pub const TEMA: &str = "quati";

/// Se o tema escolhido é o nosso.
pub fn nosso(p: &Pal) -> bool {
    !p.forced && crate::themes::all().get(p.theme).is_some_and(|t| t.id == TEMA)
}

/// As tintas da moldura (barra lateral e abas), que é preta também no modo claro.
pub fn moldura(p: &Pal) -> Pal {
    if !nosso(p) { return *p; }
    let c = Color::srgb;
    let mut m = *p;
    let (texto, apagado) = (c(0xff_ffff), c(0xa9_adb9));
    (m.text, m.muted, m.faint) = (texto, apagado, apagado);
    (m.icon, m.icon_muted, m.icon_faint) = (texto, apagado, apagado);
    // Geração própria: o kit guarda as cores por tema e geração, e as da moldura são outras.
    m.generation = p.generation ^ (1 << 63);
    m.v2.icon_accent = quati::azul(true);
    (m.bg_accent, m.accent) = (quati::azul(true), quati::azul(true));
    m.hover = texto.alpha(0.08);
    (m.pressed, m.row_active) = (texto.alpha(0.14), texto.alpha(0.14));
    (m.border_muted, m.border) = (texto.alpha(0.12), texto.alpha(0.2));
    m.layer1 = crate::palette::flat(texto.alpha(0.07), m.bg_deep);
    m.layer2 = crate::palette::flat(texto.alpha(0.12), m.bg_deep);
    m
}

/// O tema que os plugins usam dentro da moldura: como ela é preta sempre, o escuro.
pub fn moldura_dos_plugins(p: &Pal) -> Pal {
    if nosso(p) { *crate::palette::pal(true) } else { *p }
}

/// A forma do logo numa caixa: três cantos redondos e o de baixo à direita reto, onde o "q" desce.
pub fn cantos(r: f32) -> [f32; 4] {
    [r, r, 0.0, r]
}

/// O botão principal da barra lateral: as tintas da linha e o fundo.
pub fn botao(p: &Pal) -> (Pal, Color) {
    if !nosso(p) { return (*p, Color::TRANSPARENT); }
    let (tinta, fundo) = if p.dark { (quati::tinta(false), quati::azul(true)) } else { (Color::WHITE, quati::azul(false)) };
    let mut b = *p;
    (b.text, b.muted, b.faint) = (tinta, tinta, tinta);
    (b.hover, b.pressed) = (tinta.alpha(0.1), tinta.alpha(0.18));
    (b, fundo)
}

/// A sombra de cada superfície: aqui, um contorno fino.
pub fn relevo(e: [Shadow; 4], themed: bool, dark: bool, texto: Color) -> [Shadow; 4] {
    if !themed { return e; }
    [Shadow::default(), Shadow::default(), Shadow { spread: 1.0, color: texto.alpha(if dark { 0.14 } else { 0.12 }), ..Shadow::default() }, Shadow::default()]
}

/// A letra dos títulos de lista e quanto a linha dela ocupa.
pub fn titulo() -> (TextStyle, f32) {
    (TextStyle::new(17.0, 650.0).lh(24.0).tracking(-0.3), 34.0)
}

/// Marca uma chamada de ferramenta com um anel na margem, sem mudar a altura nem a largura da linha.
/// Várias seguidas formam o rabo.
pub fn chamada(p: &Pal, linha: El, topo: f32) -> El {
    let anel = el().key("quati-chamada").absolute(-20.0, topo + 5.0).size(5.0, 14.0).fill(p.v2.icon_accent).a11y_hidden();
    el().w_full().child(linha).child(anel)
}

/// A abertura da tela de nova sessão, na caixa de `w` por `h` pontos do letreiro original: o quati
/// de pé em cima do campo de mensagem.
pub fn abertura(p: &Pal, w: f32, h: f32) -> El {
    row().w(w).h(h).items_end().justify_center().child(quati::mascote(p, quati::Pose::Dorme, 5))
}
