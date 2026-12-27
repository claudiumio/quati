// Os gráficos da conversa: o modelo escreve um bloco ```chart em JSON, e o app desenha com as cores do tema.
// Desligar este plugin mostra o JSON como código.

const plugin = require("@quati/plugin");
const ui = require("@quati/ui");
const dados = require("./dados");

/** @type {Color[]} */
const CORES = ["accent", "#EE6C1F", "#0B93B5", "#DB3F88", "#1F9D5B", "#B98500"]; // legíveis no claro e no escuro

module.exports = plugin.defineWindow((ctx) => {
    const I18n = ctx.GetService("I18n");
    const mudou = ctx.CreateSignal();
    /** @type {{ quadro: string, ponto?: number }} */
    let mira = { quadro: "" }; // o ponto debaixo do mouse, um só em todos os gráficos

    // I18n.Number para na terceira casa e leria 0,0001 como 0.
    const numero = (v) => (v && Math.abs(v) < 0.001 ? String(+v.toPrecision(3)) : I18n.Number(v));
    const valor = (g, v) => `${numero(v)}${g.unidade && ` ${g.unidade}`}`;
    const ponto = (g, i) => `${g.rotulos[i] ?? i + 1}: ${g.series.map((s) => `${g.series.length > 1 ? `${s.nome} ` : ""}${s.valores[i] == null ? "–" : valor(g, s.valores[i])}`).join(", ")}`;

    ctx.AddCodeBlock({
        id: "chart",
        languages: ["chart"],
        render(view, props) {
            const g = dados.le(props.code);
            if (!g) return props.streaming ? ui.text(I18n.T("desenhando"), { size: 13, color: "text-weak" }) : null;
            const quadro = (series, cor, key) => ui.chart({
                key, kind: g.tipo, w: "full", height: 200, labels: g.rotulos,
                series: series.map((s, n) => ({ name: s.nome, values: s.valores, color: CORES[cor + n] })),
                hoveredIndex: mira.quadro === key + props.code ? mira.ponto : undefined,
                onHover: view.Handler((e) => {
                    mira = { quadro: key + props.code, ponto: e.index ?? undefined };
                    mudou.Fire();
                }),
            });
            // Linhas dividem o mesmo quadro; barras de séries diferentes ficam uma embaixo da outra, na mesma ordem.
            const quadros = g.tipo === "line" ? [quadro(g.series, 0, "linhas")] : g.series.flatMap((s, n) => [
                g.series.length > 1 ? ui.text(s.nome, { key: `nome-${n}`, size: 12, color: "text-weak" }) : null,
                quadro([s], n, `barras-${n}`),
            ]);
            return ui.col({
                key: "grafico", w: "full", pad: 16, gap: 12, radius: 12, border: "border-weak", role: "img",
                label: `${g.titulo || I18n.T("grafico")}. ${Array.from({ length: Math.max(...g.series.map((s) => s.valores.length)) }, (_, n) => ponto(g, n)).join("; ")}`,
            }, [
                ui.row({ gap: 12, align: "center", minH: 20 }, [
                    ui.text(g.titulo || I18n.T("grafico"), { size: 14, weight: 600, color: "text-strong", truncate: true }),
                    ui.spacer(),
                    g.unidade ? ui.text(g.unidade, { size: 12, color: "text-weak", noWrap: true }) : null,
                ]),
                ...quadros,
            ]);
        },
    });
});
