# Lista de skills com teto de tokens

## Por quê

A lista de skills é a maior parte do custo inicial de uma sessão com muitas skills: ~34 mil de ~39 mil tokens com 288 skills. Instalar mais skills não deve encarecer quase nada o começo da conversa.

## Como o modelo reconhece uma skill

- O ID é o nome da pasta do `SKILL.md` (`skills/code-review/SKILL.md` → `code-review`), ou o nome do arquivo para um `.md` solto na raiz da fonte. Skills de MCP usam `<servidor>:<nome>`. O `name` do frontmatter não muda o ID.
- O modelo compara o texto do ID com o pedido. Quando nenhum ID combina, ou o ID é vago (`customize`, `status`), ele busca pela necessidade.

## Desenho

1. A lista inicial tem só os IDs, um por linha, sem `name`, descrição ou XML.
2. A lista tem um teto de 2.000 tokens (`Token.estimate`), sem contar a introdução. Se os IDs não couberem, ela para no teto e informa quantas skills ficaram de fora.
3. O modelo procura a skill certa a cada pedido novo (abaixo).
4. A busca ordena por relevância e aceita correspondência parcial. Procura no ID, no `name` e na descrição completa, devolve até 10 resultados com ID e descrição, e respeita as permissões. Reaproveita a pontuação do `search` do Code Mode (`packages/codemode`) em vez de criar outra. Se a consulta for um ID exato, essa skill vem primeiro.
5. Carregar continua sendo `skill({ id })`.
6. Durante a sessão, skills novas são anunciadas só com o ID, com o mesmo teto: plugins e MCPs carregam depois do início e podem trazer centenas de uma vez. Mudança só de descrição não gera aviso.
7. O terminal mostra a busca como busca. Hoje, uma chamada sem ID ficaria parada em "Loading skill…".

### Procurar a skill a cada pedido

A cada pedido novo do usuário, antes de começar o trabalho, o modelo procura a skill que serve para ele, mesmo que já saiba fazer a tarefa:

1. Se um ID da lista combina claramente, carrega direto.
2. Senão, busca pela necessidade, com palavras-chave em inglês, o idioma da maioria das descrições. Se nada servir, repete no idioma do usuário.
3. Só segue sem skill quando a busca não traz nada que sirva.

Não vale para conversa fiada, para a continuação do mesmo trabalho nem para skill já carregada.

A regra aparece em dois lugares: na introdução da lista e na descrição da ferramenta `skill`. É uma instrução, não uma trava: só um teste com modelos reais mostra o quanto eles obedecem.

### Custo e flag

As 246 skills de nome distinto da medição custam 1.129 tokens, contra ~34 mil tokens das 288 no formato atual. Cada busca custa cerca de 870 tokens (mediana; máximo de 2,2 mil), só quando acontece.

Fica atrás da flag `skill_lazy`, do #43. Com ela desligada, nada muda, nem a ferramenta `skill`. O #43 hoje altera a ferramenta nos dois casos.

### Por que mudar a busca do #43

A do #43 exige que todas as palavras apareçam na descrição. Em 14 pedidos de teste sobre as mesmas skills, ela achou a skill esperada em 4. A pontuação do Code Mode achou 11, todas entre as 3 primeiras. Falharam os 2 pedidos em português, daí a orientação de buscar em inglês, e "review a pull request", que não achou `code-review` porque a descrição dela diz "PR". Nesse caso quem resolve é a lista, onde o ID aparece. É uma amostra pequena, escrita por quem fez o desenho.

## Abordagens

- **Só IDs, mais busca (escolhida):** menor custo com toda skill ainda visível, e uma regra só.
- **IDs e resumos com a sobra do teto:** ajuda nos IDs vagos, mas exige escolher quem ganha resumo. Por uso, não há dados numa instalação nova; pelo tamanho do ID, é um palpite.
- **Só busca, sem lista:** custa menos ainda, mas o modelo tende a esquecer que a skill existe.
- **ID e resumo para todas:** ~5,8 mil tokens com 288 skills, e cresce a cada uma.

As skills não entram no `search` do Code Mode. Ele devolve ferramentas e suas assinaturas, para o script chamar. Uma skill é texto para o modelo ler: carregá-la é uma chamada direta, embora um script também consiga (`tools.skill`). Só a pontuação é compartilhada.

## Fora do escopo

- Skills com o mesmo ID. Hoje a última carregada substitui a anterior sem aviso. Merece um PR próprio.
- O app desktop. Uma busca aparece nele como "Skill", sem o texto buscado.
- `instructions` dos MCPs, corte de resultados e o teste de custo inicial: próximos PRs.

## Testes

- Lista só com IDs, dentro do teto; acima dele, corte e contagem das que faltam.
- Skill adicionada no meio da sessão: só o ID dela é anunciado, com o mesmo teto.
- Busca: pedido em linguagem natural acha a skill certa mesmo com palavras que não estão na descrição.
- Busca: skill negada pela política não aparece.
- Flag desligada: lista e ferramenta iguais às atuais.
- Com um modelo real: quantos pedidos levam à skill certa. Precisa de uma chave de provider.

## A cargo de quem implementa

Como expor a pontuação de `packages/codemode`. O texto exato das instruções está no plano. O trabalho parte dos commits do #43.
