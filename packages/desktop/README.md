# App desktop do Quati Code

O app nativo, em Rust, desenhado com o [Rune](https://github.com/anomalyco/rune). Ele conversa com o servidor de
[`packages/cli`](../cli), que vai junto no pacote.

- **Rodar:** `script/rodar.sh`, na raiz do repositório. Depois de mexer no servidor, `script/rodar.sh --servidor`.
- **Regras do código:** [AGENTS.md](AGENTS.md) e [ARCHITECTURE.md](ARCHITECTURE.md).
- **Conferir antes de um PR:** `scripts/guardrails.sh`.
- **O que é nosso:** a aparência fica em `crates/quati-ui/src/{quati,visual}.rs`, os textos em
  `crates/quati-i18n/locales/quati/`, e o pedido de permissão em `crates/session-view/src/dock/pedido.rs`.
- **Licenças:** [LICENSE](LICENSE) e [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
