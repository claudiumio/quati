# Peças de terceiros do Quati Code

Este branch guarda cópias fixadas de dois projetos da Anomaly que o app desktop do
[Quati Code](https://github.com/claudiumio/quati) usa para compilar. Assim o build não depende dos
repositórios originais. **Não apague este branch:** o `Cargo.toml` do app aponta para um commit dele.

| Pasta | Origem | Revisão | Licença |
|---|---|---|---|
| `rune/` | [anomalyco/rune](https://github.com/anomalyco/rune), só os crates que o app usa | `591bc516d500` | MIT, em `rune/LICENSE` |
| `psychoscript/` | [anomalyco/psychoscript](https://github.com/anomalyco/psychoscript), só a parte em Rust | `8e22e3f36034` | MIT, em `psychoscript/LICENSE` |

O que o Quati muda no Rune: os cantos na forma do "q" (`rune/crates/rune-el/src/el/visuals/paint.rs`) e
o conjunto de ícones (`rune/themes/opencode/src/icons.rs`). O resto é o código original, sem mexer.

O Quati não é feito, mantido nem endossado pela Anomaly.
