// The GitHub plugin: pull requests of a session's own repository, read through the GitHub CLI.
// The Pull requests tab lists them, each pull request opens a tab of its own beside it, the header
// carries the pull request this conversation follows (`#12`), and `PR #12` in a prompt or reply
// opens that pull request's tab.

// How long the branch's pull request stays trusted before the header asks again.
const HEAD_TTL_MS = 60_000;
// The sidebar badge asks GitHub again after this long; the header asks sooner.
const BADGE_TTL_MS = 2 * 60_000;
const BADGE_CONCURRENCY = 2;
// How often a tab on screen asks GitHub again while the window has focus.
const TAB_TTL_MS = 30_000;
// Tabs kept in memory: past this many (or this many bytes) the least recently shown tab reloads
// from GitHub when it comes back.
const TAB_LIMIT = 8;
const TAB_BYTES = 6 * 1024 * 1024;

// The list keeps a tab of its own; a pull request's tab is `pr-<number>@<owner>/<repo>`.
const HOME = "main";
const PR = "pr-";
const PR_URL = /^https:\/\/github\.com\/([A-Za-z0-9-]+\/[A-Za-z0-9_.-]+)\/pull\/[1-9]\d{0,9}(?:[/?#]|$)/;

// How a thread's title keeps itself current: off, the pull request it follows, the agent's
// latest work, or the pull request when there is one and the work otherwise.
const TITLE_MODES = ["off", "pr", "work", "auto"];
// The server waits for the title model while handling an empty-title PATCH.
const TITLE_TIMEOUT_S = 120;

// One thread's title generation: "idle", "running", or "stale" when more work finished after the
// running one read the conversation. "ask" wants a title; "settled" ends a request whose thread
// still follows its work, "dropped" one whose thread no longer does.
function stepTitle(state, event) {
    if (event === "ask") return state === "idle" ? { state: "running", send: true } : { state: "stale", send: false };
    if (event === "settled" && state === "stale") return { state: "running", send: true };
    return { state: "idle", send: false };
}

function prRepo(pr) {
    const match = pr?.url ? PR_URL.exec(pr.url) : null;
    return match ? match[1] : "";
}

function prTab(pr) {
    const repo = prRepo(pr);
    return repo ? `${PR}${pr.number}@${repo}` : `${PR}${pr.number}`;
}

// The words a pull request's tab carries: its number, then the title once one is known.
function tabTitle(ref, number) {
    return ref?.title ? `#${number} ${ref.title}` : `#${number}`;
}

function tabNumber(tab) {
    if (!tab.startsWith(PR)) {
        return null;
    }
    const match = /^([1-9][0-9]{0,9})(?:@|$)/.exec(tab.slice(PR.length));
    return match ? Number(match[1]) : null;
}

module.exports = function conversation(ctx, env) {
    const I18n = ctx.GetService("I18n");
    const Sessions = ctx.GetService("Sessions");
    const Server = ctx.GetService("Server");
    const Layout = ctx.GetService("Layout");
    const Process = ctx.GetService("Process");
    const Images = ctx.GetService("Images");
    const Theme = ctx.GetService("Theme");
    const Composer = ctx.GetService("Composer");
    const System = ctx.GetService("System");
    const Store = ctx.GetService("Store");
    const Dialog = ctx.GetService("Dialog");
    // The pull request this conversation follows. `null` follows the branch, a stored pull
    // request pins another one, as a review of a branch that isn't checked out.
    const linked = Store.SessionValue("linked", { pr: null });
    // How each thread's title follows a pull request or the agent's work; absent is "off".
    const titleMode = Store.SessionValue("titleMode", "off");
    let branch = null;
    // The pinned pull request's own answer, on the same clock as the branch's.
    let pin = null;
    const changed = ctx.CreateSignal();
    const search = ctx.CreateEditor("");
    search.Changed.Connect(() => changed.Fire());
    linked.Changed.Connect(() => {
        changed.Fire();
        refreshBadges();
        syncTitles();
    });
    // One view per tab, holding the folder it was read in: its route, loading state and diff.
    const tabs = new Map();
    let nextKey = 0;
    // The session whose query the filter editor holds.
    let querySession = null;
    const badgeDirs = new Map(); // checkout directory -> { loading, pr, at }
    const publishedBadges = new Map(); // sessionId -> short label set with Sessions.SetOwner
    const pinReads = new Map(); // sessionId -> { kind: "loading" | "ready", url, at } of its pinned pull request
    const badgeQueue = []; // reads waiting for a free slot
    let badgeActive = 0;
    let badgeTimer = null;
    let badgeRefreshTimer = null;
    let tabTimer = null;
    let focused = true;
    // Title writes waiting for the server: the text a thread's title was last asked to become,
    // where its generation stands, and the title each thread had when its run started.
    const pendingTitles = new Map(); // sessionId -> title being written
    const titleRuns = new Map(); // sessionId -> stepTitle state, absent while idle
    const startedTitles = new Map(); // sessionId -> title when its execution started
    env.ligado.Changed.Connect(() => {
        if (!env.ligado.Get()) {
            tabs.clear();
            querySession = null;
            branch = null;
            pin = null;
            badgeQueue.length = 0;
            badgeDirs.clear();
            pinReads.clear();
            badgeRefreshTimer?.cancel?.();
            badgeRefreshTimer = null;
        }
        changed.Fire();
        refreshBadges();
        syncTitles();
    });

    // The sidebar shows the pull request each thread follows: the pinned one or the branch's.
    // The session owner badge carries it to the native row; a click opens `quati-pr:<number>`.
    function badgeSessions() {
        if (typeof Sessions.List !== "function") return [];
        let list = [];
        try {
            list = Sessions.List({ server: "local" }) || [];
        } catch {
            return [];
        }
        return list.filter((session) => session && session.serverId === "local" && session.directory && !session.parentId);
    }

    function refreshBadges() {
        if (typeof Sessions.SetOwner !== "function") {
            syncTitles();
            return;
        }
        const rows = env.ligado.Get() ? badgeSessions() : [];
        const wanted = new Map();
        const pins = new Set();
        for (const session of rows) {
            const pinned = followed(session);
            const pr = pinned?.number ? pinned : badgeDirs.get(session.directory)?.pr;
            if (pr?.number) wanted.set(session.id, `#${pr.number}`);
            if (!pinned?.number) queueBranchBadge(session.directory);
            else if (["pr", "auto"].includes(modeOf(session.id))) {
                pins.add(session.id);
                queuePin(session, pinned);
            }
        }
        for (const id of [...pinReads.keys()]) {
            if (!pins.has(id)) pinReads.delete(id);
        }
        for (const id of [...publishedBadges.keys()]) {
            if (wanted.has(id)) continue;
            Sessions.SetOwner(id, null);
            publishedBadges.delete(id);
        }
        for (const [id, badge] of wanted) {
            if (publishedBadges.get(id) === badge) continue;
            Sessions.SetOwner(id, { badge, icon: "pull-request" });
            publishedBadges.set(id, badge);
        }
        syncTitles();
        scheduleBadgeRefresh();
    }

    // The session a title write targets: a root thread of the app's own server.
    function titleSession(session) {
        return session != null && session.serverId === "local" && !!session.directory && !session.parentId;
    }

    function sessionOf(id) {
        if (typeof Sessions.Get !== "function") return null;
        return Sessions.Get(id, "local") || Sessions.Get(id);
    }

    function modeOf(id) {
        const mode = titleMode.Get(id);
        return TITLE_MODES.includes(mode) ? mode : "off";
    }

    // The pull request that names this thread: its pinned one, else the branch's cached answer.
    function prOf(session) {
        if (!env.ligado.Get()) return null;
        const pinned = followed(session);
        if (pinned?.number) return pinned;
        return badgeDirs.get(session.directory)?.pr ?? null;
    }

    function followsPr(session, mode) {
        return env.ligado.Get() && (mode === "pr" || mode === "auto") && !!prOf(session)?.title;
    }

    function followsWork(session, mode) {
        if (mode === "work") return true;
        return mode === "auto" && !(env.ligado.Get() && prOf(session)?.title);
    }

    function titlePath(id) {
        return `/api/session/${Server.EncodeUri(id)}`;
    }

    // Sets a thread's title, skipping one it already has and coalescing a repeated ask.
    function writeTitle(session, title) {
        if (!titleSession(session) || typeof title !== "string" || !title) return;
        if (session.title === title) return;
        if (pendingTitles.get(session.id) === title) return;
        pendingTitles.set(session.id, title);
        task.spawn(async () => {
            try {
                await Server.RequestAsync("PATCH", titlePath(session.id), { title }, {
                    server: "local",
                    timeout: 30,
                });
            } catch {
                // The next session event or pull request refresh asks again.
            }
            if (pendingTitles.get(session.id) === title) pendingTitles.delete(session.id);
        });
    }

    // Asks the server to name the thread from its conversation. The server answers once the title
    // model is done, so one generation per thread is in flight and later work waits for it.
    function regenerateTitle(id, event = "ask") {
        const next = stepTitle(titleRuns.get(id) ?? "idle", event);
        if (next.state === "idle") titleRuns.delete(id);
        else titleRuns.set(id, next.state);
        if (!next.send) return;
        task.spawn(async () => {
            try {
                await Server.RequestAsync("PATCH", titlePath(id), { title: "" }, {
                    server: "local",
                    timeout: TITLE_TIMEOUT_S,
                });
            } catch {
                // A failed generation leaves the current title in place.
            }
            const session = sessionOf(id);
            regenerateTitle(id, titleSession(session) && followsWork(session, modeOf(id)) ? "settled" : "dropped");
        });
    }

    // Keeps every local root thread's title on its pull request when its mode asks for it.
    function syncTitles() {
        if (typeof Sessions.List !== "function") return;
        for (const session of badgeSessions()) {
            const mode = modeOf(session.id);
            if (!followsPr(session, mode)) continue;
            writeTitle(session, prOf(session)?.title);
        }
    }

    function applyTitleMode(sessionId, mode) {
        const session = sessionOf(sessionId);
        if (!titleSession(session) || mode === "off") return;
        if (followsPr(session, mode)) {
            writeTitle(session, prOf(session)?.title);
            return;
        }
        if (env.ligado.Get() && (mode === "pr" || mode === "auto")) {
            // The branch's pull request has not been read yet: it applies once the badge refresh
            // answers. Automatic threads still follow the work meanwhile.
            queueBranchBadge(session.directory);
            if (mode === "auto") regenerateTitle(session.id);
            return;
        }
        if (followsWork(session, mode)) regenerateTitle(session.id);
    }

    async function chooseTitleMode(sessionId) {
        const session = sessionOf(sessionId);
        if (!titleSession(session)) return;
        const current = modeOf(session.id);
        const picked = await Dialog.SelectAsync({
            title: I18n.T("titleMode.title"),
            body: I18n.T("titleMode.body"),
            value: current,
            options: TITLE_MODES.map((mode) => ({
                value: mode,
                label: I18n.T(`titleMode.option.${mode}.label`),
                description: I18n.T(`titleMode.option.${mode}.description`),
            })),
        });
        if (picked == null || !TITLE_MODES.includes(picked) || picked === modeOf(session.id)) return;
        titleMode.Set(session.id, picked);
        applyTitleMode(session.id, picked);
    }

    function queueBranchBadge(directory) {
        const cached = badgeDirs.get(directory);
        if (cached?.loading) return;
        if (cached && Date.now() - cached.at < BADGE_TTL_MS) return;
        const request = { loading: true, pr: cached?.pr ?? null, at: cached?.at ?? 0 };
        badgeDirs.set(directory, request);
        badgeQueue.push(async () => {
            if (badgeDirs.get(directory) !== request) return;
            let pr = null;
            try {
                pr = await require("./client").load(Process, directory, { tab: "branch" });
            } catch {
                // No GitHub access, no repository, or no pull request for this branch: no badge.
            }
            if (badgeDirs.get(directory) !== request) return;
            badgeDirs.set(directory, { loading: false, pr, at: Date.now() });
            refreshBadges();
        });
        pumpBadgeQueue();
    }

    // Reads a thread's pinned pull request again even while another thread is on screen, where
    // the header never asks for it.
    function queuePin(session, pinned) {
        const held = pinReads.get(session.id);
        if (held?.url === pinned.url && (held.kind === "loading" || Date.now() - held.at < BADGE_TTL_MS)) return;
        const request = { kind: "loading", url: pinned.url };
        pinReads.set(session.id, request);
        badgeQueue.push(async () => {
            if (pinReads.get(session.id) !== request) return;
            // GitHub being unreachable is not proof that the pull request went away.
            const pr = await require("./client")
                .load(Process, session.directory, { tab: "link", pr: pinned })
                .catch(() => pinned);
            if (pinReads.get(session.id) !== request) return;
            pinReads.set(session.id, { kind: "ready", url: pinned.url, at: Date.now() });
            const now = sessionOf(session.id);
            if (now?.directory !== session.directory || followed(now)?.url !== pinned.url) return;
            storePin(session, pinned, pr);
        });
        pumpBadgeQueue();
    }

    // Keeps what GitHub answered about a pin: a merged or closed one goes away, a new title stays.
    function storePin(session, pinned, pr) {
        if (pr == null) {
            // The branch may already carry the next pull request.
            if (branch?.directory === session.directory) branch = null;
            badgeDirs.delete(session.directory);
            linked.Set(session.id, { pr: null, directory: session.directory });
            return;
        }
        if (pr.title === pinned.title && pr.state === pinned.state) return;
        linked.Set(session.id, { pr: require("./client").reference(pr), directory: session.directory });
    }

    function pumpBadgeQueue() {
        while (badgeActive < BADGE_CONCURRENCY && badgeQueue.length > 0) {
            const read = badgeQueue.shift();
            badgeActive += 1;
            task.spawn(async () => {
                try {
                    await read();
                } finally {
                    badgeActive -= 1;
                    pumpBadgeQueue();
                }
            });
        }
    }

    function scheduleBadges() {
        if (badgeTimer) return;
        badgeTimer = task.delay(0.25, () => {
            badgeTimer = null;
            refreshBadges();
            syncTitles();
        });
    }

    // GitHub changes outside this app (a PR opened, merged or closed) do not touch a session:
    // ask again when the cached answer expires, so a badge never stays stale only because
    // nothing else happened.
    function scheduleBadgeRefresh() {
        if (badgeRefreshTimer || !env.ligado.Get()) return;
        if (badgeDirs.size === 0 && publishedBadges.size === 0) return;
        badgeRefreshTimer = task.delay(BADGE_TTL_MS / 1000, () => {
            badgeRefreshTimer = null;
            if (!env.ligado.Get()) return;
            refreshBadges();
        });
    }

    function localSession(session) {
        return Server.IsLocal() && session != null && session.serverId === "local" && !!session.directory;
    }

    function routed(id, directory) {
        const session = Sessions.Routed();
        return env.ligado.Get() && localSession(session) && session.id === id && session.directory === directory;
    }

    // Drops the least recently shown tabs once the cache outgrows its count or byte budget, never
    // the one being asked for: a tab that comes back reloads from GitHub.
    function trim(keep) {
        let bytes = 0;
        for (const tab of tabs.values()) {
            bytes += tab.state?.bytes || 0;
        }
        for (const [key, tab] of tabs) {
            if (tabs.size <= TAB_LIMIT && bytes <= TAB_BYTES) break;
            if (key === keep) continue;
            bytes -= tab.state?.bytes || 0;
            tabs.delete(key);
        }
    }

    // Comments, reviews and checks arrive on GitHub without touching the session, so the tabs on
    // screen ask again by themselves. A hidden tab or a window without focus waits to be seen.
    function refreshTabs(force) {
        if (!focused) return;
        const session = Sessions.Routed();
        for (const tab of tabs.values()) {
            if (tab.tab === HOME) {
                if (tab.sessionId !== session?.id) continue;
            } else if (session && findPR(session.id, tab.tab) !== tab) {
                continue;
            }
            pane(tab, session).refresh(force);
        }
        scheduleTabRefresh();
    }

    function scheduleTabRefresh() {
        if (tabTimer || !focused || tabs.size === 0) return;
        tabTimer = task.delay(TAB_TTL_MS / 1000, () => {
            tabTimer = null;
            refreshTabs(true);
        });
    }

    ctx.FocusChanged.Connect((value) => {
        focused = value;
        refreshTabs(false);
    });

    // A session that moved keeps its ID, not its folder: the views read in the old folder go
    // away, so the strip never draws another project's pull requests.
    function forgetMovedTabs() {
        let dropped = false;
        for (const [key, tab] of tabs) {
            const session = Sessions.Get(tab.openedBy ?? tab.sessionId);
            if (session != null && session.directory === tab.directory) continue;
            tabs.delete(key);
            dropped = true;
        }
        if (dropped) changed.Fire();
    }

    function stripOf(sessionId) {
        return typeof Layout.PanelStrip === "function" ? Layout.PanelStrip(sessionId) : sessionId;
    }

    // A pull request's tab belongs to the strip that shows it: split threads share one record,
    // independent strips keep their own. The list (`HOME`) stays per focused session.
    function findPR(sessionId, tab) {
        const strip = stripOf(sessionId);
        const candidates = [];
        for (const held of tabs.values()) {
            if (held.tab === tab && stripOf(held.sessionId) === strip) candidates.push(held);
        }
        if (!candidates.length) return null;
        const visible = candidates.filter((held) => Layout.PanelState(tab, held.sessionId) === "visible");
        const pool = visible.length ? visible : candidates;
        const own = pool.find((held) => held.sessionId === sessionId);
        const chosen = own || pool.reduce((a, b) => ((b.at || 0) > (a.at || 0) ? b : a));
        chosen.sessionId = sessionId;
        return chosen;
    }

    function record(sessionId, directory, tab) {
        if (tab !== HOME) {
            const found = findPR(sessionId, tab);
            if (found) {
                tabs.delete(found.key);
                tabs.set(found.key, found);
                return found;
            }
        }
        const key = tab === HOME ? `${sessionId}\n${HOME}` : `${tab}\n${++nextKey}`;
        const held = tabs.get(key);
        if (held && (tab !== HOME || held.directory === directory)) {
            tabs.delete(key);
            tabs.set(key, held);
            return held;
        }
        const fresh = { key, sessionId, openedBy: sessionId, directory, tab, ref: null, state: null, diff: null, query: "", at: 0, refreshing: null, below: false, fresh: null };
        tabs.set(key, fresh);
        trim(key);
        return fresh;
    }

    // The pull request a tab stands for: what the row, badge or header knew, then what GitHub
    // answered once the tab loaded.
    function remember(tab, pr) {
        if (pr == null || pr.number == null) return tab.ref;
        // Another repository's pull request with the same number starts the tab over, and so does
        // a newer URL for this one: the route, the data and the title all belong to the old one.
        if (pr.url && tab.ref?.url && pr.url !== tab.ref.url) {
            tab.ref = null;
            tab.state = null;
            tab.diff = null;
        }
        const held = tab.ref || {};
        const next = { ...held, ...pr };
        next.url = pr.url || held.url;
        next.title = pr.title || held.title;
        next.state = pr.state || held.state;
        tab.ref = next;
        return next;
    }

    // The pull request a conversation pins, while it still belongs to the folder it was pinned in.
    // A session that moved keeps its ID but not its repository, so the pin waits for it to return.
    function followed(session) {
        const follow = linked.Get(session.id);
        const pr = follow?.pr;
        if (!pr?.number) return null;
        if (follow.directory && follow.directory !== session.directory) return null;
        return pr;
    }

    function head(session, refresh) {
        const pinned = followed(session);
        if (pinned) return pinHead(session, pinned, refresh);
        const cached = branch?.directory === session.directory ? branch : null;
        if (!cached || (cached.kind === "ready" && (refresh || Date.now() - cached.at >= HEAD_TTL_MS))) {
            const request = { kind: "loading", directory: session.directory, pr: cached?.pr };
            branch = request;
            task.defer(async () => {
                if (branch !== request) return;
                if (!routed(session.id, request.directory)) {
                    branch = null;
                    changed.Fire();
                    return;
                }
                let pr = null;
                let error = null;
                try {
                    pr = await require("./client").load(Process, session.directory, { tab: "branch" });
                } catch (failure) {
                    // No GitHub access, no repository, or no pull request for this branch: the
                    // header carries the failure so it can say what went wrong.
                    error = failure.message;
                }
                if (branch !== request) return;
                branch = { kind: "ready", directory: request.directory, pr, error, at: Date.now() };
                if (typeof Sessions.SetOwner === "function") {
                    badgeDirs.set(request.directory, { loading: false, pr, at: Date.now() });
                    refreshBadges();
                } else {
                    syncTitles();
                }
                changed.Fire();
            });
        }
        return { pr: cached?.pr, pinned: false, error: cached?.error ?? null };
    }

    // The pin is asked again on the branch's clock: once it merges or closes, the header follows
    // the branch again, which answers with the next pull request or with nothing.
    function pinHead(session, pinned, refresh) {
        const held = pin?.url === pinned.url ? pin : null;
        if (!held || (held.kind === "ready" && (refresh || Date.now() - held.at >= HEAD_TTL_MS))) {
            const request = { kind: "loading", directory: session.directory, url: pinned.url, pr: held?.pr ?? pinned };
            pin = request;
            task.defer(async () => {
                if (pin !== request) return;
                if (!routed(session.id, request.directory)) {
                    pin = null;
                    changed.Fire();
                    return;
                }
                // GitHub being unreachable is not proof that the pull request went away.
                let error = null;
                const pr = await require("./client")
                    .load(Process, session.directory, { tab: "link", pr: pinned })
                    .catch((failure) => {
                        error = failure.message;
                        return pinned;
                    });
                if (pin !== request) return;
                // The conversation may have unlinked, linked another pull request, or moved folders
                // while GitHub answered: the reply belongs to the link that asked.
                if (followed(session)?.url !== pinned.url) {
                    pin = null;
                    changed.Fire();
                    return;
                }
                pin = pr == null ? null : { kind: "ready", directory: request.directory, url: request.url, pr, error, at: Date.now() };
                storePin(session, pinned, pr);
                changed.Fire();
            });
        }
        return { pr: held?.pr ?? pinned, pinned: true, error: held?.error ?? null };
    }

    function openPRTab(session, pr) {
        if (!localSession(session) || pr == null || pr.number == null) return;
        const tab = prTab(pr);
        const held = record(session.id, session.directory, tab);
        const before = held.ref?.url;
        remember(held, pr);
        // A tab started over for another repository belongs to the session that opened it.
        if (!before || (pr.url && before !== pr.url)) {
            held.sessionId = session.id;
            held.directory = session.directory;
        }
        // The list is the panel's home. It is added only when it is missing: once it is in the
        // strip it stays quiet in the background instead of being opened again.
        if (Layout.PanelState("main", session.id) === "closed") {
            Layout.OpenPanel("main", { sessionId: session.id, instance: HOME, background: true, mode: "append" });
        }
        Layout.OpenPanel("main", { sessionId: session.id, instance: tab });
        changed.Fire();
    }

    function openPR(target) {
        const session = Sessions.Routed();
        if (!localSession(session) || target == null || (!env.ligado.Get() && target.url)) return;
        // A badge click carries only the number: the pinned or cached reference adds its URL.
        const known = target.url ? null : [followed(session), badgeDirs.get(session.directory)?.pr].find((pr) => pr?.number === target.number);
        openPRTab(session, known ? { ...known, number: target.number } : target);
    }

    // One tab's view: its route, its data and its own actions. A pull request's tab keeps the
    // folder it was read in; the list and the actions (link, chat) follow the focused thread.
    function pane(tab, session) {
        const client = require("./client");
        const home = tab.tab === HOME;
        const focusedSession = () => Sessions.Routed();
        const directory = home ? session.directory : tab.directory;
        const current = () => home ? routed(session.id, session.directory) : env.ligado.Get() && !!tab.directory && tabs.get(tab.key) === tab;
        function open(route) {
            if (!current()) return;
            tab.diff = null;
            if (!route.pr) head(session, true);
            const request = client.step(tab.state, { type: "open", route });
            tab.state = request;
            tab.at = Date.now();
            tab.refreshing = null;
            tab.below = false;
            tab.fresh = null;
            task.defer(async () => {
                if (tab.state !== request || !current()) return;
                try {
                    const data = await client.load(Process, directory, route, (bytes) => { request.bytes = bytes; });
                    if (tab.state !== request) return;
                    tab.state = client.step(tab.state, { type: "loaded", request, data });
                    if (route.pr && route.tab === "summary") remember(tab, client.reference(data));
                } catch (error) {
                    if (tab.state !== request) return;
                    tab.state = client.step(tab.state, { type: "failed", request, error: error.message });
                }
                trim(tab.key);
                changed.Fire();
            });
            changed.Fire();
        }
        // An open diff is found by its position in the page, so new files wait until it closes.
        function refreshable() {
            const state = tab.state;
            return state?.kind === "ready" && !(state.route.tab === "files" && state.expanded != null);
        }
        // Reads the same route again behind what is on screen: no loading state, what the reader
        // opened stays open, and a failure keeps the last answer. What is new goes on top and would
        // push down the lines being read, so a reader further down gets it on the way back up.
        function refresh(force) {
            // A collapsed panel still draws its tab, so being drawn does not mean being seen.
            const stateSession = home ? session.id : (session?.id ?? tab.sessionId);
            if (!focused || Layout.PanelState(tab.tab, stateSession) !== "visible") return;
            if (!current() || !refreshable() || tab.refreshing) return;
            if (!force && Date.now() - tab.at < TAB_TTL_MS) return;
            const route = tab.state.route;
            const request = client.step(tab.state, { type: "open", route });
            tab.refreshing = request;
            tab.at = Date.now();
            task.defer(async () => {
                const data = await client.load(Process, directory, route, (bytes) => { request.bytes = bytes; }).catch(() => null);
                // Opening another route or reloading by hand drops this answer.
                if (tab.refreshing !== request) return;
                tab.refreshing = null;
                if (data == null || !refreshable()) return;
                const { data: shown, expanded, described } = tab.state;
                tab.fresh = tab.below ? data : null;
                tab.state = { ...client.step(request, { type: "loaded", request, data }), data: tab.below ? shown : data, expanded, described };
                if (route.pr && route.tab === "summary") remember(tab, client.reference(data));
                trim(tab.key);
                changed.Fire();
            });
        }
        const view = {
            client,
            id: home ? session.id : tab.tab,
            directory,
            search,
            changed,
            t: (key, variables) => I18n.T(key, variables),
            // What every drawn row depends on besides its own content.
            look: () => `${Theme.Current().id}:${Theme.IsDark()}:${I18n.Locale().id}`,
            linked() {
                const now = focusedSession();
                return now ? followed(now) : null;
            },
            linkedTo(pr) {
                return view.linked()?.url === pr.url;
            },
            link(pr) {
                const now = focusedSession();
                if (!localSession(now) || !current()) return;
                linked.Set(now.id, { pr: client.reference(pr), directory: now.directory });
                changed.Fire();
            },
            unlink() {
                const now = focusedSession();
                if (!localSession(now) || !current()) return;
                linked.Set(now.id, { pr: null });
                changed.Fire();
            },
            openPR(pr) {
                const now = focusedSession();
                if (now && current()) openPRTab(now, pr);
            },
            open,
            refresh,
            reachTop(reached) {
                tab.below = !reached;
                if (tab.below || tab.fresh == null) return;
                tab.state = { ...tab.state, data: tab.fresh };
                tab.fresh = null;
                changed.Fire();
            },
            toggle(index, first) {
                tab.state = client.step(tab.state, { type: "toggle", index });
                const file = tab.state.route.tab === "files" && tab.state.data?.[tab.state.expanded];
                tab.diff = file?.patch ? require("./patch").prepare(file, first) : null;
                changed.Fire();
            },
            images: Images,
            // The answer's notes made ready to draw, kept with the tab: a view lasts one render.
            kept: (tab.kept ??= {}),
            chat(pr) {
                const now = focusedSession();
                if (!localSession(now) || !Composer.Active() || Composer.Directory() !== now.directory) return;
                Composer.InsertText(`\n${I18n.T("prompt")} ${pr.url}\n`);
                Composer.Focus();
            },
            external(pr) {
                System.OpenExternal(pr.url);
            },
        };
        // The view is built before the tab's first load starts; its state and diff are the tab's.
        Object.defineProperty(view, "state", { get: () => tab.state });
        Object.defineProperty(view, "diff", { get: () => tab.diff });
        return view;
    }

    function ensure(tab, view) {
        if (tab.state != null) return;
        const number = tabNumber(tab.tab);
        view.open(number == null ? { tab: "open", page: 1, landing: true } : { tab: "summary", pr: tab.ref || { number }, page: 1 });
    }

    ctx.AddPanel({
        id: "main", title: I18n.T("panelTitle"), icon: "pull-request", order: 12, width: 480,
        description: I18n.T("openPanel"),
        mobile: { title: I18n.T("panelTitle"), order: 12, kind: "menu", icon: "pull-request" },
        // The list keeps a tab of its own; every pull request a session opened keeps one beside it.
        list(sessionId, open) {
            const out = [];
            for (const tab of open) {
                if (tab === HOME) {
                    // Closing a pull request's tab goes back to the list.
                    out.push({ instance: HOME, title: I18n.T("panelTitle"), icon: "pull-request", fallback: true });
                    continue;
                }
                const number = tabNumber(tab);
                if (number == null) continue;
                const ref = findPR(sessionId, tab)?.ref;
                out.push({
                    instance: tab,
                    // The strip measures this one while another tab is selected.
                    title: tabTitle(ref, number),
                    short: `#${number}`,
                    icon: require("./panel").statusIcon(ref),
                });
            }
            return out;
        },
        label(view, props) {
            const tab = props.instance || HOME;
            const number = tabNumber(tab);
            if (number == null) return require("./panel").label(null, null, I18n.T("panelTitle"));
            const ref = findPR(props.sessionId, tab)?.ref;
            return require("./panel").label(ref, number, ref?.title || "", props.active, I18n.T);
        },
        render(view, props) {
            const ui = require("@quati/ui");
            changed.Version();
            const session = Sessions.Routed();
            const tab = props.instance || HOME;
            if (tab !== HOME && tabNumber(tab) == null) return null;
            if (!env.ligado.Get()) return ui.col({ pad: 16, gap: 12 }, [
                ui.text(I18n.T("convite"), { wrap: true }),
                ui.button({ text: I18n.T("ligar"), onPress: () => env.liga(true) }),
            ]);
            if (tab === HOME) {
                if (!localSession(session)) return ui.text(I18n.T("local"), { pad: 16, wrap: true });
                // The session carries its current folder; the panel was opened with the old one when
                // it moved.
                if (!routed(props.sessionId, session.directory)) return null;
                const held = record(session.id, session.directory, tab);
                // The filter belongs to the session whose list shows.
                if (querySession !== session.id) {
                    querySession = session.id;
                    if (search.Text() !== held.query) search.SetText(held.query);
                }
                held.query = search.Text();
                const surface = pane(held, session);
                ensure(held, surface);
                surface.refresh(false);
                scheduleTabRefresh();
                return require("./panel").render(surface, Composer.Active(), props.width, head(session).pr);
            }
            const held = record(session?.id ?? props.sessionId ?? "", session?.directory ?? "", tab);
            if (!held.directory && session?.directory) held.directory = session.directory;
            if (!held.directory) return ui.text(I18n.T("local"), { pad: 16, wrap: true });
            const surface = pane(held, session);
            ensure(held, surface);
            surface.refresh(false);
            scheduleTabRefresh();
            return require("./panel").render(surface, Composer.Active(), props.width, null);
        },
        onClose(props) {
            const tab = props.instance || HOME;
            if (tab === HOME) {
                tabs.delete(`${props.sessionId}\n${HOME}`);
            } else {
                const held = findPR(props.sessionId, tab);
                if (held) tabs.delete(held.key);
            }
            changed.Fire();
        },
    });

    // An empty sidebar header slot keeps the plugin live while the sidebar is on screen: the
    // pull request badges it publishes for the thread rows are native. It draws nothing.
    ctx.AddSlot({
        id: "badges",
        at: "sidebar.header",
        render: () => null,
    });

    // The pull request this conversation follows, beside the session's title: `#12`, opening it
    // in its tab. A branch pull request shows quietly; a pinned one is marked.
    ctx.AddSlot({
        id: "pull",
        at: "session.header",
        order: 15,
        render(view, props) {
            const ui = require("@quati/ui");
            changed.Version();
            const session = Sessions.Routed();
            if (!routed(props.sessionId, session.directory)) return null;
            const state = head(session);
            if (state.pr == null) {
                if (!state.error) return null;
                // A failure with nothing to show: the header says why and opens the panel, where
                // the message and Retry live.
                return ui.iconButton({
                    key: "github-pull-error", icon: "circle-exclamation",
                    label: I18n.T(require("./panel").errorKey(state.error)),
                    onPress: () => routed(session.id, session.directory) && Layout.OpenPanel("main", { sessionId: session.id, instance: HOME }),
                });
            }
            const pr = state.pr;
            const failure = state.error ? ` · ${I18n.T(require("./panel").errorKey(state.error))}` : "";
            return ui.button({
                key: "github-pull",
                text: `#${pr.number}`,
                icon: require("./panel").statusIcon(pr),
                variant: state.pinned ? "outline" : "ghost",
                size: props.compact ? "small" : "normal",
                label: I18n.T("header.label", { number: pr.number, title: pr.title ?? "" }),
                help: `${I18n.T(state.pinned ? "linked" : "branchPR")} · ${pr.title ?? pr.url}${failure}`,
                onPress: () => routed(session.id, session.directory) && openPR(pr),
            });
        },
    });

    ctx.AddLinkHandler({
        id: "pull",
        priority: 10,
        match(link) {
            if (!localSession(Sessions.Routed())) return false;
            const target = require("./client").target(link.href);
            return target != null && (!target.url || env.ligado.Get());
        },
        open(link) {
            openPR(require("./client").target(link.href));
        },
    });

    ctx.AddMenuItem({
        menu: "session.panel",
        id: "open",
        title: I18n.T("panelTitle"),
        icon: "pull-request",
        order: 12,
        when(sid) {
            const session = Sessions.Get(sid);
            return session != null && session.projectId != null && Server.IsLocal() && session.serverId === "local";
        },
        opened(sid) {
            return Layout.PanelState("main", sid) !== "closed";
        },
        run(sid) {
            Layout.OpenPanel("main", { sessionId: sid ?? Sessions.Routed()?.id, instance: HOME });
        },
    });

    ctx.AddCommand({
        id: "open", title: I18n.T("openPanel"), section: "session", requiresSession: true,
        run() {
            const session = Sessions.Routed();
            if (session) Layout.OpenPanel("main", { sessionId: session.id, instance: HOME });
        },
    });

    if (typeof titleMode.Changed?.Connect === "function") {
        titleMode.Changed.Connect(() => {
            changed.Fire();
            scheduleBadges();
        });
    }

    // A thread whose title follows the agent's work gets a new title after each completed run;
    // the first run is left to the server's own naming of an untitled thread.
    if (typeof Server.OnEvent === "function") {
        const execution = Server.OnEvent("session.execution.", { server: "local" });
        if (typeof execution?.Connect === "function") {
            execution.Connect((event) => {
                const id = event?.data?.sessionID;
                if (typeof id !== "string" || !id) return;
                if (event.type === "session.execution.started") {
                    const session = sessionOf(id);
                    if (session) startedTitles.set(id, session.title ?? "");
                    return;
                }
                if (event.type === "session.execution.succeeded") {
                    const started = startedTitles.has(id) ? startedTitles.get(id) : sessionOf(id)?.title;
                    startedTitles.delete(id);
                    const session = sessionOf(id);
                    if (!titleSession(session)) return;
                    const mode = modeOf(id);
                    if (!followsWork(session, mode)) return;
                    if (typeof started !== "string" || started.trim() === "") return;
                    regenerateTitle(id);
                    return;
                }
                if (event.type === "session.execution.failed" || event.type === "session.execution.interrupted") {
                    startedTitles.delete(id);
                }
            });
        }
    }

    ctx.AddMenuItem({
        menu: "session.row",
        id: "titleMode",
        title: I18n.T("titleMode.menu"),
        order: 20,
        when(sid) {
            return !!sid && titleSession(sessionOf(sid));
        },
        run(sid) {
            if (sid) chooseTitleMode(sid).catch(() => {});
        },
    });

    ctx.AddCommand({
        id: "titleMode",
        title: I18n.T("titleMode.command"),
        section: "session",
        requiresSession: true,
        run() {
            const session = Sessions.Routed();
            if (session && titleSession(session)) chooseTitleMode(session.id).catch(() => {});
        },
    });

    if (typeof Sessions.Changed?.Connect === "function") Sessions.Changed.Connect(scheduleBadges);
    // The routed session is the only strip on screen, and its signal carries its folder: a moved
    // session forgets its tabs right away, whether or not this host draws owner badges.
    if (typeof Sessions.RoutedChanged?.Connect === "function") {
        Sessions.RoutedChanged.Connect(() => {
            forgetMovedTabs();
            scheduleBadges();
        });
    }
    if (typeof Sessions.SetOwner === "function") refreshBadges();
    syncTitles();
};
