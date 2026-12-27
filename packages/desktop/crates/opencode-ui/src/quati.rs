//! A marca do Quati, num lugar só, para as atualizações do opencode não mexerem nela. Ocupa a mesma
//! caixa de 234x42 unidades da marca original, com as cinco letras centradas.

use rune::{Color, Direction, El, el};

/// Um bloco de letra: x, y, largura, altura e se é sombra.
pub type Block = (u8, u8, u8, u8, bool);

/// As letras q, u, a, t, i, cada uma na própria célula de 42 de altura.
pub const LETTERS: [&[Block]; 5] = [
    &[(0, 6, 24, 6, false), (0, 12, 6, 24, false), (18, 12, 6, 30, false), (6, 30, 12, 6, false), (6, 18, 12, 12, true)],
    &[(0, 6, 6, 30, false), (18, 6, 6, 30, false), (6, 30, 12, 6, false), (6, 18, 12, 12, true)],
    &[(0, 6, 24, 6, false), (18, 12, 6, 24, false), (0, 18, 18, 6, false), (0, 24, 6, 12, false), (6, 30, 12, 6, false), (6, 24, 12, 6, true)],
    &[(6, 0, 6, 6, false), (0, 6, 18, 6, false), (6, 12, 6, 24, false), (12, 30, 6, 6, false), (12, 18, 6, 12, true)],
    &[(0, 0, 6, 6, false), (0, 12, 6, 24, false)],
];

/// Onde cada letra começa na caixa de 234 unidades.
pub const OFFSETS: [f32; 5] = [57.0, 87.0, 117.0, 147.0, 171.0];

/// O contorno de cada letra, nas mesmas posições de [`LETTERS`].
pub const OUTLINES: [&str; 5] = [
    "M75 12H63V30H75V12ZM81 42H75V36H57V6H81V42Z",
    "M87 6H93V30H105V6H111V36H87V6Z",
    "M123 24V30H135V24H123ZM141 36H117V18H135V12H117V6H141V36Z",
    "M153 0H159V6H165V12H159V30H165V36H153V12H147V6H153V0Z",
    "M171 0H177V6H171V0ZM171 12H177V36H171V12Z",
];

/// A marca com `k` pontos por unidade: letras em `stem`, sombras em `weak`.
pub fn logo(k: f32, stem: Color, weak: Color) -> El {
    let mut logo = el().size(234.0 * k, 42.0 * k).dir(Direction::Ltr);
    for (letter, x0) in LETTERS.iter().zip(OFFSETS) {
        for &(x, y, w, h, shadow) in *letter {
            logo = logo.child(
                el().absolute((x0 + f32::from(x)) * k, f32::from(y) * k)
                    .size(f32::from(w) * k, f32::from(h) * k)
                    .fill(if shadow { weak } else { stem }),
            );
        }
    }
    logo
}
