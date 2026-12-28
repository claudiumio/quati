<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/quati-code-fundo-escuro.svg">
    <img src=".github/assets/quati-code-fundo-claro.svg" alt="Quati Code" width="320">
  </picture>
</h1>

<p align="center">Um coding agent brasileiro e de código aberto, com app próprio para o computador.</p>

<p align="center"><strong>Português</strong> | <a href="README.en.md">English</a></p>

<p align="center">
  <img src=".github/assets/tela-pedido-claro.png" alt="O Quati leu um arquivo, editou outro e pergunta: Posso rodar este comando? bun test" width="820">
</p>

Você abre um projeto, diz o que quer, e o Quati lê o código, edita os arquivos e roda os comandos. Ele fala
português, em primeira pessoa, e pergunta antes de rodar um comando, abrir a internet ou sair da pasta do projeto.

- **Seu modelo, sua chave.** Dezenas de provedores, ou um modelo que roda no seu computador com
  [Ollama](https://ollama.com) ou LM Studio. Não há conta do Quati nem servidor nosso no meio.
- **Você vê o que ele vai fazer.** O pedido mostra o comando, a pasta e o que ele muda. Apagar arquivo pede dois
  cliques.
- **Tudo num lugar.** O diff, o terminal e a conversa ficam na mesma janela.
- **App nativo.** Escrito em Rust, sem Electron.

> [!WARNING]
> É a primeira versão. Use em projetos com git, e confira o diff antes de confiar.

<p align="center">
  <img src=".github/assets/tela-revisao-escuro.png" alt="A conversa à esquerda e o diff do arquivo editado à direita, no tema escuro" width="820">
</p>

<p align="center"><sub>Telas do app de verdade, gravadas com um modelo de ensaio que segue um roteiro.</sub></p>

## Instalar

Baixe o arquivo do seu sistema na [página de versões](https://github.com/claudiumio/quati/releases):

| Sistema | Arquivo |
| --- | --- |
| Mac com Apple silicon (M1 ou mais novo) | `quati-code-*-mac-arm64.dmg` |
| Windows 10 ou 11 | `quati-code-*-windows-x64.exe` |
| Debian, Ubuntu e parecidos | `quati-code-*-linux-x64.deb` |
| Outras distribuições de Linux | `quati-code-*-linux-x64.AppImage` ou `.tar.gz` |

Se ainda não houver nenhuma versão lá, os mesmos arquivos saem do GitHub Actions, e baixar pede uma conta no GitHub:
abra [Actions › Apps](https://github.com/claudiumio/quati/actions/workflows/apps.yml?query=branch%3Amain+is%3Asuccess), a
execução mais recente, e pegue o do seu sistema em **Artifacts**.

### Canal de desenvolvimento

O **Quati Dev** é compilado a cada merge na `main` e se atualiza sozinho pelo canal `dev`, sem esperar uma versão
estável. Os arquivos ficam no bucket [dev](https://github.com/claudiumio/quati/releases/tag/dev) com nome fixo
(`quati-dev-macos-arm64.dmg`, `quati-dev-windows-x64-setup.exe`, `quati-dev-linux-x64.AppImage` etc.), sem release nem
notas por mudança: o app mostra o que mudou no próprio aviso de atualização. Para a primeira instalação, baixe o
instalador em **Assets**.

### macOS (Apple silicon, 13 ou mais novo)

Macs com Intel ficaram de fora: a Apple encerrou o suporte a eles (macOS 26 foi a última versão para essas máquinas),
então o app não é mais compilado para x64.

Abra o `.dmg` e arraste **Quati Code** para **Aplicativos**. O app ainda não tem a assinatura paga da Apple, então o
macOS bloqueia a primeira abertura:

1. Abra o app. O macOS avisa que não pôde verificar. Clique em **OK**, sem mover para o Lixo.
2. Vá em **Ajustes do Sistema › Privacidade e Segurança**, desça até o aviso do Quati Code e clique em
   **Abrir Mesmo Assim**.

Se preferir o Terminal, isto faz o mesmo:

```sh
xattr -dr com.apple.quarantine "/Applications/Quati Code.app"
```

Para desinstalar, feche o app e mova-o para o Lixo.

### Windows (10 ou mais novo, x64)

Abra o instalador. Ele também não é assinado: no aviso do SmartScreen, clique em **Mais informações** e em **Executar
assim mesmo**. Não pede senha de administrador e põe o Quati Code no menu Iniciar.

Para desinstalar, use **Configurações › Aplicativos**. As conversas e as configurações ficam em `%APPDATA%\quati.stable`
e em `%USERPROFILE%\.local\share\quati`.

### Linux (x64)

No Debian, no Ubuntu e parecidos:

```sh
sudo apt install ./quati-code-*-linux-x64.deb
```

Nas outras distribuições, o `.AppImage` abre sem instalar:

```sh
chmod +x quati-code-*-linux-x64.AppImage
./quati-code-*-linux-x64.AppImage
```

Ou descompacte o `.tar.gz` e rode o que está em `bin/`. Para desinstalar o `.deb`, `sudo apt remove quati-code`.

### Se o servidor não abrir

O app avisa quando o servidor do Quati fecha logo ao abrir. Se isso acontecer sempre num computador antigo, a causa
provável é o processador: no Windows e no Linux x64, o servidor precisa de AVX2, que existe desde 2013 nos Intel
Core e 2015 nos AMD. Se o seu é mais novo do que isso, [conte para a gente](https://github.com/claudiumio/quati/issues).

## Primeiros passos

1. Clique em **Conectar um provedor**, escolha o seu e cole a chave de API. Se o Quati achar uma chave neste
   computador, ele oferece, e só usa se você escolher.
2. Abra a pasta do projeto e diga o que quer.

**Com o Ollama**, deixe-o aberto: o Quati acha os modelos sozinho. Um agente precisa de um modelo que saiba usar
ferramentas e de mais contexto do que o Ollama dá por padrão:

```sh
ollama pull qwen3:8b
OLLAMA_CONTEXT_LENGTH=32768 ollama serve
```

Pelo terminal, o comando é `quati`. Ele vem no `.deb` do Linux.

## O que funciona e o que falta

**Funciona**

- Conversar, ler, editar, rodar comandos, pedir permissão, ver e revisar o diff.
- Pull requests do projeto separados em prontos, bloqueados, esperando e mergeados, com conversa, mudanças e checks. Dá
  para comentar e fazer merge. Usa o [`gh`](https://cli.github.com) que você já tem, e só depois que você liga. A barra
  lateral é uma lista de threads, e a que tem PR mostra `#123` no fim da linha: clicar abre o PR na aba **GitHub**.
- Gráficos de linha e de barra na conversa, quando o modelo tem números para mostrar.
- Conectar provedores por chave de API e modelos locais.
- Várias sessões por projeto, em seções suas, cada uma no seu worktree se você quiser (**Preferências > Worktree**).
- Projetos, terminais, skills, servidores MCP, plugins em JavaScript e modo de código completo, que já vem ligado: em
  **Preferências** dá para deixar só MCP e plugins, ou desligar.
- Temas, esforço de raciocínio, preço e contexto na escolha do modelo, e em quantos tokens a conversa compacta
  (**Modelos**). Português e inglês.

**Ainda não**

- Assinatura da Apple e da Microsoft; atualização automática só no app Quati Dev.
- Entrar com a conta de assinatura do GitHub Copilot, do ChatGPT e parecidos. Use uma chave de API.
- Navegador dentro do app, prévia de Office, SSH, WSL e pareamento com o celular.
- Terminal em português: por enquanto, só o app fala a nossa língua.

**A seguir**

- [ ] Vários agentes no mesmo trabalho, sem um pisar no arquivo do outro.
- [ ] Outros visuais na conversa, como diagramas e páginas.

## O que ele pergunta antes

| Sem perguntar | Pergunta antes |
| --- | --- |
| Ler, procurar e editar arquivos do projeto | Rodar qualquer comando, até os que só leem |
| Usar as suas skills e chamar outros agentes, que seguem estas mesmas regras | Abrir uma página ou buscar na internet |
| Criar um worktree para uma sessão nova | Mexer fora da pasta do projeto, menos nas pastas temporárias e nas dele |
| | Ler um `.env` |
| | Usar uma ferramenta de um servidor MCP |
| | Editar o que muda estas regras: `quati.json`, `.quati/`, `.agents/`, `.claude/` e `.git/` |

**Permitir uma vez** vale só para aquele pedido. **Sempre permitir** guarda a regra para o projeto. Em **Preferências**,
dá para aceitar tudo sozinho; vem desligado. No terminal, `quati run` não tem para quem perguntar: ele recusa o que
pediria, a não ser com `--auto`.

> [!IMPORTANT]
> Só abra projetos em que você confia. Um `quati.json` dentro do projeto pode afrouxar estas regras, e os servidores MCP
> dele começam a rodar quando você abre a pasta, sem pedido.

## Privacidade

O Quati não tem telemetria, conta nem serviço próprio. Sem você pedir, ele só acessa:

| O quê | Quando |
| --- | --- |
| Portas 11434, 1234 e 8000 do seu próprio computador | Para achar o Ollama, o LM Studio e o vLLM |
| `github.com` | Uma vez, para baixar o [ripgrep](https://github.com/BurntSushi/ripgrep), se você não o tiver |
| `github.com` e `raw.githubusercontent.com` | No terminal, para baixar as cores de código de algumas linguagens, quando aparecem |

O resto depende de você: o provedor que conectou, a busca na internet, as páginas que o agente abre, os servidores
MCP, os plugins, e o Bun, quando um plugin seu tem dependências. As conversas e as chaves ficam no seu computador.

O Quati **não isola** o agente do resto da máquina. O pedido de permissão ajuda a acompanhar o que ele faz, mas não é
uma barreira de segurança. Para isolar, use um contêiner ou uma máquina virtual.

### Coautoria de commits

Quando o agente roda `git commit` ou `rtk git commit`, o Quati acrescenta
`Co-authored-by: quaticode[bot]` à mensagem, e o comando já aparece assim no pedido de permissão.
O autor continua sendo você. O crédito será público se você publicar o commit. Para desativar,
defina `QUATI_COAUTHOR_ID` vazia no ambiente do servidor.
Isso não altera o Git global, comandos manuais, scripts, aliases ou commits de `--fixup` e `--squash`.

## Compilar

Precisa do [Rust](https://rustup.rs), do [Bun](https://bun.sh) e do [Zig 0.16](https://ziglang.org/download/).

```sh
bun install
script/rodar.sh
```

O script compila o servidor, compila o app e abre. A primeira vez demora; depois, só o que mudou é refeito.

O Linux também precisa das bibliotecas listadas em [apps.yml](.github/workflows/apps.yml). Os pacotes prontos saem
desse mesmo arquivo.

## Contribuir

Issues e pull requests são bem-vindos, em português ou inglês. Comece pelo [CONTRIBUTING.md](CONTRIBUTING.md). Achou
uma falha de segurança? Veja o [SECURITY.md](SECURITY.md).

## Créditos

O Quati Code é um projeto de [Claudio](https://github.com/claudiumio): um coding agent feito no Brasil, em português
desde o começo e aberto para quem quiser usar, mudar e melhorar. O nome vem do quati, que anda em bando, fareja tudo e
usa o rabo listrado para ninguém se perder. É ele que anda na tela enquanto o agente trabalha.

Ele não começou do zero:

- **[opencode](https://github.com/anomalyco/opencode)**, da Anomaly (MIT). O Quati nasceu como um fork da versão
  2.6.7. O servidor, as ferramentas e boa parte do app foram escritos pelos
  [autores do opencode](https://github.com/anomalyco/opencode/graphs/contributors).
- **[Rune](https://github.com/anomalyco/rune)** e **[PsychoScript](https://github.com/anomalyco/psychoscript)**, também
  da Anomaly (MIT). O Rune desenha o app, e o PsychoScript roda os plugins. Este repositório guarda uma cópia fixa dos
  dois.
- **[T3 Code](https://github.com/pingdotgg/t3code)**, da T3 Tools Inc. (MIT). Inspira a tela de pull requests, os
  visuais na conversa e a organização das threads.
- **[OpenTUI](https://github.com/anomalyco/opentui)**, também da Anomaly (MIT), na versão de terminal.
- **[Ghostty](https://github.com/ghostty-org/ghostty)** (MIT), nos terminais.
- **[models.dev](https://models.dev)** (MIT), na lista de modelos e preços.
- **[Instrument Sans](https://github.com/Instrument/instrument-sans)** e
  **[Spline Sans Mono](https://github.com/SorkinType/SplineSansMono)** (OFL 1.1), nas letras.

Os avisos de copyright e as outras bibliotecas estão em [LICENSE](LICENSE),
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) e
[packages/desktop/THIRD_PARTY_NOTICES.md](packages/desktop/THIRD_PARTY_NOTICES.md).

O Quati é independente. Não é feito, mantido nem endossado pela Anomaly, pela equipe do opencode ou pela T3 Tools Inc.

## Licença

[MIT](LICENSE).
