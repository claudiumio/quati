//! A marca do Quati, num lugar só, para as atualizações do quati não mexerem nela: o logo, o
//! mascote de pixel e o rabo em anéis. Os desenhos vêm de `quati/desenhos.rs`, gerado.

mod desenhos;
mod icones;

use std::sync::OnceLock;

use rune::{Color, Direction, El, Icon, Path, Shape, canvas, el, icon};

use crate::palette::Pal;
pub use desenhos::{ANEIS, CORPO};
pub use icones::{ENGRENAGEM, icone};
use desenhos::{
    ANDA, ANEIS_PEQUENOS, BALANCO, CORPO_PEQUENO, DORME, FAREJA, LARGURA, LARGURA_PEQUENA, PARADO, RABO, SIMBOLO, SIMBOLO_PEQUENO,
};

/// A caixa do nome: a mesma da marca original, para a tela de nova sessão e a abertura alinharem.
pub const NOME: (f32, f32) = (234.0, 42.0);
const LADO: f32 = 24.0;

/// Preto ou branco, conforme o fundo.
pub fn tinta(dark: bool) -> Color {
    Color::srgb(if dark { 0xff_ffff } else { 0x0e_0f13 })
}

/// O azul do rabo sobre um fundo claro ou escuro. No logo, o azul fica só no rabo.
pub fn azul(dark: bool) -> Color {
    Color::srgb(if dark { 0x91_76ff } else { 0x5a_2eff })
}

fn tracos(fonte: &'static [&'static str], cache: &'static OnceLock<Vec<Path>>) -> &'static [Path] {
    cache.get_or_init(|| fonte.iter().map(|d| Path::from_svg(d)).collect())
}

/// O nome com `k` pontos por unidade e as primeiras `aneis` fatias do rabo acesas.
pub fn nome(k: f32, dark: bool, aneis: usize) -> El {
    static CORPOS: OnceLock<Vec<Path>> = OnceLock::new();
    static FATIAS: OnceLock<Vec<Path>> = OnceLock::new();
    let mut s = Shape::new().view_box(NOME.0, NOME.1);
    for p in tracos(&CORPO, &CORPOS) {
        s = s.fill_path(p, tinta(dark));
    }
    for (i, p) in tracos(&ANEIS, &FATIAS).iter().enumerate() {
        s = s.fill_path(p, azul(dark).alpha(if i < aneis { 1.0 } else { 0.2 }));
    }
    canvas(s).size(NOME.0 * k, NOME.1 * k).dir(Direction::Ltr).unmirrored()
}

/// O nome sem a folga dos lados, com `largura` pontos. Abaixo de 160 entra o desenho de traço mais grosso.
pub fn marca(largura: f32, dark: bool) -> El {
    static CORPOS: OnceLock<Vec<Path>> = OnceLock::new();
    static FATIAS: OnceLock<Vec<Path>> = OnceLock::new();
    let cabe = if largura < 160.0 { LARGURA_PEQUENA } else { LARGURA };
    let k = largura / cabe;
    let desenho = if largura < 160.0 {
        let mut s = Shape::new().view_box(NOME.0, NOME.1);
        for p in tracos(&CORPO_PEQUENO, &CORPOS) { s = s.fill_path(p, tinta(dark)); }
        for p in tracos(&ANEIS_PEQUENOS, &FATIAS) { s = s.fill_path(p, azul(dark)); }
        canvas(s).size(NOME.0 * k, NOME.1 * k).dir(Direction::Ltr).unmirrored()
    } else {
        nome(k, dark, ANEIS.len())
    };
    el().key("quati-marca").size(largura, NOME.1 * k).dir(Direction::Ltr).role("img").label("Quati Code")
        .child(desenho.absolute(-(NOME.0 - cabe) / 2.0 * k, 0.0))
}

/// Só o símbolo, num quadrado de `lado` pontos.
pub fn simbolo(lado: f32, dark: bool) -> El {
    static GRANDE: OnceLock<Vec<Path>> = OnceLock::new();
    static PEQUENO: OnceLock<Vec<Path>> = OnceLock::new();
    let ps = if lado > 48.0 { tracos(&SIMBOLO, &GRANDE) } else { tracos(&SIMBOLO_PEQUENO, &PEQUENO) };
    let mut s = Shape::new().view_box(LADO, LADO);
    for (i, p) in ps.iter().enumerate() {
        s = s.fill_path(p, if i == 0 { tinta(dark) } else { azul(dark) });
    }
    canvas(s).size(lado, lado).dir(Direction::Ltr).unmirrored()
}

