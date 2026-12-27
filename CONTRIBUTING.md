# Contribuir com o Quati

Issues e pull requests são bem-vindos, em português ou inglês.

- Antes de uma mudança grande, abra uma issue para combinar o caminho.
- O que é nosso fica em arquivos próprios sempre que dá, para o Quati continuar recebendo as
  atualizações do opencode. Um defeito que também existe no opencode é melhor corrigir
  [lá](https://github.com/anomalyco/opencode) primeiro.
- No que é nosso, use só o [Bun](https://bun.sh) para pacotes e scripts, sem npm. O Quati continua
  abrindo projetos em npm, pnpm e yarn normalmente.
- As regras de código do app desktop estão em [packages/desktop/AGENTS.md](packages/desktop/AGENTS.md).
- Ao trazer código de outro projeto, mantenha a licença e o aviso de copyright dele em
  [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Trazer uma versão nova do opencode

A história deste repositório começa no código do opencode v2.6.7, sem os commits anteriores, então um
merge comum não acha um ponto em comum. Num clone só seu, diga ao Git de onde o primeiro commit veio e
traga a versão nova num commit só:

```sh
git remote add opencode https://github.com/anomalyco/opencode
git fetch opencode --tags
git replace --graft "$(git rev-list --max-parents=0 main)" v2.6.7
git merge --squash v2.7.0
git commit -m "chore: trazer o opencode v2.7.0"
```

Nas versões seguintes, ligue também o commit que trouxe a última, antes do merge:
`git replace --graft <commit> <commit>^ v2.7.0`. O `git replace` vale só no seu clone: não envie
`refs/replace` nem os commits do opencode para cá.
