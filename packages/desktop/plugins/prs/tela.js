// A lista da barra lateral e a tela de um PR.

const ui = require("@quati/ui");
const dados = require("./dados");

const CORES = { prontos: "status-success", bloqueados: "status-danger", esperando: "status-warning", rascunhos: "icon-weak", mergeados: "accent" };
const SELOS = { prontos: "success", bloqueados: "danger", esperando: "warning", rascunhos: "neutral", mergeados: "accent" };
const CHECK = { passou: ["circle-check", "status-success"], falhou: ["circle-x", "status-danger"], rodando: ["clock", "status-warning"] };

const icone = (id, size) => ui.icon(id === "mergeados" ? "merge" : "pr", { size, color: CORES[id] });
const motivo = (env, g) => (g.motivo ? env.I18n.T(`motivo.${g.motivo}`, { n: g.n }) : "");

function linha(env, view, pasta, pr) {
    const g = dados.grupo(pr);
    const porque = motivo(env, g);
    return ui.row(
        {
            key: `pr-${pr.number}`, role: "button", label: `#${pr.number} ${pr.title}. ${env.I18n.T(`estado.${g.id}`)}. ${porque}`,
            focusable: true, px: 8, py: 5, gap: 8, align: "start", radius: 6, hover: "surface-hover", press: "surface-press",
            onPress: view.Handler(() => { env.abre(pasta, pr); }),
        },
        [
            ui.box({ pt: 2 }, [icone(g.id, 16)]),
            ui.col({ grow: 1, minW: 0, shrink: true }, [
                ui.text(pr.title, { size: 13, color: "text-chrome", truncate: true }),
                ui.text(porque || pr.author?.login || "", { size: 12, color: porque && g.id === "bloqueados" ? "status-danger" : "text-weak", truncate: true }),
            ]),
            ui.text(`#${pr.number}`, { size: 12, color: "text-faint", tabular: true, noWrap: true }),
        ],
    );
}

function aviso(env, view, texto, botao, faz) {
    return ui.col({ w: "full", px: 8, py: 4, gap: 8, align: "start" }, [
        ui.text(texto, { size: 12, lineHeight: 17, color: "text-weak", wrap: true }),
        botao ? ui.button({ text: botao, size: "small", onPress: view.Handler(faz) }) : null,
    ]);
}

exports.lista = function (env, view, pasta, p) {
    const { I18n } = env;
    const ligado = env.ligado.Get();
    const corpo = [];
    if (!ligado) corpo.push(aviso(env, view, I18n.T("convite"), I18n.T("ligar"), () => env.liga(true)));
    else if (p?.falha) corpo.push(aviso(env, view, I18n.T(`falha.${p.falha}`, { dito: p.dito }), I18n.T("tentar"), () => { env.le(pasta); }));
    else if (!p?.prs) corpo.push(aviso(env, view, I18n.T("lendo")));
    else {
        const grupos = dados.agrupa(p.prs);
        if (grupos.length === 0) corpo.push(aviso(env, view, I18n.T("vazio")));
        for (const g of grupos) {
            corpo.push(ui.text(I18n.T(`grupo.${g.id}`), { key: `g-${g.id}`, size: 12, weight: 500, color: "text-weak", px: 8, pt: 8, pb: 2 }));
            // Os mergeados são só para lembrar: os três últimos bastam.
            for (const pr of g.id === "mergeados" ? g.prs.slice(0, 3) : g.prs) corpo.push(linha(env, view, pasta, pr));
        }
    }
    return ui.col({ key: "prs", w: "full", px: 4, py: 6 }, [
        ui.row({ px: 8, h: 28, gap: 6, align: "center" }, [
            ui.text(I18n.T("titulo"), { size: 13, weight: 600, color: "text-strong", grow: 1 }),
            ligado ? ui.iconButton({ icon: "refresh", size: "small", variant: "ghost", label: I18n.T("atualizar"), disabled: !!p?.lendo, onPress: view.Handler(() => { env.le(pasta); }) }) : null,
        ]),
        ...corpo,
    ]);
};

function fala(env, quem, verbo, quando, texto, chave) {
    const ms = Date.parse(quando);
    return ui.col({ key: chave, gap: 6, pad: 14, radius: 12, border: "border-weak" }, [
        ui.row({ gap: 6, align: "center" }, [
            ui.text(quem, { size: 13, weight: 600, color: "text-strong" }),
            ui.text(verbo, { size: 13, color: "text-weak" }),
            ui.spacer(),
            Number.isNaN(ms) ? null : ui.text(env.I18n.Date(ms, "monthDayTime"), { size: 12, color: "text-weak" }),
        ]),
        texto ? ui.markdown({ source: texto, selectable: true, onLink: (link) => env.abrirNoGitHub(link.href || link) }) : null,
    ]);
}

function campo(env, view, a) {
    return ui.col({ key: "campo", gap: 8, px: 20, pb: 16 }, [
        ui.field({ key: "comentario", w: "full", editor: env.editor, multiline: true, minH: 56, placeholder: env.I18n.T("escreva"), readOnly: !!a.mandando, onSubmit: view.Handler(() => env.comenta(a)) }),
        ui.row({ justify: "end" }, [ui.button({ text: env.I18n.T("comentar"), size: "small", variant: "primary", disabled: !!a.mandando, onPress: view.Handler(() => env.comenta(a)) })]),
    ]);
}

