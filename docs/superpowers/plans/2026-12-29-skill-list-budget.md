# Lista de skills só com IDs: plano de implementação

> **Atualização:** a lista só com IDs foi trocada por uma com descrições curtas depois do teste com modelo real. O desenho atual está em `docs/superpowers/specs/2026-12-29-skill-list-budget-design.md`; este plano fica como registro da primeira versão.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** com a flag `skill_lazy`, a sessão começa só com os IDs das skills (até 2.000 tokens) e o modelo é instruído a procurar a skill certa a cada pedido novo.

**Architecture:** `packages/codemode` ganha uma função pública que ordena textos com a pontuação que já existe. A ferramenta `skill` usa essa função para buscar, e `SkillInstructions` passa a renderizar só IDs. Tudo parte dos commits do #43.

**Tech Stack:** TypeScript, Effect, Bun test, SolidJS/OpenTUI (terminal).

**Spec:** `docs/superpowers/specs/2026-12-29-skill-list-budget-design.md`

## Global Constraints

- Tudo atrás da flag `skill_lazy`. Desligada, a lista e a ferramenta `skill` (descrição, entrada e saída) ficam iguais às de `main`.
- Teto de 2.000 tokens por `Token.estimate`, sem contar a introdução nem a linha com a contagem das que faltam.
- Até 5 resultados por busca, contados depois das permissões.
- A lista e a busca continuam ignorando skills sem descrição, com `autoinvoke: false` ou negadas pela política.
- Textos para o modelo em inglês.
- Testes rodam a partir da pasta do pacote. `bun run check` roda uma vez, na Task 5.
- Trabalho e push só em `claudiumio/nifty-dijkstra-17ka93`. O código entra no PR #50.

## Review Focus

1. Centenas de skills chegam depois do início (plugins e MCPs): o aviso respeita o teto. → Task 3
2. O modelo preenche os dois campos, um deles vazio (`{ id: "effect", query: "" }`): a skill carrega. → Task 2
3. A flag muda com a sessão em andamento: a lista inteira é refeita no formato novo. → Task 3
4. A consulta não tem palavras (`???`): responde que nada combina, em vez de listar skills quaisquer. → Tasks 1 e 2
5. Skill descrita em português, consulta sem acento (`revisao de contrato`): a skill é encontrada. → Task 2

---

### Task 1: Expor a pontuação do Code Mode

**Files:**
- Modify: `packages/codemode/src/codemode/tool-runtime.ts` (perto de `rank`)
- Modify: `packages/codemode/src/codemode/codemode.ts`, `packages/codemode/src/index.ts` (reexportar, como `searchSignature`)
- Test: `packages/codemode/test/rank-by-text.test.ts`

**Interfaces:**
- Produces, exportado por `@quati/codemode`:

```ts
export const rankByText: <A>(
  items: ReadonlyArray<A>,
  query: string,
  text: (item: A) => { readonly id: string; readonly name: string; readonly description: string },
) => ReadonlyArray<A>
```

- [ ] **Step 1: Trazer o #43 para a branch**

`git fetch origin skill-list && git merge --no-edit origin/skill-list` (sem conflitos no teste feito em 29/12).

- [ ] **Step 2: Escrever os testes que falham**

```ts
const skills = [
  { id: "code-review", name: "code-review", description: "Review code changes for security and correctness" },
  { id: "review", name: "review", description: "Review a vendor agreement" },
  { id: "nda-review", name: "NDA check", description: "Check a confidentiality agreement before signing" },
  { id: "create-viz", name: "create-viz", description: "Create charts from data" },
]
const ids = (query: string) => rankByText(skills, query, (skill) => skill).map((skill) => skill.id)

test("ranks by relevance and accepts words that match nothing", () => {
  expect(ids("check an NDA for my startup")[0]).toBe("nda-review")
  expect(ids("make a chart")[0]).toBe("create-viz")
})
test("puts an exact ID first", () => expect(ids(" NDA-review ")[0]).toBe("nda-review"))
test("returns nothing without a matching word", () => {
  expect(ids("???")).toEqual([])
  expect(ids("kubernetes")).toEqual([])
})
```

