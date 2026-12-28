// Os pull requests do projeto na barra lateral, por estado, e uma tela para cada um. Quem fala com o GitHub é o gh
// da pessoa, e só depois que ela liga. Comentar e fazer merge só com o clique dela; revisar continua no GitHub.

const plugin = require("@quati/plugin");
const ui = require("@quati/ui");
const dados = require("./dados");

let _tela = null;
const tela = () => _tela || (_tela = require("./tela"));

const VALE = 60; // segundos até ler de novo

module.exports = plugin.defineWindow((ctx) => {
    const I18n = ctx.GetService("I18n");
    const App = ctx.GetService("App");
    const Server = ctx.GetService("Server");
    const Popover = ctx.GetService("Popover");
    const Process = ctx.GetService("Process");
    const Dialog = ctx.GetService("Dialog");
    const System = ctx.GetService("System");
    const Diff = ctx.GetService("Diff");
    const editor = ctx.CreateEditor();
    const changed = ctx.CreateSignal();
    const ligado = ctx.GetService("Store").Value("ligado", false);
    const projetos = {}; // pasta -> { estado, prs, falha, dito, quando }
    let aberto = null; // o PR na tela: { pasta, pr, diff, completo, falha, aba }
    let atual = "";
    let fechado = false;

    const gh = (pasta, args, stdin) => Process.RunAsync({ program: "gh", args, stdin, cwd: pasta, timeout: 30, env: { GH_PROMPT_DISABLED: "1", NO_COLOR: "1" } });
    const dito = (saida) => (saida.stderr || saida.error || "").split("\n")[0].slice(0, 160);

    async function le(pasta) {
        const p = projetos[pasta] || (projetos[pasta] = { prs: null });
        if (p.lendo) return;
        p.lendo = true;
        changed.Fire();
        // Separados, para os mergeados não tomarem o lugar dos abertos.
        const lista = (estado, quantos) => gh(pasta, ["pr", "list", "--state", estado, "--limit", String(quantos), "--json", dados.LISTA]);
        const [saida, mergeados] = await Promise.all([lista("open", 100), lista("merged", 3)]);
        p.lendo = false;
        p.quando = System.Now();
        p.falha = saida.ok ? null : dados.falha(saida);
        p.dito = dito(saida);
        if (saida.ok) p.prs = [...JSON.parse(saida.stdout), ...(mergeados.ok ? JSON.parse(mergeados.stdout) : [])];
        changed.Fire();
    }

    async function abre(pasta, pr) {
        aberto?.diff?.Close();
        aberto = { pasta, pr, aba: "conversa", completo: false, confirma: false };
        editor.SetText("");
        Dialog.Open("pr");
        await detalha(aberto);
    }

    async function detalha(a) {
        const { pasta, pr } = a;
        const vez = (a.vez = (a.vez ?? 0) + 1);
        // Outro PR aberto, ou uma leitura mais nova deste: um diff antigo não pode parar ao lado de um commit novo.
        const velha = () => a !== aberto || vez !== a.vez;
        const detalhe = await gh(pasta, ["pr", "view", String(pr.number), "--json", dados.DETALHE]);
        if (velha()) return;
        a.falha = detalhe.ok ? null : dito(detalhe);
        if (detalhe.ok) a.pr = JSON.parse(detalhe.stdout);
        a.completo = detalhe.ok;
        a.diff?.Close();
        a.diff = null;
        a.semDiff = "";
        changed.Fire();
        // Depois dos detalhes: se entrar um commit no meio, o diff já mostra o novo e o GitHub recusa o merge do antigo.
        const patch = await gh(pasta, ["pr", "diff", String(pr.number)]);
        if (velha()) return;
        a.semDiff = dito(patch);
        if (patch.ok) {
            a.diff?.Close();
            try {
                a.diff = Diff.FromPatch(patch.stdout);
            } catch {
                // O app abre até 64 arquivos.
                a.semDiff = I18n.T("mudancasDemais");
            }
        }
        changed.Fire();
    }

    // Comenta ou faz merge e lê tudo de novo. O texto só sai do campo depois que o GitHub aceitou.
    async function manda(a, args, stdin) {
        if (a.mandando) return;
        a.mandando = true;
        a.erro = null;
        changed.Fire();
        const saida = await gh(a.pasta, args, stdin);
        a.mandando = false;
        a.confirma = false;
        a.erro = saida.ok ? null : dito(saida) || I18n.T("falha.mandar");
        if (saida.ok && a === aberto && editor.Text().trim() === stdin) editor.SetText("");
        changed.Fire();
        if (saida.ok) await Promise.all([detalha(a), le(a.pasta)]);
    }

    const env = {
        I18n,
        editor,
        ligado,
        abre,
        le,
        abrirNoGitHub: (url) => System.OpenExternal(url),
        liga(sim) {
            ligado.Set(sim);
            if (sim && atual) task.spawn(() => le(atual));
            changed.Fire();
        },
        comenta(a) {
            const texto = editor.Text().trim();
            if (texto) task.spawn(() => manda(a, ["pr", "comment", String(a.pr.number), "--body-file", "-"], texto));
        },
        confirma(a, sim) {
            a.confirma = sim;
            changed.Fire();
        },
        merge: (a) => task.spawn(async () => {
            // Do jeito que o repositório prefere, e só se ninguém mandou commit depois do que está na tela.
            const repo = await gh(a.pasta, ["repo", "view", "--json", "viewerDefaultMergeMethod"]);
            if (!repo.ok) {
                a.erro = dito(repo) || I18n.T("falha.mandar");
                return changed.Fire();
            }
            const jeito = JSON.parse(repo.stdout).viewerDefaultMergeMethod.toLowerCase();
            await manda(a, ["pr", "merge", String(a.pr.number), `--${jeito}`, "--match-head-commit", a.pr.headRefOid]);
        }),
        aba(a, qual) {
            a.aba = qual;
            changed.Fire();
        },
    };

    if (App.Platform !== "web") require("./conversation")(ctx, env);

    // De minuto em minuto, só o projeto que está na tela.
    (function volta() {
        task.delay(VALE, () => {
            if (fechado) return;
            if (ligado.Get() && atual) task.spawn(() => le(atual));
            volta();
        });
    })();
    ctx.Disposing.Connect(() => (fechado = true));

    // A pasta que está na tela; ao trocar de projeto, lê os PRs dele. O gh roda aqui, então um projeto de outro
    // servidor fica de fora: a mesma pasta neste computador pode ser outro repositório.
    /** @param {{ directory?: string }} onde */
    function olha({ directory }) {
        const pasta = Server.IsLocal() ? directory || "" : "";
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
            const pasta = olha(props);
            return !pasta || semRepo(pasta) ? null : tela().lista(env, view, pasta, projetos[pasta]);
        },
    });

    // Com as sessões em abas no topo não há barra lateral: a mesma lista abre por um botão.
    ctx.AddTitlebarItem({
        id: "botao",
        show() {
            const pasta = olha(App.Route());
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
        render: (view) => (aberto ? tela().pr(env, view, aberto) : null),
    });

    ctx.AddCommand({
        id: "atualizar",
        title: `${I18n.T("titulo")}: ${I18n.T("atualizar")}`,
        keywords: "pull request pr github",
        hidden: () => !ligado.Get() || !atual,
        run: () => task.spawn(() => le(atual)),
    });
});
