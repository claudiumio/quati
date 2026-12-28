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

## Lançar uma versão

1. Antes da tag, acrescente uma entrada em [`release-notes/prs.json`](release-notes/prs.json) para cada PR mergeado, com título e
   explicação em inglês; as notas do release são geradas a partir dele (`script/release-notes.ts`), junto com a lista de PRs.
2. Com a `main` verde, crie a tag: `git tag v0.1.0 && git push origin v0.1.0`. Uma tag como `v0.2.0-beta.1` sai marcada
   como prévia.
3. O workflow **Apps** compila tudo, testa os instaladores e monta um release em rascunho, com o `SHA256SUMS`.
4. Em **Releases**, leia o rascunho, baixe e abra o do seu sistema, e clique em **Publish release**.

Os apps saem sem assinatura paga até estes segredos existirem em **Settings › Secrets and variables › Actions**. O
workflow só os lê numa tag:

| Segredo | O que é |
| --- | --- |
| `MAC_CERTIFICADO`, `MAC_CERTIFICADO_SENHA` | O certificado "Developer ID Application" em `.p12`, em base64, e a senha dele. Pede a conta paga do Apple Developer Program. |
| `APPLE_ID`, `APPLE_TIME`, `APPLE_SENHA` | A conta da Apple, o Team ID e uma senha de app, para a Apple reconhecer o `.dmg`. |
| `WINDOWS_CERTIFICADO`, `WINDOWS_CERTIFICADO_SENHA` | Um certificado de assinatura de código em `.pfx`, em base64, e a senha dele. |