- [ ] **Step 3: Rodar e ver falhar**

Run: `cd packages/codemode && bun test test/rank-by-text.test.ts`
Expected: FAIL, `rankByText` não existe.

- [ ] **Step 4: Implementar `rankByText`**

Monta um índice e chama `rank`. Para isso, `rank` e `wordIndexFor` passam a aceitar qualquer entrada com `position`, `text`, `nameLength` e `description.path`; a pontuação não muda. O campo `name` recebe o ID e, se diferente, o `name`; `nameLength` conta as palavras do ID. O ID exato é comparado sem espaços nas pontas e sem diferenciar maiúsculas. Consulta sem palavras devolve `[]`, porque `rank` devolveria tudo.

- [ ] **Step 5: Rodar o pacote inteiro e ver passar**

Run: `cd packages/codemode && bun test`
Expected: PASS, incluindo os testes de `search` sem alteração.

- [ ] **Step 6: Commit** — `feat(codemode): rank arbitrary text with the tool search scoring`

### Task 2: Buscar skills por relevância

**Files:**
- Modify: `packages/core/src/tool/plugin/skill.ts`
- Test: `packages/core/test/tool-skill.test.ts`

**Interfaces:**
- Consumes: `rankByText` (Task 1); `Flag.Service`.
- Produces: `SkillTool.description`, `Input` e `Output` voltam a ser os de `main`; `SkillTool.lazyDescription`, `LazyInput` (`id?`, `query?`) e `LazyOutput` (`Loaded | { matches }`) valem com a flag.

- [ ] **Step 1: Escrever os testes que falham**

`skillToolNode` ganha `Flag.node` nas dependências. Os testes de busca do #43 passam a usar `Flag.node.replace(Flag.testLayer([], { overrides: "skill_lazy" }))` e continuam valendo. Novos casos, com `run` do #43 e `matchIDs(result)` devolvendo os IDs de `matches`:

```ts
it.effect("keeps the tool unchanged when skill_lazy is off")
// definição: description === SkillTool.description; propriedades da entrada === ["id"]; { query: "effect" } dá erro

it.effect("finds a skill from a natural-language request")
// "nda-review": "Check a confidentiality agreement before signing"
expect(matchIDs(yield* run("nl", { query: "look over an NDA for my startup" }))[0]).toBe("nda-review")

it.effect("ignores accents in both directions")
// "revisar-contrato": "Revisão de contratos em português"; "resume": "Write a resume"
expect(matchIDs(yield* run("accent", { query: "revisao de contratos" }))[0]).toBe("revisar-contrato")
expect(matchIDs(yield* run("accent-query", { query: "résumé" }))[0]).toBe("resume")

it.effect("prefers a filled field when the other is blank")
// { id: "effect", query: "" } carrega; { id: "", query: "effect" } busca; { id: "effect", query: "layers" } carrega
// { id: "", query: " " } dá "Pass a skill ID to load, or a query to search"

it.effect("limits results after removing denied skills")
// 6 skills negadas que pontuam mais alto e 6 permitidas: devolve 5, todas permitidas

it.effect("answers a query without words")
// { query: "???" } → matches: [], texto 'No skill matches "???".'
```

O caso do #43 com consulta em branco passa a esperar a mensagem de `{ id: "", query: " " }`.

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd packages/core && bun test test/tool-skill.test.ts`
Expected: FAIL nos casos novos.

- [ ] **Step 3: Implementar**

Dentro do `transform`, `flags.current().skill_lazy.enabled` escolhe a definição (mudar a flag já recarrega as ferramentas, em `tool.ts`). Um `id` não vazio tem prioridade sobre `query`. A busca ordena os candidatos e confere permissões nessa ordem, parando em 5. Antes de pontuar, a consulta e os textos perdem os acentos latinos: `text.normalize("NFD").replace(/[\u0300-\u036f]/g, "")`. Não usar `\p{M}`, que apaga vogais de outras escritas.

`lazyDescription`, texto exato:

```
Find and load skills: specialized instructions for specific kinds of work, often written for this user or project.

