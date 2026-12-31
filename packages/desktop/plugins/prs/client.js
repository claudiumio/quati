const fields = "number,title,url,author,isDraft,isCrossRepository,headRefName,baseRefName";
// A list row carries its own state and checks, so the list reads by what each pull request is,
// not by the filter above it.
const listFields = `${fields},state,statusCheckRollup,reviewRequests,reviewDecision,latestReviews,mergeable`;
const detailFields = `${fields},body,state,additions,deletions,changedFiles,reviewDecision,statusCheckRollup,comments,reviews,commits,reviewRequests,latestReviews,mergeable`;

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

function current(pr, branch, linkedUrl) {
    if (linkedUrl && pr.url === linkedUrl) return true;
    return !!branch && !pr.isCrossRepository && pr.headRefName === branch;
}

function filter(items, branch, text, linkedUrl) {
    const query = text.trim().toLowerCase();
    return items.filter((pr) =>
        `#${pr.number} ${pr.title} @${pr.author?.login} ${pr.headRefName}`.toLowerCase().includes(query)
    ).sort((a, b) => Number(current(b, branch, linkedUrl)) - Number(current(a, branch, linkedUrl)));
}

// The state GitHub draws for a pull request: open, draft (open and marked), merged or closed.
function stateOf(pr) {
    if (pr == null) return null;
    const state = String(pr.state || "").toLowerCase();
    if (state === "open") return pr.isDraft ? "draft" : "open";
    if (state === "merged" || state === "closed") return state;
    return null;
}

function timeOf(value) {
    const time = Date.parse(value || "");
    return Number.isNaN(time) ? 0 : time;
}

// The pull request's conversation: comments, reviews and commits, newest first so the latest
// answer is the first one read.
function timeline(data) {
    const items = [];
    for (const comment of data.comments || []) {
        items.push({
            kind: "comment", id: comment.id, at: comment.createdAt,
            author: comment.author?.login || comment.author?.name || "",
            login: comment.author?.login || "", body: comment.body,
        });
    }
    for (const review of data.reviews || []) {
        items.push({
            kind: "review", id: review.id, at: review.submittedAt || review.createdAt,
            author: review.author?.login || review.author?.name || "",
            login: review.author?.login || "", state: review.state, body: review.body,
        });
    }
    for (const commit of data.commits || []) {
        const authors = (commit.authors || []).map((author) => ({
            login: author?.login || "", name: author?.name || "",
        }));
        const first = authors[0];
        items.push({
            kind: "commit", id: commit.oid, at: commit.committedDate || commit.authoredDate,
            author: first?.login || first?.name || "", login: first?.login || "",
            authors, oid: commit.oid, title: commit.messageHeadline,
        });
    }
    return items.sort((a, b) => timeOf(b.at) - timeOf(a.at));
}

function checkGroup(check) {
    const status = check.conclusion || check.state || check.status;
    if (status === "SUCCESS") return "passed";
    if (["SKIPPED", "NEUTRAL"].includes(status)) return "skipped";
    if (["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STALE", "STARTUP_FAILURE"].includes(status)) return "failed";
    return "pending";
}

// The checks summary GitHub shows on a row: a failure wins, then a run still going, then success.
function rollup(checks) {
    if (!Array.isArray(checks) || checks.length === 0) return null;
    let pending = false;
    let passed = false;
    let skipped = false;
    for (const check of checks) {
        const group = checkGroup(check);
        if (group === "failed") return "failed";
        if (group === "pending") pending = true;
        else if (group === "passed") passed = true;
        else skipped = true;
    }
    if (pending) return "pending";
    if (passed) return "passed";
    if (skipped) return "skipped";
    return null;
}

// Why an open pull request waits for the person signed in to gh, and the tab that answers it. Null
// when it does not, or when GitHub did not say who that person is.
function need(pr) {
    if (stateOf(pr) !== "open" || !pr.attention?.viewer) return null;
    const viewer = pr.attention.viewer;
    if (pr.author?.login !== viewer) {
        const asked = pr.reviewRequests?.some((request) => request.login === viewer);
        return asked ? { kind: "review", go: "files" } : null;
    }
    const failed = (pr.statusCheckRollup || []).filter((check) => checkGroup(check) === "failed");
    if (failed.length) return { kind: "failed", name: failed[0].name || failed[0].context, count: failed.length };
    if (pr.reviewDecision === "CHANGES_REQUESTED") {
        // Inline comments live in the Comments tab; a review written only in its body is in the PR on GitHub.
        const inline = pr.attention.threads.some((login) => login !== viewer);
        return { kind: "changes", name: reviewer(pr), go: inline ? "comments" : "github" };
    }
    const waiting = pr.attention.threads.find((login) => login !== viewer);
    if (waiting) return { kind: "reply", name: waiting, go: "comments" };
    const settled = rollup(pr.statusCheckRollup) !== "pending" && pr.mergeable !== "CONFLICTING";
    if (pr.reviewDecision === "APPROVED" && settled) return { kind: "ready", go: "github" };
    return null;
}

