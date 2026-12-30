# Lista de skills com teto de tokens

## Por quê

A lista de skills é a maior parte do custo inicial de uma sessão com muitas skills: ~34 mil de ~39 mil tokens com 288 skills. Instalar mais skills não deve encarecer quase nada o começo da conversa.

## Como o modelo reconhece uma skill

- O ID é o nome da pasta do `SKILL.md` (`skills/code-review/SKILL.md` → `code-review`), ou o nome do arquivo para um `.md` solto na raiz da fonte. Skills de MCP usam `<servidor>:<nome>`. O `name` do frontmatter não muda o ID.
- O modelo compara o ID e a descrição curta com o pedido. Quando nenhuma skill combina claramente, ele busca pela necessidade.

## Desenho

1. A lista inicial tem uma linha por skill, `id: descrição curta`, sem `name` nem XML. Descrição de até 100 letras vai inteira. Nas maiores vão dois pedaços: até 40 letras do que a skill faz e até 60 de quando usá-la (a partir de "Use when…" e parecidos).
2. A lista tem um teto de 20.000 tokens (`Token.estimate`), sem contar a introdução. Se não couber, saem primeiro todas as descrições. Se nem os IDs couberem, ela para no teto e informa quantas skills ficaram de fora.
3. O modelo procura a skill certa a cada pedido novo (abaixo).
4. A busca ordena por relevância e aceita correspondência parcial. Procura no ID, no `name` e na descrição completa, devolve até 5 resultados com ID e descrição, e respeita as permissões. Reaproveita a pontuação do `search` do Code Mode (`packages/codemode`) em vez de criar outra. Se a consulta for um ID exato, essa skill vem primeiro.
5. Carregar continua sendo `skill({ id })`.
6. Durante a sessão, skills novas são anunciadas no mesmo formato e com o mesmo teto: plugins e MCPs carregam depois do início e podem trazer centenas de uma vez. Mudança de descrição só gera aviso se mudar a descrição curta.
7. O terminal mostra a busca como busca. Hoje, uma chamada sem ID ficaria parada em "Loading skill…".

### Procurar a skill a cada pedido

A cada pedido novo do usuário, a **primeira chamada** do modelo tem que ser a ferramenta `skill`, antes de ler, rodar ou escrever qualquer coisa, mesmo que já saiba fazer a tarefa:

1. Se uma skill da lista pode servir, carrega pelo ID.
2. Senão, busca pela necessidade, com palavras-chave em inglês, o idioma da maioria das descrições. Se nada servir, repete no idioma do usuário.
3. Só segue sem skill quando a busca não traz nada que sirva.

Não vale para conversa fiada, para a continuação do mesmo trabalho nem para skill já carregada.

A regra aparece na introdução da lista, num lembrete logo depois dela e na descrição da ferramenta `skill`. É uma instrução, não uma trava.

### O que o teste com modelo real mostrou

Sonnet 5.5, 563 skills, cinco tarefas de código que só dão certo com a skill, cinco vezes cada:

| Lista | Regra | Tarefas certas | 1ª chamada |
|---|---|---|---|
| Descrição inteira | olhar a lista antes de começar | 25 de 25 | 109.778 tokens |
| Só IDs | procurar antes de começar | 9 de 25 | 12.883 |
| Descrição cortada em 60 letras | olhar a lista antes de começar | 14 de 25 | não medida |
| Só IDs | primeira chamada é a `skill` | 21 de 25 | 14.173 |
| Descrição curta (o que faz e quando usar) | primeira chamada é a `skill` | 25 de 25 | 32.410 |

- Pedir para "procurar antes de começar" não basta: o modelo vai direto ao código. Dizer qual é a primeira chamada resolve quase tudo.
- Cortar a descrição pelo começo joga fora o "quando usar": 90% das 563 descrições têm esse trecho, e em três de cada quatro ele só começa depois da letra 100.
- Só com IDs, o modelo busca com palavras vagas ("implement function") e não acha a skill. A descrição curta evita isso.

Nos outros 44 casos (pedidos diretos e indiretos, skills de mesmo nome, conversa e tarefas sem skill), a versão escolhida abriu a skill certa em 35 de 35 e não abriu nenhuma à toa em 6.

Limites do teste:

- O texto da regra foi ajustado olhando estas mesmas cinco tarefas. As repetições saem quase iguais, então 25 casos valem menos do que 25 tarefas diferentes. Uma rodada anterior, com quase o mesmo texto, deu 24 de 25.
- Antes das linhas com "primeira chamada", as descrições das skills de teste foram alongadas para ficar parecidas com as reais. As outras linhas usaram descrições mais curtas, o que as favorece.
- Só foi testado um modelo.

### Custo e flag

Com 563 skills, a primeira chamada tem cerca de 32 mil tokens, contra 110 mil com as descrições inteiras. Cada busca custa cerca de 440 tokens (mediana; máximo de 1,1 mil), só quando acontece.

Fica atrás da flag `skill_lazy`, do #43. Com ela desligada, nada muda, nem a ferramenta `skill`. O #43 hoje altera a ferramenta nos dois casos.

### Por que mudar a busca do #43

A do #43 exige que todas as palavras apareçam na descrição. Em 14 pedidos de teste sobre as mesmas skills, ela achou a skill esperada em 4. A pontuação do Code Mode achou 11, todas entre as 3 primeiras. Falharam os 2 pedidos em português, daí a orientação de buscar em inglês, e "review a pull request", que não achou `code-review` porque a descrição dela diz "PR". Nesse caso quem resolve é a lista, onde o ID aparece. É uma amostra pequena, escrita por quem fez o desenho.

## Abordagens

- **Descrição curta para todas, mais busca (escolhida):** custa mais que só os IDs e acerta mais nas tarefas de código.
- **Só IDs, mais busca:** a primeira versão. Menos da metade dos tokens, mas depende de o modelo buscar com as palavras certas.
- **Só busca, sem lista:** custa menos ainda, mas o modelo tende a esquecer que a skill existe.

As skills não entram no `search` do Code Mode. Ele devolve ferramentas e suas assinaturas, para o script chamar. Uma skill é texto para o modelo ler: carregá-la é uma chamada direta, embora um script também consiga (`tools.skill`). Só a pontuação é compartilhada.

## Fora do escopo

- Skills com o mesmo ID. Hoje a última carregada substitui a anterior sem aviso. Merece um PR próprio.
- O app desktop. Uma busca aparece nele como "Skill", sem o texto buscado.
- `instructions` dos MCPs, corte de resultados e o teste de custo inicial: próximos PRs.

## Testes

- Lista com descrição curta, dentro do teto; acima dele, só IDs; acima ainda, corte e contagem das que faltam.
- Descrição longa: ficam o que faz e quando usar.
- Skill adicionada no meio da sessão: só ela é anunciada, no mesmo formato e com o mesmo teto.
- Busca: pedido em linguagem natural acha a skill certa mesmo com palavras que não estão na descrição.
- Busca: skill negada pela política não aparece.
- Flag desligada: lista e ferramenta iguais às atuais.

## A cargo de quem implementa

Como expor a pontuação de `packages/codemode`. O texto exato das instruções está no plano. O trabalho parte dos commits do #43.