Before starting on each new request from the user, look for the skill that fits it: load it by ID when a listed ID clearly matches, otherwise search with a query.
- id: loads that skill's instructions and resources into the conversation. It must be an available skill or one the user explicitly referenced.
- query: returns up to 5 skills with their descriptions, most relevant first, without loading any. Say what the request needs in English keywords, such as "review contract". If nothing fits, search again in the user's language.
Pass one of them, not both.
```

- [ ] **Step 4: Rodar e ver passar**

Run: `cd packages/core && bun test test/tool-skill.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit** — `feat(core): rank skill search by relevance`

### Task 3: Listar só IDs e mandar procurar

**Files:**
- Modify: `packages/core/src/skill/instructions.ts`
- Modify: `packages/schema/src/config/flag.ts` (texto da flag)
- Test: `packages/core/test/skill/instructions.test.ts`

**Interfaces:**
- Consumes: `Token.estimate`, `Instructions.listUpdate`.
- Produces: com a flag, o valor guardado em `core/skill-guidance` é `ReadonlyArray<Skill.ID>`. Sem ela, continua `ReadonlyArray<Summary>`, com a descrição completa.

- [ ] **Step 1: Trocar o teste de encurtamento do #43 pelos que falham**

Todos com `layer(..., "skill_lazy")`. `INTRO` é o texto do Step 3, e `many` são 1.000 skills de `skill-0000` a `skill-0999`:

```ts
it.effect("lists only IDs when skill_lazy is on")
expect(initialized.text).toBe([INTRO, "Available skill IDs:", "debugging", "effect"].join("\n"))

it.effect("stops at 2,000 tokens and counts the skills left out")
expect(text).toContain("\nskill-0726\n(273 more skills are not listed. Search to find them.)")
expect(text).not.toContain("skill-0727")

it.effect("applies the same limit to skills added during the session")
// começa com [effect]; depois [effect, ...many]
expect(added.text).toStartWith("New skills are available in addition to those previously listed:\nskill-0000\n")
expect(added.text).toEndWith("skill-0726\n(273 more skills are not listed. Search to find them.)")

it.effect("stays silent when only a description changes")
expect(Object.keys(admission.delta)).toEqual([])  // Instructions.diff contra o valor anterior

it.effect("restates the whole list when skill_lazy changes during a session")
// inicial sem a flag, atualização com ela, e o contrário: o texto é igual ao inicial do novo formato
```

O teste "keeps the full description when skill_lazy is off" e os demais ficam como estão.

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd packages/core && bun test test/skill/instructions.test.ts`
Expected: FAIL nos casos novos.

- [ ] **Step 3: Implementar**

Remove `SUMMARY_CHARS` e `summary`. `load` escolhe entre duas fontes com a mesma chave, cada uma com seu `codec`, então trocar a flag faz `Instructions.make` renderizar a lista inteira de novo. O teto fica na função `entries` da lista de IDs, que serve à lista inicial e aos avisos; `changed` devolve sempre `false`. O aviso de skills removidas não muda.

`INTRO`, texto exato (a frase final é a que já existe):

```
Skills provide specialized instructions and workflows for specific tasks, often written for this user or project.
Before starting on each new request from the user, look for the skill that fits it, even if you already know how to do the task:
1. If an ID below clearly matches the request, load it with the skill tool.
2. Otherwise, search for what the request needs with the skill tool's query. Use English keywords, such as "review contract", and search again in the user's language if nothing fits. Load the result that fits.
3. Continue without a skill only when the search finds nothing that fits. A vague or missing ID below does not mean that no skill exists.
Skip this for small talk, for a follow-up that continues the same work, and for a skill already loaded in this conversation.
The user may also invoke a skill directly. When that happens, its instructions appear in the conversation as a <skill_content> block, the same shape the skill tool returns. A skill that is already present this way does not need to be invoked again.
```

Texto da flag:

```
List skills by ID only, within 2,000 tokens, tell the model to look for a fitting skill on each new request, and let the skill tool search every skill's name and full description by relevance. Shorter skill lists cost fewer prompt tokens in sessions with many skills.
```

- [ ] **Step 4: Rodar e ver passar**

Run: `cd packages/core && bun test test/skill/instructions.test.ts test/tool-skill.test.ts test/session-context-usage.test.ts test/session-runner.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit** — `feat(core): list skills by ID and look for one on each request`

