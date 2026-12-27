// Os pull requests do projeto na barra lateral, por estado, e uma tela para cada um. Quem fala com o GitHub é o gh
// da pessoa, e só depois que ela liga. Por enquanto só lê: comentar, revisar e fazer merge continuam no GitHub.

const plugin = require("@quati/plugin");
const ui = require("@quati/ui");
const dados = require("./dados");

let _tela = null;
const tela = () => _tela || (_tela = require("./tela"));

const VALE = 60; // segundos até ler de novo

module.exports = plugin.defineWindow((ctx) => {
    const I18n = ctx.GetService("I18n");
    const App = ctx.GetService("App");
    const Popover = ctx.GetService("Popover");
    const Process = ctx.GetService("Process");
    const Dialog = ctx.GetService("Dialog");
    const System = ctx.GetService("System");
    const Diff = ctx.GetService("Diff");
    const changed = ctx.CreateSignal();
    const ligado = ctx.GetService("Store").Value("ligado", false);
    const projetos = {}; // pasta -> { estado, prs, falha, dito, quando }
    const abertos = {}; // pasta#numero -> { pr, diff, falha, aba }
    let atual = "";
    let fechado = false;

    const gh = (pasta, args) => Process.RunAsync({ program: "gh", args, cwd: pasta, timeout: 30, env: { GH_PROMPT_DISABLED: "1", NO_COLOR: "1" } });
    const dito = (saida) => (saida.stderr || saida.error || "").split("\n")[0].slice(0, 160);

    async function le(pasta) {
        const p = projetos[pasta] || (projetos[pasta] = { prs: null });
        if (p.lendo) return;
        p.lendo = true;
        changed.Fire();
        const saida = await gh(pasta, ["pr", "list", "--state", "all", "--limit", "40", "--json", dados.LISTA]);
        p.lendo = false;
        p.quando = System.Now();
        p.falha = saida.ok ? null : dados.falha(saida);
        p.dito = dito(saida);
        if (saida.ok) p.prs = JSON.parse(saida.stdout);
        changed.Fire();
    }

    async function abre(pasta, pr) {
        const chave = `${pasta}#${pr.number}`;
        const a = (abertos[chave] = { pr, aba: "conversa", ...abertos[chave] });
        Dialog.Open("pr", { chave });
        const [detalhe, patch] = await Promise.all([
            gh(pasta, ["pr", "view", String(pr.number), "--json", dados.DETALHE]),
            gh(pasta, ["pr", "diff", String(pr.number)]),
        ]);
        a.falha = detalhe.ok ? null : dito(detalhe);
        if (detalhe.ok) a.pr = JSON.parse(detalhe.stdout);
        a.completo = detalhe.ok;
        if (patch.ok) a.diff = Diff.FromPatch(patch.stdout);
        else a.semDiff = dito(patch);
        changed.Fire();
    }

    const env = {
        I18n,
        ligado,
        abre,
        le,
        abrirNoGitHub: (url) => System.OpenExternal(url),
        liga(sim) {
            ligado.Set(sim);
            if (sim && atual) task.spawn(() => le(atual));
            changed.Fire();
        },
        aba(chave, { value: qual }) {
            abertos[chave].aba = qual;
            changed.Fire();
        },
    };

    // De minuto em minuto, só o projeto que está na tela.
    (function volta() {
        task.delay(VALE, () => {
            if (fechado) return;
            if (ligado.Get() && atual) task.spawn(() => le(atual));
            volta();
        });
    })();
    ctx.Disposing.Connect(() => (fechado = true));

    // A pasta que está na tela; ao trocar de projeto, lê os PRs dele.
    function olha(pasta) {
        if (pasta !== atual) {
            atual = pasta;
            if (pasta && ligado.Get() && !projetos[pasta]) task.defer(() => task.spawn(() => le(pasta)));
        }
        return pasta;
    }
    const semRepo = (pasta) => ligado.Get() && projetos[pasta]?.falha === "semRepo";

    ctx.AddSlot({
        id: "lista",
        at: "sidebar.footer",
        render(view, props) {
            const pasta = olha(props.directory || "");
            return !pasta || semRepo(pasta) ? null : tela().lista(env, view, pasta, projetos[pasta]);
        },
    });

    // Com as sessões em abas no topo não há barra lateral: a mesma lista abre por um botão.
    ctx.AddTitlebarItem({
        id: "botao",
        show() {
            const pasta = olha(App.Route().directory || "");
            if (!pasta || semRepo(pasta)) return null;
            return { label: I18n.T("curto"), title: I18n.T("titulo"), icon: "pr", pressed: Popover.IsOpen("lista") };
        },
        run: () => Popover.Toggle({ id: "lista", anchorKey: "plugin-titlebar-prs.botao", side: "bottom", align: "end", gap: 8 }),
    });
    ctx.AddPopover({
        id: "lista",
        title: I18n.T("titulo"),
        render: (view) => ui.col({ key: "cartao", role: "group", label: I18n.T("titulo"), w: 320, maxH: 520, pad: 2, radius: 12, fill: "surface-1", shadow: "floating", scrollY: true }, [
            tela().lista(env, view, atual, projetos[atual]),
        ]),
    });

    ctx.AddDialog({
        id: "pr",
        size: "x-large",
        render(view, props) {
            const chave = props.data?.chave;
            return abertos[chave] ? tela().pr(env, view, chave, abertos[chave]) : null;
        },
    });

    ctx.AddCommand({
        id: "atualizar",
        title: `${I18n.T("titulo")}: ${I18n.T("atualizar")}`,
        keywords: "pull request pr github",
        hidden: () => !ligado.Get() || !atual,
        run: () => task.spawn(() => le(atual)),
    });
});
