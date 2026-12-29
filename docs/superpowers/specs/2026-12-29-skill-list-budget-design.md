# Lista de skills com teto de tokens

## Por quê

A lista de skills é a maior parte do custo inicial de uma sessão com muitas skills: ~34 mil de ~39 mil tokens com 288 skills. Instalar mais skills não deve encarecer quase nada o começo da conversa.

## Como o modelo reconhece uma skill

- O ID é o nome da pasta do `SKILL.md` (`skills/code-review/SKILL.md` → `code-review`), ou o nome do arquivo para um `.md` solto na raiz da fonte. Skills de MCP usam `<servidor>:<nome>`. O `name` do frontmatter não muda o ID.
- O modelo compara o texto do ID com o pedido. Quando nenhum ID combina, ou o ID é vago (`customize`, `status`), ele busca pela necessidade.

## Desenho

1. A lista inicial tem só os IDs, um por linha, sem `name`, descrição ou XML.
2. A lista tem um teto de 2.000 tokens (`Token.estimate`), sem contar a introdução. Se os IDs não couberem, ela para no teto e informa quantas skills ficaram de fora.
3. A introdução orienta o modelo: carregar direto quando um ID combina claramente; senão, buscar com `skill({ query })` antes de concluir que não existe skill para a tarefa. A busca usa palavras-chave em inglês, o idioma da maioria das descrições.
4. A busca ordena por relevância e aceita correspondência parcial. Procura no ID, no `name` e na descrição completa, devolve até 10 resultados com ID e descrição, e respeita as permissões. Reaproveita a pontuação do `search` do Code Mode (`packages/codemode`) em vez de criar outra.
5. Carregar continua sendo `skill({ id })`.
6. Durante a sessão, skills novas são anunciadas só com o ID. Mudança só de descrição não gera aviso.

As 246 skills de nome distinto da medição custam 1.129 tokens, contra ~34 mil tokens das 288 no formato atual.

Fica atrás da flag `skill_lazy`, do #43. Com ela desligada, nada muda.

### Por que mudar a busca do #43

A do #43 exige que todas as palavras apareçam na descrição. Em 14 pedidos de teste sobre as mesmas skills, ela achou a skill esperada em 4. Uma busca ordenada por relevância (BM25 simples, feita em script) achou 11, todas entre as 3 primeiras. Os 2 pedidos em português falharam nas duas, daí a orientação de buscar em inglês. É uma amostra pequena, escrita por quem fez o desenho.

## Abordagens

- **Só IDs, mais busca (escolhida):** menor custo com toda skill ainda visível, e uma regra só.
- **IDs e resumos com a sobra do teto:** ajuda nos IDs vagos, mas exige escolher quem ganha resumo. Por uso, não há dados numa instalação nova; pelo tamanho do ID, é um palpite.
- **Só busca, sem lista:** custa menos ainda, mas o modelo tende a esquecer que a skill existe.
- **ID e resumo para todas:** ~5,8 mil tokens com 288 skills, e cresce a cada uma.

As skills não entram no `search` do Code Mode. Ele devolve caminhos que o script pode chamar, e skill não é chamada de dentro de script. Só a pontuação é compartilhada.

## Fora do escopo

- Skills com o mesmo ID. Hoje a última carregada substitui a anterior sem aviso. Merece um PR próprio.
- `instructions` dos MCPs, corte de resultados e o teste de custo inicial: próximos PRs.

## Testes

- Lista só com IDs, dentro do teto; acima dele, corte e contagem das que faltam.
- Skill adicionada no meio da sessão: só o ID dela é anunciado.
- Busca: pedido em linguagem natural acha a skill certa mesmo com palavras que não estão na descrição.
- Busca: skill negada pela política não aparece.
- Flag desligada: saída igual à atual.

## A cargo de quem implementa

O texto exato da introdução e como expor a pontuação de `packages/codemode`. O trabalho parte dos commits do #43.
