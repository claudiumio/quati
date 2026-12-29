# Lista de skills com teto de tokens

## Por quê

A lista de skills é a maior parte do custo inicial de uma sessão com muitas skills: ~34 mil de ~39 mil tokens com 288 skills. Instalar mais skills não deve encarecer quase nada o começo da conversa.

## Como o modelo reconhece uma skill

- O ID é o nome da pasta do `SKILL.md` (`skills/code-review/SKILL.md` → `code-review`), ou o nome do arquivo para um `.md` solto na raiz da fonte. Skills de MCP usam `<servidor>:<nome>`. O `name` do frontmatter não muda o ID.
- O modelo compara o texto do ID com o pedido. Funciona com `code-review`; não funciona com `customize` ou `status`, que precisam de um resumo.

## Desenho

1. Uma linha por skill: `- id: resumo`. O resumo é o corte de 60 caracteres do #43. Sem XML e sem repetir o `name`.
2. A lista tem um teto de 2.000 tokens (`Token.estimate`), sem contar o texto de introdução:
   - todos os IDs entram primeiro;
   - o que sobra do teto paga resumos, dos IDs mais curtos para os mais longos, porque os curtos costumam dizer menos;
   - se nem os IDs couberem, a lista para no teto e informa quantas skills ficaram de fora.
3. Quando falta algum resumo ou alguma skill, a introdução manda buscar com `skill({ query })` antes de concluir que não existe skill para a tarefa.
4. A busca é a do #43: procura no nome e na descrição completa, devolve até 10 resultados e respeita as permissões.
5. Carregar continua sendo `skill({ id })`.
6. Durante a sessão, skills novas ou alteradas são anunciadas com ID e resumo. O resto da lista não é reenviado, mesmo que a divisão do teto mudasse.

Com as 246 skills de nome distinto da medição: 1.129 tokens só de IDs, 1.995 com 56 resumos. Com 50 skills, todas têm resumo e a lista custa 996.

Fica atrás da flag `skill_lazy`, do #43. Com ela desligada, nada muda.

## Abordagens

- **IDs primeiro, resumos com a sobra (escolhida):** custo limitado, e toda skill continua visível até o teto.
- **Só busca, sem lista:** é o menor custo, mas o modelo tende a esquecer que a skill existe.
- **ID e resumo para todas:** acerta mais, mas custa ~5,8 mil com 288 skills e cresce a cada uma.

A busca de skills não entra no `search` do Code Mode. Ele devolve caminhos que o script pode chamar, e skill não é chamada de dentro de script.

## Fora do escopo

- Skills com o mesmo ID. Hoje a última carregada substitui a anterior sem aviso. Merece um PR próprio.
- `instructions` dos MCPs, corte de resultados e o teste de custo inicial: próximos PRs.

## Testes

- Poucas skills: todas com resumo.
- Muitas skills: todos os IDs presentes, resumos nos mais curtos, total dentro do teto.
- IDs acima do teto: corte e contagem das que faltam.
- Skill adicionada no meio da sessão: só ela é anunciada.
- Flag desligada: saída igual à atual.

## A cargo de quem implementa

O texto exato da introdução e onde fica a função que divide o teto. O trabalho parte dos commits do #43 e muda só o formato da lista.
