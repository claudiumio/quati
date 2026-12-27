<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/quati-code-fundo-escuro.svg">
    <img src=".github/assets/quati-code-fundo-claro.svg" alt="Quati Code" width="320">
  </picture>
</h1>

<p align="center">Um coding agent brasileiro e de código aberto.</p>

<p align="center"><strong>Português</strong> | <a href="README.en.md">English</a></p>

> **Créditos.** O Quati foi feito em cima do [opencode](https://github.com/anomalyco/opencode), da
> Anomaly: ele parte do código da versão 2.6.7, e quase tudo aqui foi escrito pelos
> [autores do opencode](https://github.com/anomalyco/opencode/graphs/contributors). Ele se baseia também
> no [T3 Code](https://github.com/pingdotgg/t3code), da T3 Tools Inc., para a tela de pull requests, os
> visuais no chat e a organização de threads que ainda vão entrar. Os dois são MIT, e os avisos de
> copyright estão em [LICENSE](LICENSE) e [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
>
> O Quati é um projeto independente e não oficial. Não é feito, mantido nem endossado pela Anomaly,
> pela equipe do opencode ou pela T3 Tools, Inc.

## Em que pé está

Começo do projeto. Ainda não há instalador, e por enquanto ele faz o que o opencode faz, com outra cara.
O app desktop é escrito em Rust com [Rune](https://github.com/anomalyco/rune).

**Funciona**

- O app compila e abre no Linux, com nome, pasta de dados e endereço `quati://` próprios.
- Uma conversa inteira passou no teste com um modelo simulado: ler, editar, pedir aprovação e rodar os testes.
- O atualizador do opencode fica desligado, para não instalar o opencode por cima.

**Ainda não**

- [ ] Servidor próprio: o app precisa do `opencode` instalado.
- [ ] Testes no macOS e no Windows, e instaladores.
- [ ] Interface própria, em andamento.
- [ ] Pull requests: lista por estado na barra lateral e tela completa com diff, comentários e checks.
- [ ] Gráficos no chat, agentes orquestrados por script com um worktree para cada, temas importados.

A linha de comando, o site e parte dos textos do app ainda são os do opencode e usam o nome dele.

## Rodar a partir do código

Precisa do [Rust](https://rustup.rs) e do [Bun](https://bun.sh). O app usa o opencode como servidor, e o Bun o instala:

```sh
bun add -g @opencode/cli
cd packages/desktop
scripts/dev-fast.sh
```

## Licença

[MIT](LICENSE).
