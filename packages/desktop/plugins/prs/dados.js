// O que o gh devolve, lido para a tela. Sem interface aqui, para dar para testar sozinho.

const LISTA = "number,title,state,isDraft,mergeable,mergeStateStatus,reviewDecision,statusCheckRollup,author,headRefName,createdAt,updatedAt,url,additions,deletions";
const DETALHE = `${LISTA},headRefOid,body,baseRefName,changedFiles,comments,reviews`;

// Do que pede atenção para o que já acabou.
const GRUPOS = ["prontos", "bloqueados", "esperando", "rascunhos", "mergeados"];

// O GitHub mistura dois formatos: CheckRun (status e conclusion) e StatusContext (state).
function situacao(check) {
    const fim = check.conclusion || check.state || "";
    if (["SUCCESS", "NEUTRAL", "SKIPPED"].includes(fim)) return "passou";
    if (["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"].includes(fim)) return "falhou";
    return "rodando";
}

function checks(pr) {
    const todos = (pr.statusCheckRollup || []).map((c) => ({
        nome: c.name || c.context || "check",
        fluxo: c.workflowName || "",
        url: c.detailsUrl || c.targetUrl || "",
        situacao: situacao(c),
    }));
    const conta = (s) => todos.filter((c) => c.situacao === s).length;
    return { todos, falhou: conta("falhou"), rodando: conta("rodando"), passou: conta("passou") };
}

// O grupo do PR e o motivo, que a linha mostra.
function grupo(pr) {
    if (pr.state === "MERGED") return { id: "mergeados" };
    const c = checks(pr);
    if (pr.isDraft) return { id: "rascunhos" };
    if (pr.mergeable === "CONFLICTING") return { id: "bloqueados", motivo: "conflito" };
    if (c.falhou > 0) return { id: "bloqueados", motivo: "falhou", n: c.falhou };
    if (pr.reviewDecision === "CHANGES_REQUESTED") return { id: "bloqueados", motivo: "mudancas" };
    if (c.rodando > 0) return { id: "esperando", motivo: "rodando", n: c.rodando };
    if (pr.reviewDecision === "REVIEW_REQUIRED") return { id: "esperando", motivo: "revisao" };
    // Logo depois de um commit, o GitHub ainda não sabe se dá para juntar.
    if (pr.mergeable === "UNKNOWN" || pr.mergeStateStatus === "UNKNOWN") return { id: "esperando", motivo: "conferindo" };
    if (pr.mergeStateStatus === "BLOCKED") return { id: "esperando", motivo: "regra" };
    return { id: "prontos" };
}

function agrupa(prs) {
    const por = Object.fromEntries(GRUPOS.map((id) => [id, []]));
    for (const pr of prs) if (pr.state !== "CLOSED") por[grupo(pr).id].push(pr);
    return GRUPOS.map((id) => ({ id, prs: por[id] })).filter((g) => g.prs.length > 0);
}

// Por que o gh não respondeu, numa chave de texto.
function falha(saida) {
    const dito = `${saida.error || ""} ${saida.stderr || ""}`;
    if (saida.code == null && !saida.timedOut) return "semGh";
    if (/gh auth login|not logged|authentication|HTTP 401/i.test(dito)) return "semLogin";
    if (/not a git repository|no git remotes|none of the git remotes/i.test(dito)) return "semRepo";
    return "erro";
}

// Conversa em ordem: a descrição já abre a tela, então aqui vão comentários e revisões com texto ou veredito.
function conversa(pr) {
    const comentarios = (pr.comments || []).map((c) => ({ quem: c.author?.login || "?", quando: c.createdAt, texto: c.body || "" }));
    const revisoes = (pr.reviews || [])
        .filter((r) => r.body || r.state !== "COMMENTED")
        .map((r) => ({ quem: r.author?.login || "?", quando: r.submittedAt, texto: r.body || "", veredito: r.state }));
    return [...comentarios, ...revisoes].sort((a, b) => String(a.quando).localeCompare(String(b.quando)));
}

module.exports = { LISTA, DETALHE, GRUPOS, checks, grupo, agrupa, falha, conversa };