// Who gave the review decision a pull request carries.
function reviewer(pr) {
    return pr.latestReviews?.find((review) => review.state === pr.reviewDecision)?.author?.login || "";
}

function step(state, event) {
    if (event.type === "open") return { kind: "loading", route: event.route };
    if (event.type === "toggle") {
        if (state.kind === "ready" && event.index === "description") return { ...state, described: !state.described };
        if (state.kind !== "ready" || state.route.tab !== (event.index === "checks" ? "summary" : "files")) return state;
        return { ...state, expanded: state.expanded === event.index ? null : event.index };
    }
    if (state !== event.request) return state;
    if (event.type === "failed") return { kind: "error", route: state.route, error: event.error };
    if (state.route.landing) {
        // The first list opens on what waits for the reader, when something does.
        const tab = event.data.items.some(need) ? "mine" : "open";
        return { kind: "ready", route: { tab, page: 1 }, data: event.data, bytes: state.bytes };
    }
    if (state.route.tab !== "summary") return { kind: "ready", route: state.route, data: event.data, bytes: state.bytes };
    // The header keeps its totals while the reader moves between the pull request's tabs.
    const { additions, deletions, changedFiles, attention } = event.data;
    return {
        kind: "ready", data: event.data, bytes: state.bytes,
        route: { ...state.route, pr: { ...reference(event.data), additions, deletions, changedFiles, attention } },
        expanded: rollup(event.data.statusCheckRollup) === "failed" ? "checks" : null,
    };
}

// The signed-in person and, for each unresolved thread, the last to speak in it.
function attentionOf(viewer, threads) {
    if (!viewer?.login) return null;
    const open = (threads || []).filter((thread) => !thread.isResolved);
    return { viewer: viewer.login, threads: open.map((thread) => thread.comments?.nodes?.[0]?.author?.login || "ghost") };
}

// The next page of one pull request's review threads, since GitHub returns at most 100 per call.
async function moreThreads(gh, url, number, cursor) {
    const [, , host, owner, name] = url.split("/");
    const query = "query($owner:String!,$name:String!,$number:Int!,$cursor:String!){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewThreads(first:100,after:$cursor){pageInfo{hasNextPage endCursor} nodes{isResolved comments(last:1){nodes{author{login}}}}}}}}";
    const answer = await gh(["api", "graphql", "--hostname", host, "-f", `query=${query}`, "-f", `owner=${owner}`, "-f", `name=${name}`, "-F", `number=${number}`, "-f", `cursor=${cursor}`]);
    return answer.data?.repository?.pullRequest?.reviewThreads;
}

// Every open pull request's signed-in reader and complete thread list, page by page.
async function openAttention(gh, url) {
    const [, , host, owner, name] = url.split("/");
    const query = "query($owner:String!,$name:String!,$cursor:String){viewer{login} repository(owner:$owner,name:$name){pullRequests(states:OPEN,first:100,after:$cursor,orderBy:{field:CREATED_AT,direction:DESC}){pageInfo{hasNextPage endCursor} nodes{number reviewThreads(first:100){pageInfo{hasNextPage endCursor} nodes{isResolved comments(last:1){nodes{author{login}}}}}}}}}";
    const nodes = new Map();
    let viewer = null;
    let cursor = null;
    for (;;) {
        const args = ["api", "graphql", "--hostname", host, "-f", `query=${query}`, "-f", `owner=${owner}`, "-f", `name=${name}`];
        if (cursor) args.push("-f", `cursor=${cursor}`);
        else args.push("-F", "cursor=null");
        const answer = await gh(args);
        viewer = answer.data?.viewer || viewer;
        const page = answer.data?.repository?.pullRequests;
        for (const pr of page?.nodes || []) nodes.set(pr.number, pr);
        if (!page?.pageInfo?.hasNextPage) break;
        cursor = page.pageInfo.endCursor;
    }
    for (const pr of nodes.values()) {
        while (pr.reviewThreads?.pageInfo?.hasNextPage) {
            const next = await moreThreads(gh, url, pr.number, pr.reviewThreads.pageInfo.endCursor);
            pr.reviewThreads.nodes = [...(pr.reviewThreads.nodes || []), ...(next?.nodes || [])];
            pr.reviewThreads.pageInfo = next?.pageInfo;
        }
    }
    return { viewer, nodes };
}