// Merge muda a branch de todo mundo: o primeiro clique só pergunta.
function merge(env, view, a) {
    const { I18n } = env;
    const { pr } = a;
    if (dados.grupo(pr).id !== "prontos" || !a.completo) return null;
    if (!a.confirma) return ui.button({ text: I18n.T("merge"), icon: "merge", size: "small", onPress: view.Handler(() => env.confirma(a, true)) });
    return ui.row({ gap: 6, align: "center" }, [
        ui.text(I18n.T("mergePergunta", { para: pr.baseRefName }), { size: 13, color: "text-base", noWrap: true }),
        ui.button({ text: I18n.T("cancelar"), size: "small", variant: "ghost", disabled: !!a.mandando, onPress: view.Handler(() => env.confirma(a, false)) }),
        ui.button({ text: I18n.T("merge"), size: "small", variant: "primary", disabled: !!a.mandando, onPress: view.Handler(() => { env.merge(a); }) }),
    ]);
}

function conversa(env, view, a) {
    const { pr } = a;
    const itens = [fala(env, pr.author?.login || "?", "", pr.createdAt || pr.updatedAt, pr.body || env.I18n.T("semDescricao"), "descricao")];
    dados.conversa(pr).forEach((c, i) => {
        itens.push(fala(env, c.quem, env.I18n.T(c.veredito ? `veredito.${c.veredito}` : "comentou"), c.quando, c.texto, `fala-${i}`));
    });
    return ui.col({ key: "conversa", grow: 1, minH: 0, gap: 12 }, [
        ui.col({ key: "falas", gap: 12, px: 20, pb: 4, scrollY: true, grow: 1, minH: 0 }, itens),
        campo(env, view, a),
    ]);
}

function listaDeChecks(env, view, pr) {
    const { todos } = dados.checks(pr);
    if (todos.length === 0) return ui.text(env.I18n.T("semChecks"), { px: 20, color: "text-weak" });
    return ui.col({ key: "checks", px: 12, pb: 20, scrollY: true, grow: 1, minH: 0 }, todos.map((c, i) =>
        ui.row({
            key: `check-${i}`, px: 8, h: 36, gap: 10, align: "center", radius: 6, role: c.url ? "button" : undefined, focusable: !!c.url,
            label: `${c.nome}: ${env.I18n.T(`check.${c.situacao}`)}`, hover: "surface-hover",
            onPress: c.url ? view.Handler(() => env.abrirNoGitHub(c.url)) : undefined,
        }, [
            ui.icon(CHECK[c.situacao][0], { size: 16, color: CHECK[c.situacao][1] }),
            ui.text(c.nome, { size: 13, color: "text-base", truncate: true }),
            ui.text(c.fluxo, { size: 12, color: "text-weak", truncate: true, grow: 1 }),
            ui.text(env.I18n.T(`check.${c.situacao}`), { size: 12, color: "text-weak", noWrap: true }),
        ])));
}

exports.pr = function (env, view, chave, a) {
    const { I18n } = env;
    const { pr } = a;
    const g = dados.grupo(pr);
    const c = dados.checks(pr);
    let corpo;
    if (a.falha) corpo = ui.text(I18n.T("falha.erro", { dito: a.falha }), { px: 20, color: "status-danger", wrap: true });
    else if (a.aba === "checks") corpo = listaDeChecks(env, view, pr);
    else if (a.aba === "mudancas") {
        corpo = a.diff ? ui.box({ key: "mudancas", grow: 1, minH: 0 }, [ui.diffView({ diff: a.diff, mode: "unified", list: true, h: "full" })])
            : ui.text(a.semDiff || I18n.T("lendo"), { px: 20, color: "text-weak" });
    } else corpo = a.completo ? conversa(env, view, a) : ui.text(I18n.T("lendo"), { px: 20, color: "text-weak" });
    return ui.col({ key: "pr", h: "full", gap: 14 }, [
        ui.col({ px: 20, pt: 18, gap: 8 }, [
            ui.row({ gap: 8, align: "center", pr: 32 }, [
                ui.text(pr.title, { size: 18, weight: 600, color: "text-strong", truncate: true, selectable: true }),
                ui.text(`#${pr.number}`, { size: 18, color: "text-weak", noWrap: true }),
            ]),
            ui.row({ gap: 8, align: "center" }, [
                ui.badge({ text: I18n.T(`estado.${g.id}`), variant: SELOS[g.id] }),
                g.motivo ? ui.text(motivo(env, g), { size: 13, color: "text-weak", noWrap: true }) : null,
                ui.text(I18n.T("cabecalho", { quem: pr.author?.login || "?", de: pr.headRefName, para: pr.baseRefName || "…" }), { size: 13, color: "text-weak", truncate: true, grow: 1 }),
                ui.text(`+${pr.additions}`, { size: 13, color: "status-success", tabular: true }),
                ui.text(`−${pr.deletions}`, { size: 13, color: "status-danger", tabular: true }),
            ]),
            ui.row({ gap: 8, align: "center", pt: 4 }, [
                ui.segmented({
                    value: a.aba, showLabels: true, onChange: view.Handler((qual) => env.aba(chave, qual)),
                    items: [
                        { id: "conversa", label: I18n.T("aba.conversa") },
                        { id: "mudancas", label: I18n.T("aba.mudancas") },
                        { id: "checks", label: `${I18n.T("aba.checks")} ${c.todos.length}` },
                    ],
                }),
                ui.spacer(),
                merge(env, view, a),
                ui.button({ text: I18n.T("abrir"), icon: "square-arrow-top-right", size: "small", onPress: view.Handler(() => env.abrirNoGitHub(pr.url)) }),
            ]),
            a.erro ? ui.text(a.erro, { size: 13, color: "status-danger", wrap: true }) : null,
        ]),
        corpo,
    ]);
};
