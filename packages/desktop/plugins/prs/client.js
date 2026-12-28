const fields = "number,title,url,author,isDraft,isCrossRepository,headRefName,baseRefName";

function target(href) {
    const local = /^quati-pr:([1-9]\d{0,9})$/.exec(href);
    if (local) return { number: Number(local[1]) };
    const match = /^(https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+\/pull\/([1-9]\d{0,9}))(?:[/?#]|$)/.exec(href);
    return match ? { number: Number(match[2]), url: match[1] } : null;
}

function reference(pr) {
    return {
        number: pr.number, url: pr.url, title: pr.title, state: pr.state, isDraft: pr.isDraft,
        author: pr.author, headRefName: pr.headRefName, baseRefName: pr.baseRefName,
    };
}

function current(pr, branch) {
    return !!branch && !pr.isCrossRepository && pr.headRefName === branch;
}

function filter(items, branch, text) {
    const query = text.trim().toLowerCase();
    return items.filter((pr) =>
        `#${pr.number} ${pr.title} @${pr.author?.login} ${pr.headRefName}`.toLowerCase().includes(query)
    ).sort((a, b) => Number(current(b, branch)) - Number(current(a, branch)));
}

function checkGroup(check) {
    const status = check.conclusion || check.state || check.status;
    if (status === "SUCCESS") return "passed";
    if (["SKIPPED", "NEUTRAL"].includes(status)) return "skipped";
    if (["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STALE", "STARTUP_FAILURE"].includes(status)) return "failed";
    return "pending";
}

function step(state, event) {
    if (event.type === "open") return { kind: "loading", route: event.route };
    if (event.type === "toggle") {
        if (state.kind !== "ready" || state.route.tab !== (event.index === "checks" ? "summary" : "files")) return state;
        return { ...state, expanded: state.expanded === event.index ? null : event.index };
    }
    if (state !== event.request) return state;
    if (event.type === "failed") return { kind: "error", route: state.route, error: event.error };
    const route = state.route.tab === "summary" ? { ...state.route, pr: reference(event.data) } : state.route;
    return { kind: "ready", route, data: event.data, bytes: state.bytes };
}

// Match cap_input in apps/desktop/src/plugin_host/ui/code_node.rs.
function truncated(patch) {
    if (Buffer.byteLength(patch, "utf8") > 512 * 1024) return true;
    let lines = 0;
    for (let i = patch.indexOf("\n"); i !== -1; i = patch.indexOf("\n", i + 1)) {
        if (++lines === 2000) return i < patch.length - 1;
    }
    return false;
}

async function load(Process, cwd, route, measure) {
    async function gh(args) {
        const result = await Process.RunAsync({
            program: "gh", args, cwd, timeout: 30,
            env: { GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", NO_COLOR: "1" },
        });
        if (!result.ok) {
            if (result.timedOut) throw new Error("timeout");
            if (result.error) throw new Error("install");
            const message = result.stderr.toLowerCase();
            if (message.includes("auth login") || message.includes("401")) throw new Error("login");
            if (message.includes("remote") || message.includes("not a git repository")) throw new Error("repository");
            throw new Error("unavailable");
        }
        if (measure) measure(Buffer.byteLength(result.stdout, "utf8"));
        return JSON.parse(result.stdout);
    }

    if (route.tab === "branch") {
        const pr = await gh(["pr", "view", "--json", `${fields},state`]);
        return pr.state === "OPEN" ? reference(pr) : null;
    }
    if (!route.pr) {
        // gh's closed state also includes merged pull requests.
        const search = route.tab === "closed" ? ["--search", "is:unmerged"] : [];
        const items = await gh(["pr", "list", "--state", route.tab, ...search, "--limit", "100", "--json", fields]);
        const head = await Process.RunAsync({ program: "git", args: ["branch", "--show-current"], cwd, timeout: 5 });
        return { items, branch: head.ok ? head.stdout.trim() : "" };
    }
    const pr = route.pr;
    if (route.tab === "summary") {
        return gh(["pr", "view", pr.url || String(pr.number), "--json", `${fields},body,state,additions,deletions,changedFiles,reviewDecision,statusCheckRollup,comments,reviews`]);
    }
    const endpoint = route.tab === "files" ? "files" : "comments";
    const parts = pr.url.split("/");
    const path = `repos/${parts[3]}/${parts[4]}/pulls/${pr.number}/${endpoint}?per_page=20&page=${route.page}`;
    const projection = endpoint === "files"
        ? "[.[] | {filename,additions,deletions,patch}]"
        : "[.[] | {author:.user.login,path,line,body}]";
    return gh(["api", "--hostname", parts[2], path, "--jq", projection]);
}

module.exports = { load, step, current, filter, checkGroup, target, reference, truncated };