async function load(Process, cwd, route, measure) {
    let bytes = 0;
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
        bytes += Buffer.byteLength(result.stdout, "utf8");
        if (measure) measure(bytes);
        return JSON.parse(result.stdout);
    }

    // The pull request a conversation follows, by branch or by pin. Null once it is not open
    // anymore, so the header moves on to the next one or to nothing.
    if (route.tab === "branch" || route.tab === "link") {
        const args = ["pr", "view"];
        if (route.tab === "link") args.push(route.pr?.url || String(route.pr?.number));
        args.push("--json", `${fields},state`);
        const pr = await gh(args);
        return pr.state === "OPEN" ? reference(pr) : null;
    }
    if (!route.pr) {
        const open = route.tab === "mine" || route.tab === "open";
        // gh's closed state also includes merged pull requests.
        const search = route.tab === "closed" ? ["--search", "is:unmerged"] : [];
        let items = await gh(["pr", "list", "--state", open ? "open" : route.tab, ...search, "--limit", "100", "--json", listFields]);
        if (open && items.length) {
            const attention = await openAttention(gh, items[0].url).catch((error) => {
                // Only "needs me" depends on this answer; the open list reads without it.
                if (route.tab === "mine") throw error;
                return null;
            });
            items = items.map((pr) => ({ ...pr, attention: attentionOf(attention?.viewer, attention?.nodes.get(pr.number)?.reviewThreads?.nodes) }));
        }
        const head = await Process.RunAsync({ program: "git", args: ["branch", "--show-current"], cwd, timeout: 5 });
        return { items, branch: head.ok ? head.stdout.trim() : "" };
    }
    const pr = route.pr;
    if (route.tab === "summary") {
        const detail = gh(["pr", "view", pr.url || String(pr.number), "--json", detailFields]);
        // Who is signed in and who spoke last in each open thread. The pull request still reads
        // without it.
        const [data, attention] = await Promise.all([
            detail,
            Promise.resolve(pr.url || detail.then((answer) => answer.url)).then(async (url) => {
                const [, , host, owner, name] = url.split("/");
                const query = "query($owner:String!,$name:String!,$number:Int!){viewer{login} repository(owner:$owner,name:$name){pullRequest(number:$number){reviewThreads(first:100){pageInfo{hasNextPage endCursor} nodes{isResolved comments(last:1){nodes{author{login}}}}}}}}";
                const answer = await gh(["api", "graphql", "--hostname", host, "-f", `query=${query}`, "-f", `owner=${owner}`, "-f", `name=${name}`, "-F", `number=${pr.number}`]);
                const viewer = answer.data?.viewer;
                let page = answer.data?.repository?.pullRequest?.reviewThreads;
                const threads = [...(page?.nodes || [])];
                while (page?.pageInfo?.hasNextPage) {
                    page = await moreThreads(gh, url, pr.number, page.pageInfo.endCursor);
                    threads.push(...(page?.nodes || []));
                }
                return attentionOf(viewer, threads);
            }).catch(() => null),
        ]);
        return { ...data, attention };
    }
    // A tab opened from a badge or a link may know only the number: ask GitHub for the URL the
    // files and comments endpoints are built from.
    if (!pr.url) {
        const known = await gh(["pr", "view", String(pr.number), "--json", "url"]);
        pr.url = known.url;
    }
    const parts = pr.url.split("/");
    const base = `repos/${parts[3]}/${parts[4]}/pulls/${pr.number}`;
    if (route.tab === "files") {
        const path = `${base}/files?per_page=20&page=${route.page}`;
        return gh(["api", "--hostname", parts[2], path, "--jq", "[.[] | {filename,additions,deletions,patch}]"]);
    }
    // Newest first; the page holds the comments a reader wants first, not the oldest batch.
    const path = `${base}/comments?per_page=20&page=${route.page}&sort=created&direction=desc`;
    const projection = "[.[] | {id,author:.user.login,avatar:.user.avatar_url,path,line,original_line,body,created_at}]";
    const query = "query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewThreads(first:100){nodes{isResolved isOutdated comments(first:100){nodes{databaseId}}}}}}}";
    const [comments, threads] = await Promise.all([
        gh(["api", "--hostname", parts[2], path, "--jq", projection]),
        gh(["api", "graphql", "--hostname", parts[2], "-f", `query=${query}`, "-f", `owner=${parts[3]}`, "-f", `name=${parts[4]}`, "-F", `number=${pr.number}`]),
    ]);
    const states = new Map();
    for (const thread of threads.data?.repository?.pullRequest?.reviewThreads?.nodes || []) {
        for (const node of thread.comments?.nodes || []) {
            states.set(node.databaseId, thread);
        }
    }
    return comments
        .map((comment) => {
            const thread = states.get(comment.id);
            return { ...comment, resolved: thread ? thread.isResolved : null, outdated: thread ? thread.isOutdated : false };
        })
        .sort((a, b) => timeOf(b.created_at) - timeOf(a.created_at));
}

module.exports = { load, step, current, filter, checkGroup, rollup, stateOf, need, reviewer, target, reference, timeline };
