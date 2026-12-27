import { expect, test } from "bun:test"
import dados from "./dados.js"

const pr = (outros: object) => ({ number: 1, title: "t", state: "OPEN", mergeable: "MERGEABLE", statusCheckRollup: [], ...outros })

test("separa por estado, com o motivo", () => {
  expect(dados.grupo(pr({}))).toEqual({ id: "prontos" })
  expect(dados.grupo(pr({ state: "MERGED", isDraft: true })).id).toBe("mergeados")
  expect(dados.grupo(pr({ isDraft: true })).id).toBe("rascunhos")
  expect(dados.grupo(pr({ mergeable: "CONFLICTING" }))).toEqual({ id: "bloqueados", motivo: "conflito" })
  expect(dados.grupo(pr({ statusCheckRollup: [{ conclusion: "FAILURE" }, { state: "SUCCESS" }] }))).toEqual({
    id: "bloqueados",
    motivo: "falhou",
    n: 1,
  })
  expect(dados.grupo(pr({ statusCheckRollup: [{ status: "IN_PROGRESS", conclusion: "" }] })).motivo).toBe("rodando")
  expect(dados.grupo(pr({ reviewDecision: "REVIEW_REQUIRED" })).id).toBe("esperando")
})

test("a lista vai do que pede atenção ao que acabou, sem os fechados", () => {
  const grupos = dados.agrupa([pr({ state: "CLOSED" }), pr({ state: "MERGED" }), pr({ isDraft: true }), pr({})])
  expect(grupos.map((g: { id: string }) => g.id)).toEqual(["prontos", "rascunhos", "mergeados"])
})

test("diz por que o gh não respondeu", () => {
  expect(dados.falha({ error: "No such file", stderr: "" })).toBe("semGh")
  expect(dados.falha({ code: 4, stderr: "To get started with GitHub CLI, please run:  gh auth login" })).toBe("semLogin")
  expect(dados.falha({ code: 1, stderr: "no git remotes found" })).toBe("semRepo")
  expect(dados.falha({ code: 1, stderr: "HTTP 502" })).toBe("erro")
})
