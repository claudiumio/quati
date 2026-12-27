import { expect, test } from "bun:test"
import dados from "./dados.js"

test("lê o gráfico, com número escrito como texto", () => {
  const g = dados.le('{"kind":"line","title":"Vendas","labels":["jan",2],"series":[{"name":"2026","values":[1,"2.5"]}]}')
  expect(g).toEqual({ tipo: "line", titulo: "Vendas", unidade: "", rotulos: ["jan", "2"], series: [{ nome: "2026", valores: [1, 2.5] }] })
})

test("o que não dá para desenhar fica como código", () => {
  for (const ruim of ["{", "null", "{}", '{"series":[]}', '{"series":[{"values":[]}]}', '{"series":[{"values":[1,"dois"]}]}'])
    expect(dados.le(ruim)).toBeNull()
})
