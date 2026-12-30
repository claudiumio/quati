# IDs de skills repetidas entre plugins

## Por quê

O ID de uma skill é o nome da pasta, e quem carrega por último apaga quem veio antes. Em uma instalação real com 577 skills, 103 somem: 61 são cópias iguais, mas 42 têm conteúdo próprio. Doze plugins jurídicos têm uma `customize` cada, todas diferentes, e só uma aparece.

O modelo também precisa saber que `ip-legal:customize` e `commercial-legal:customize` são skills diferentes e escolher a do assunto do pedido.

## Desenho

1. O nome do plugin vem do `name` em `.claude-plugin/plugin.json`, procurado da skill para cima até a pasta logo acima da fonte. Sem esse arquivo, nada muda.
2. O ID continua curto. Vira `plugin:nome` só quando plugins têm skills de mesmo nome e conteúdo diferente.
3. Cópias iguais (nome, descrição, `autoinvoke` e corpo) de pastas sem outros arquivos nem recursos virtuais viram uma só, com o nome curto. Se uma delas é a do usuário, é a dele que fica. Skills com anexos nunca se juntam, mesmo com `SKILL.md` igual.
4. A skill que não vem de um plugin fica com o nome curto e não esconde as dos plugins. Entre elas, a última fonte vence, como hoje.
5. Uma skill de plugin também atende pelo nome completo: `superpowers:writing-plans` carrega `writing-plans`. É assim que as skills de um plugin citam umas às outras.
6. Permissões e políticas (`skill`, `tool.use`, `skill.use`) comparam a regra com o ID, com o nome curto e com o nome completo. Negar `customize` nega todas as versões, e o ID novo não fura a regra.

### Como o modelo fica sabendo

- A lista explica os IDs com `:` quando houver algum: skills com o mesmo nome depois dos dois-pontos são diferentes, e ele deve usar o ID inteiro da que combina com o assunto do pedido.
- A descrição da ferramenta `skill` explica os IDs repetidos sempre.
- Pedir só `customize` quando há várias devolve um erro com as opções permitidas, cada uma com ID e descrição, e manda carregar a que combina.
- O nome da skill ganha o mesmo prefixo do ID. Assim o `<skill_content>` e a tela mostram de qual plugin ela é, e o modelo não acha que a `customize` de outro plugin já está carregada.

## Abordagens

- **A. Prefixar todas.** Simples e estável, mas a lista de IDs passa de ~1,9 mil para ~4,3 mil tokens.
- **B. Prefixar só as repetidas.** ~2,9 mil tokens, com cópias iguais repetidas.
- **C. B, juntando as cópias iguais (escolhida).** ~2,3 mil tokens e nenhuma skill perdida. O preço: instalar outro plugin com o mesmo nome pode mudar um ID. O nome completo continua valendo.

## Fora do escopo

- Flag: é correção de skills que somem.
- Comparar os outros arquivos da pasta. O scan já existente só detecta se a pasta tem anexos; pastas com anexos ficam separadas, sem varrer nem comparar o conteúdo.
- Nomes de skills de MCP, que já são `<servidor>:<nome>`.