### Task 4: Mostrar a busca no terminal

**Files:**
- Modify: `packages/tui/src/util/tool-display.ts`, `packages/tui/src/routes/session/index.tsx` (`Skill`), `packages/tui/src/mini/tool.ts` (`runSkill`, `scrollSkillStart`)
- Test: `packages/tui/test/util/tool-display.test.ts`, `packages/tui/test/mini/tool.test.ts`

**Interfaces:**
- Produces: `skillToolTitle(input: Record<string, unknown>, metadata: Record<string, unknown>): string | undefined`, usada nos três lugares.

- [ ] **Step 1: Escrever os testes que falham**

```ts
expect(skillToolTitle({ id: "tigerstyle" }, { name: "effect" })).toBe('Skill "effect"')
expect(skillToolTitle({ id: "tigerstyle", query: "" }, {})).toBe('Skill "tigerstyle"')
expect(skillToolTitle({ id: "", query: "review contract" }, {})).toBe('Skill search "review contract"')
expect(skillToolTitle({}, {})).toBeUndefined()
```

Em `mini/tool.test.ts`, uma chamada só com `query: "review contract"` tem o título `Skill search "review contract"` e a linha `→ Skill search "review contract"`.

- [ ] **Step 2: Rodar e ver falhar**

Run: `cd packages/tui && bun test test/util/tool-display.test.ts test/mini/tool.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implementar.** No `mini`, sem título, mostrar `Skill`.

- [ ] **Step 4: Rodar e ver passar**, com o mesmo comando.

- [ ] **Step 5: Commit** — `fix(tui): label skill searches`

### Task 5: Medir, conferir e abrir para revisão

**Files:** nenhum arquivo novo no repositório.

- [ ] **Step 1: Sessão completa contra um provider falso.** Com 288 skills e `skill_lazy` ligada, o provider responde com `skill({ query })` e depois `skill({ id })`. Conferir que a busca volta ordenada, a skill carrega e o terminal mostra as duas linhas. Anotar os tokens iniciais com a flag ligada e desligada.
- [ ] **Step 2: Repetir as 14 buscas** com `rankByText`. Esperado: pelo menos 11 acertos.
- [ ] **Step 3: Conferir o repositório.** `bun run check` na raiz, depois `bun run test` em `packages/codemode`, `packages/core` e `packages/tui`. Tudo deve passar.
- [ ] **Step 4: Push e PR #50.** Título `feat(core): list skills by ID and search them by need`. O corpo segue o modelo do repositório e diz a flag, os números medidos e que o PR inclui o #43.
- [ ] **Step 5: Teste com modelo real, por quem tiver uma chave de provider.** Com `QUATI_FLAGS=skill_lazy`, fazer 10 pedidos em português, cada um com uma skill esperada, e anotar em quantos o modelo carrega a certa antes de começar. Também mandar um "oi" e uma continuação, em que ele não deve buscar. Até isso rodar, o PR deve dizer que a obediência à instrução não foi testada.
