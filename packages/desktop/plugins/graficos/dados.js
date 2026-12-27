// Lê um bloco ```chart. O modelo erra detalhes, então o que não der para desenhar volta como nulo e fica como código.

const MAX_SERIES = 6;
const MAX_PONTOS = 200;

function numero(v) {
    const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
    return typeof n === "number" && Number.isFinite(n) ? n : null;
}

/** @returns {{ tipo: "line" | "bar", titulo: string, unidade: string, rotulos: string[], series: { nome: string, valores: number[] }[] } | null} */
function le(codigo) {
    let bruto;
    try {
        bruto = JSON.parse(codigo);
    } catch {
        return null;
    }
    if (bruto == null || !Array.isArray(bruto.series)) return null;
    // Cortar mostraria um gráfico incompleto sem avisar.
    if (bruto.series.length > MAX_SERIES || bruto.series.some((s) => s?.values?.length > MAX_PONTOS)) return null;
    const series = bruto.series.map((s) => ({
        nome: String(s?.name ?? ""),
        valores: Array.isArray(s?.values) ? s.values.map(numero) : [],
    }));
    // Um valor que não é número mudaria a leitura do gráfico inteiro.
    if (series.length === 0 || series.some((s) => s.valores.length === 0 || s.valores.includes(null))) return null;
    const rotulos = Array.isArray(bruto.labels) ? bruto.labels.map(String) : [];
    return { tipo: bruto.kind === "line" ? "line" : "bar", titulo: String(bruto.title ?? ""), unidade: String(bruto.unit ?? ""), rotulos, series };
}

module.exports = { le };
