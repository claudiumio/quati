//! Quati: o que o menu de projetos mostra a mais.

/// Quati: quantas sessões de um projeto estão rodando e quando ele foi usado.
#[derive(Default)]
pub struct Movimento { pub rodando: usize, pub quando: Option<String> }