/// O que o mascote está fazendo.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Pose {
    Anda,
    Fareja,
    Dorme,
    /// De pé e imóvel, também para quem pede menos movimento.
    Parado,
    /// De pé, abanando o rabo de vez em quando.
    Descansa,
}

/// O corpo parado com o rabo da passada: quieto quase o tempo todo, com dois abanos no fim.
const DESCANSA: [[&str; 3]; 8] = {
    let [corpo, sombra, rabo] = PARADO[0];
    let quieto = [corpo, sombra, rabo];
    let abana = [corpo, sombra, ANDA[4][2]];
    [quieto, quieto, quieto, quieto, quieto, abana, quieto, abana]
};

/// Os quadros de uma camada num ícone só, um aceso por vez. O Rune para a animação quando o sistema
/// pede menos movimento, e aí fica o primeiro quadro.
fn camada(quadros: &[[&'static str; 3]], cor: usize, passo: f32, vira: bool) -> Icon {
    let n = quadros.len();
    let corpo: String = quadros.iter().enumerate().map(|(i, q)| {
        if n == 1 { return format!(r#"<path d="{}" fill="currentColor"/>"#, q[cor]); }
        let acende: Vec<&str> = (0..n).map(|j| if i == j { "1" } else { "0" }).collect();
        format!(
            r#"<path d="{}" fill="currentColor" opacity="{}"><animate attributeName="opacity" calcMode="discrete" values="{}" dur="{:.2}s" repeatCount="indefinite"/></path>"#,
            q[cor], u8::from(i == 0), acende.join(";"), passo * n as f32,
        )
    }).collect();
    // A folha é de 26 por 18, e o ícone é quadrado: 4 de folga em cima e embaixo.
    let lugar = if vira { "translate(26 4) scale(-1 1)" } else { "translate(0 4)" };
    Icon { name: "quati", view: 26.0, body: Box::leak(format!(r#"<g transform="{lugar}">{corpo}</g>"#).into_boxed_str()) }
}

/// O quati de pixel, com 26 por 18 pontos vezes `escala`, que tem de ser inteira.
pub fn mascote(p: &Pal, pose: Pose, escala: u8) -> El {
    quati(p, pose, f32::from(escala), false)
}

/// De costas, ele olha para a esquerda e vem sem o rabo, que quem chama desenha.
fn quati(p: &Pal, pose: Pose, e: f32, de_costas: bool) -> El {
    static FOLHAS: [OnceLock<[Icon; 3]>; 10] = [const { OnceLock::new() }; 10];
    let (quadros, passo): (&[[&str; 3]], f32) = match pose {
        Pose::Anda => (&ANDA, 0.09),
        Pose::Fareja => (&FAREJA, 0.15),
        Pose::Dorme => (&DORME, 0.38),
        Pose::Parado => (&PARADO, 1.0),
        Pose::Descansa => (&DESCANSA, 0.3),
    };
    let folha = FOLHAS[pose as usize + if de_costas { 5 } else { 0 }].get_or_init(|| [0, 1, 2].map(|c| camada(quadros, c, passo, de_costas)));
    let sombra = Color::srgb(if p.dark { 0x8b_95b5 } else { 0x7c_84a0 });
    let mut m = el().size(26.0 * e, 18.0 * e).a11y_hidden().unmirrored();
    for (i, cor) in [tinta(p.dark), sombra, azul(p.dark)].into_iter().enumerate().take(if de_costas { 2 } else { 3 }) {
        m = m.child(icon(&folha[i], 26.0 * e).color(cor).absolute(0.0, -4.0 * e));
    }
    m
}

/// Quantos anéis o rabo tem no máximo.
pub const ANEIS_DO_RABO: usize = RABO.len();
/// A grade do rabo deitado.
pub const GRADE_DO_RABO: (f32, f32) = (44.0, 12.0);
/// Onde o anel `i` termina na grade.
fn fim(i: usize) -> f32 {
    let [x, _, w, _] = RABO[i.min(RABO.len() - 1)];
    f32::from(x) + f32::from(w)
}

/// O rabo quieto: `acesos` anéis na cor `cor` e o resto, até `todos`, apagado.
pub fn rabo_quieto(cor: Color, apagado: Color, acesos: usize, todos: usize, k: f32) -> El {
    let mut m = el().size(fim(todos.max(1) - 1) * k, GRADE_DO_RABO.1 * k).a11y_hidden().unmirrored();
    for (i, [x, y, w, h]) in RABO.iter().take(todos).enumerate() {
        m = m.child(el().absolute(f32::from(*x) * k, f32::from(*y) * k).size(f32::from(*w) * k, f32::from(*h) * k)
            .fill(if i < acesos { cor } else { apagado }));
    }
    m
}

/// O rabo com `acesos` anéis, balançando mais a cada um. `nivel` diz de 0 a 1 o quanto ele se agita,
/// para o último nível de qualquer modelo ser o mais animado.
fn rabo(cor: Color, acesos: usize, nivel: f32, k: f32) -> El {
    static FEITOS: OnceLock<std::sync::Mutex<std::collections::HashMap<(usize, usize), &'static Icon>>> = OnceLock::new();
    let acesos = acesos.min(RABO.len());
    let grau = ((nivel.clamp(0.0, 1.0) * (BALANCO.len() - 1) as f32).round()) as usize;
    let mut feitos = FEITOS.get_or_init(Default::default).lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let folha = *feitos.entry((acesos, grau)).or_insert_with(|| {
        let (amplitude, passo) = BALANCO[grau];
        let corpo: String = RABO[..acesos].iter().enumerate().map(|(i, [x, y, w, h])| {
            let peso = ((i + 1) as f32 / RABO.len() as f32).powf(0.7);
            let ys: Vec<String> = (0..8).map(|f| {
                let onda = (std::f32::consts::TAU * f as f32 / 8.0 - 0.75 * i as f32).sin();
                format!("{}", (amplitude * peso * onda).round() + f32::from(*y))
            }).collect();
            format!(r#"<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="currentColor"><animate attributeName="y" calcMode="discrete" values="{}" dur="{:.2}s" repeatCount="indefinite"/></rect>"#, ys.join(";"), passo * 8.0)
        }).collect();
        Box::leak(Box::new(Icon { name: "quati-rabo", view: 44.0, body: Box::leak(format!(r#"<g transform="translate(0 16)">{corpo}</g>"#).into_boxed_str()) }))
    });
    el().size(GRADE_DO_RABO.0 * k, GRADE_DO_RABO.1 * k).a11y_hidden().unmirrored().child(icon(folha, 44.0 * k).color(cor).absolute(0.0, -16.0 * k))
}

/// O sinal de "trabalhando" dos lugares pequenos: quatro anéis de rabo que balançam.
pub fn ocupado(quieto: bool) -> &'static Icon {
    static FEITOS: [OnceLock<Icon>; 2] = [const { OnceLock::new() }; 2];
    FEITOS[usize::from(quieto)].get_or_init(|| {
        let corpo: String = [(0.5, 5.5, 3.5, 5.0), (5.0, 5.75, 3.0, 4.5), (9.0, 6.0, 2.75, 4.0), (12.75, 6.5, 2.5, 3.0)].iter().enumerate().map(|(i, (x, y, w, h))| {
            let ys: Vec<String> = (0..8).map(|f| format!("{:.2}", y + 1.1 * i as f32 * (std::f32::consts::TAU * f as f32 / 8.0 - 0.8 * i as f32).sin())).collect();
            let anima = if quieto { String::new() } else { format!(r#"<animate attributeName="y" calcMode="discrete" values="{}" dur="0.9s" repeatCount="indefinite"/>"#, ys.join(";")) };
            format!(r#"<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="currentColor">{anima}</rect>"#)
        }).collect();
        Icon { name: "quati-ocupado", view: 16.0, body: Box::leak(corpo.into_boxed_str()) }
    })
}

/// Sessões rodando, uma por anel, de pé como o rabo do logo.
pub fn aneis(p: &Pal, n: usize) -> El {
    let mut r = rune::row().gap(2.0).center_y().a11y_hidden();
    for _ in 0..n { r = r.child(el().size(3.0, 10.0).fill(p.accent)); }
    r
}

/// O nome de um nível de raciocínio em português; nos outros idiomas fica o do modelo.
pub fn nome_do_nivel(nivel: &str) -> Option<&'static str> {
    if quati_i18n::locale().id() != "br" { return None; }
    Some(match nivel {
        "off" | "none" => "Desligado",
        "thinking" => "Ligado",
        "minimal" => "Mínimo",
        "low" => "Baixo",
        "medium" => "Médio",
        "high" => "Alto",
        "xhigh" => "Muito alto",
        "max" => "Máximo",
        "build" => "Construir",
        "plan" => "Planejar",
        _ => return None,
    })
}

/// Os níveis de raciocínio de um modelo, do menor ao maior, contados em anéis de rabo.
#[derive(Clone, Copy)]
struct Escala { niveis: usize, desliga: bool }

impl Escala {
    fn de(niveis: &[String]) -> Self {
        Self { niveis: niveis.len(), desliga: niveis.first().is_some_and(|n| matches!(n.as_str(), "off" | "none")) }
    }
    fn aneis(self) -> usize { (self.niveis - usize::from(self.desliga)).clamp(1, RABO.len()) }
    /// Quantos anéis acende o nível `i`: nenhum no que desliga, todos no último.
    fn acesos(self, i: usize) -> usize {
        let de = self.niveis - usize::from(self.desliga);
        let n = i + 1 - usize::from(self.desliga);
        if de <= RABO.len() { n } else { (n * RABO.len()).div_ceil(de) }
    }
    /// O nível cujo anel está em `x`, em pontos da grade contados da base do rabo.
    fn em(self, x: f32) -> usize {
        (0..self.niveis).find(|&i| match self.acesos(i) { 0 => x < 0.0, n => x < fim(n - 1) + 1.0 }).unwrap_or(self.niveis - 1)
    }
}

/// Um rabo pequeno e quieto para o botão que abre a barra.
pub fn medida(p: &Pal, niveis: &[String], atual: Option<usize>) -> El {
    let e = Escala::de(niveis);
    rabo_quieto(p.accent, p.text.alpha(0.2), atual.map_or(0, |i| e.acesos(i)), e.aneis(), 0.5)
}

/// O tamanho da barra com `k` pontos por pixel do desenho.
pub fn tamanho_da_barra(k: f32) -> (f32, f32) { ((COSTAS + GRADE_DO_RABO.0) * k, 19.0 * k) }

/// Onde o rabo sai do quati de costas, na folha de 26.
const COSTAS: f32 = 22.0;

/// A barra de raciocínio: um quati de costas com o rabo esticado, que se puxa. Cada nível acende um
/// anel e agita mais o quati, que dorme com o raciocínio desligado e corre no último nível. Quem
/// chama trata as teclas, porque o foco costuma ficar na busca.
pub fn barra<S: 'static>(p: &Pal, rotulo: &'static str, niveis: &[String], atual: Option<usize>, k: f32, escolhe: impl Fn(&mut S, &str, &mut rune::Tx) + 'static) -> El {
    let e = Escala::de(niveis);
    let acesos = atual.map_or(0, |i| e.acesos(i));
    let nivel = match atual { Some(i) if e.niveis > 1 => i as f32 / (e.niveis - 1) as f32, Some(_) => 1.0, None => 0.0 };
    let pose = match atual {
        Some(_) if acesos == 0 => Pose::Dorme,
        Some(i) if i + 1 == e.niveis && e.niveis > 2 => Pose::Anda,
        Some(_) if nivel > 0.5 => Pose::Fareja,
        _ => Pose::Parado,
    };
    let (w, h) = tamanho_da_barra(k);
    let nomes: Vec<String> = niveis.to_vec();
    let nome = atual.map_or_else(|| quati_i18n::t!("common.default").to_owned(), |i| quati_kit::model::effort_label(&niveis[i]));
    let base = if pose == Pose::Dorme { 8.0 } else { 5.0 } * k;
    let mut b = el().key("quati-barra").size(w, h).role("slider").label_static(rotulo)
        .range_value(atual.unwrap_or(0) as f64, 0.0, (e.niveis - 1) as f64).range_step(1.0).a11y_value(nome)
        .preserve_focus_on_press(true).unmirrored()
        .child(quati(p, pose, k, true).absolute(0.0, k))
        .child(rabo_quieto(Color::TRANSPARENT, p.text.alpha(0.14), acesos, e.aneis(), k).absolute(COSTAS * k, base));
    if acesos > 0 {
        b = b.child(rabo(azul(p.dark), acesos, nivel, k).absolute(COSTAS * k, base));
    }
    b.on_drag(move |s: &mut S, g: &mut rune::Drag, tx: &mut rune::Tx| {
        if !matches!(g.phase, rune::Phase::Down | rune::Phase::Move) { return; }
        let i = e.em(g.x / k - COSTAS);
        // O mesmo nível de antes não refaz nada: a mão ainda está no mesmo anel.
        if g.phase == rune::Phase::Move && g.data == i as f32 + 1.0 { return tx.live_only(); }
        g.data = i as f32 + 1.0;
        tx.instant();
        escolhe(s, &nomes[i], tx);
    })
}
