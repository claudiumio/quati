<h1 align="center">Quati</h1>

<p align="center">Um coding agent brasileiro e de código aberto.</p>

<p align="center"><strong>Português</strong> | <a href="README.en.md">English</a></p>

> **Créditos.** O Quati é um fork do [opencode](https://github.com/anomalyco/opencode), da Anomaly,
> e usa o [T3 Code](https://github.com/pingdotgg/t3code), da T3 Tools Inc., como base para a tela de
> pull requests, os visuais no chat e a organização de threads. Os dois projetos são MIT, e os avisos
> de copyright estão em [LICENSE](LICENSE) e [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
>
> O Quati é um projeto independente e não oficial. Não é feito, mantido nem endossado pela Anomaly,
> pela equipe do opencode ou pela T3 Tools, Inc.

## Em que pé está

Começo do projeto, ainda sem instalador. O app desktop é escrito em Rust com
[Rune](https://github.com/anomalyco/rune), e o que é nosso entra como plugin sempre que dá.

- [x] App com a marca do Quati
- [ ] Pull requests: lista por estado na barra lateral e tela completa com diff, comentários e checks
- [ ] Gráficos no chat, agentes orquestrados por script com um worktree para cada, temas importados

## Rodar a partir do código

Precisa do [Rust](https://rustup.rs) e, por enquanto, do `opencode` instalado, que o app usa como servidor.

```sh
cd packages/desktop
scripts/dev-fast.sh
```

## Licença

[MIT](LICENSE).
