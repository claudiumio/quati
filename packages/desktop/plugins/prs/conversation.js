// The GitHub plugin: pull requests of a session's own repository, read through the GitHub CLI.
// The panel browses and reviews them; the header carries the pull request this conversation
// follows (`#12`), and `PR #12` in a prompt or reply opens that pull request in the panel.

// How long the branch's pull request stays trusted before the header asks again.
const HEAD_TTL_MS = 60_000;
// Keep navigation even when the payload is too large to retain between visits.
const HISTORY_LIMIT = 8;
const PAGE_BYTES = 512 * 1024;
// The sidebar badge asks GitHub again after this long; the header asks sooner.
const BADGE_TTL_MS = 2 * 60_000;
const BADGE_CONCURRENCY = 2;

module.exports = function conversation(ctx, env) {
    const I18n = ctx.GetService("I18n");
    const Sessions = ctx.GetService("Sessions");
    const Server = ctx.GetService("Server");
    const Layout = ctx.GetService("Layout");
    const Process = ctx.GetService("Process");
    const Composer = ctx.GetService("Composer");
    const System = ctx.GetService("System");
    const Store = ctx.GetService("Store");
    // The pull request this conversation follows. `null` follows the branch, a stored pull
    // request pins another one, as a review of a branch that isn't checked out.
    const linked = Store.SessionValue("linked", { pr: null });
    let branch = null;
    const changed = ctx.CreateSignal();
    const search = ctx.CreateEditor("");
    search.Changed.Connect(() => changed.Fire());
    linked.Changed.Connect(() => {
        changed.Fire();
        refreshBadges();
    });
    const history = new Map();
    const badgeDirs = new Map(); // checkout directory -> { loading, pr, at }
    const publishedBadges = new Map(); // sessionId -> short label set with Sessions.SetOwner
    const badgeQueue = [];
    let badgeActive = 0;
    let badgeTimer = null;
    let badgeRefreshTimer = null;
    let active = null;
    let pending = null;
    env.ligado.Changed.Connect(() => {
        if (!env.ligado.Get()) {
            history.clear();
            active = pending = branch = null;
            badgeQueue.length = 0;
            badgeDirs.clear();
        }
        if (!env.ligado.Get()) {
            badgeRefreshTimer?.cancel?.();
            badgeRefreshTimer = null;
        }
        changed.Fire();
        refreshBadges();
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
        if (typeof Sessions.SetOwner !== "function") return;
        const rows = env.ligado.Get() ? badgeSessions() : [];
        const wanted = new Map();
        for (const session of rows) {
            const pinned = linked.Get(session.id)?.pr;
            const pr = pinned?.number ? pinned : badgeDirs.get(session.directory)?.pr;
            if (pr?.number) wanted.set(session.id, `#${pr.number}`);
            if (!pinned?.number) queueBranchBadge(session.directory);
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
        scheduleBadgeRefresh();
    }

    function queueBranchBadge(directory) {
        const cached = badgeDirs.get(directory);
        if (cached?.loading) return;
        if (cached && Date.now() - cached.at < BADGE_TTL_MS) return;
        const request = { loading: true, pr: cached?.pr ?? null, at: cached?.at ?? 0 };
        badgeDirs.set(directory, request);
        badgeQueue.push(directory);
        pumpBadgeQueue();
    }

    function pumpBadgeQueue() {
        while (badgeActive < BADGE_CONCURRENCY && badgeQueue.length > 0) {
            const directory = badgeQueue.shift();
            const request = badgeDirs.get(directory);
            if (!request?.loading) continue;
            badgeActive += 1;
            task.spawn(async () => {
                let pr = null;
                try {
                    pr = await require("./client").load(Process, directory, { tab: "branch" });
                } catch {
                    // No GitHub access, no repository, or no pull request for this branch: no badge.
                }
                badgeActive -= 1;
                if (badgeDirs.get(directory) === request) {
                    badgeDirs.set(directory, { loading: false, pr, at: Date.now() });
                    refreshBadges();
                }
                pumpBadgeQueue();
            });
        }
    }

    function scheduleBadges() {
        if (typeof Sessions.SetOwner !== "function" || badgeTimer) return;
        badgeTimer = task.delay(0.25, () => {
            badgeTimer = null;
            refreshBadges();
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

    function head(session, refresh) {
        const pinned = linked.Get(session.id)?.pr;
        if (pinned) return { pr: pinned, pinned: true };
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
                try {
                    pr = await require("./client").load(Process, session.directory, { tab: "branch" });
                } catch {
                    // No GitHub access, no repository, or no pull request for this branch: the
                    // header simply carries nothing.
                }
                if (branch !== request) return;
                branch = { kind: "ready", directory: request.directory, pr, at: Date.now() };
                if (typeof Sessions.SetOwner === "function") {
                    badgeDirs.set(request.directory, { loading: false, pr, at: Date.now() });
                    refreshBadges();
                }
                changed.Fire();
            });
        }
        return { pr: cached?.pr, pinned: false };
    }

    function openPR(target) {
        const session = Sessions.Routed();
        if (!localSession(session) || target == null || (!env.ligado.Get() && target.url)) return;
        // A badge click carries only the number: the pinned or cached reference adds its URL.
        const known = target.url ? null : [linked.Get(session.id)?.pr, badgeDirs.get(session.directory)?.pr].find((pr) => pr?.number === target.number);
        const pr = known ? { number: target.number, url: known.url } : target;
        Layout.OpenPanel("main", { sessionId: session.id });
        const route = { tab: "summary", pr: { number: pr.number, url: pr.url }, from: "open" };
        if (!env.ligado.Get() || active?.id !== session.id || active.directory !== session.directory) {
            pending = { id: session.id, directory: session.directory, route };
            return;
        }
        active.open(route);
    }

    function select(props) {
        const client = require("./client");
        const current = () => active === panel && routed(panel.id, panel.directory);
        if (active && active.id !== props.sessionId) {
            const state = active.state;
            history.set(active.id, {
                directory: active.directory, query: search.Text(), route: state.route,
                expanded: state.expanded,
                filename: active.diff?.filename,
                first: active.diff?.first,
                page: state.kind === "ready" && state.bytes <= PAGE_BYTES ? state : null,
            });
        }
        const saved = history.get(props.sessionId);
        history.delete(props.sessionId);
        if (history.size > HISTORY_LIMIT) history.delete(history.keys().next().value);
        const previous = saved?.directory === props.directory ? saved : null;
        search.SetText(previous?.query ?? "");
        const panel = {
            client,
            id: props.sessionId,
            directory: props.directory,
            search,
            state: null,
            changed,
            t: (key) => I18n.T(key),
            linkedTo(pr) {
                return linked.Get(panel.id)?.pr?.url === pr.url;
            },
            link(pr) {
                if (!current()) return;
                linked.Set(panel.id, { pr: client.reference(pr) });
                changed.Fire();
            },
            unlink() {
                if (!current()) return;
                linked.Set(panel.id, { pr: null });
                changed.Fire();
            },
            open(route, restore) {
                if (!current()) return;
                panel.diff = null;
                if (!route.pr) head(Sessions.Routed(), true);
                const request = client.step(panel.state, { type: "open", route });
                panel.state = request;
                task.defer(async () => {
                    if (active !== panel || panel.state !== request) return;
                    if (!current()) {
                        active = null;
                        return;
                    }
                    try {
                        const data = await client.load(Process, panel.directory, route, (bytes) => { request.bytes = bytes; });
                        if (panel.state !== request) return;
                        panel.state = client.step(panel.state, { type: "loaded", request, data });
                        if (restore?.expanded != null) {
                            const index = restore.filename ? data.findIndex((file) => file.filename === restore.filename) : restore.expanded;
                            if (index !== -1) panel.toggle(index, restore.first);
                        }
                    } catch (error) {
                        panel.state = client.step(panel.state, { type: "failed", request, error: error.message });
                    }
                    if (active === panel) changed.Fire();
                });
                changed.Fire();
            },
            toggle(index, first) {
                panel.state = client.step(panel.state, { type: "toggle", index });
                const file = panel.state.route.tab === "files" && panel.state.data?.[panel.state.expanded];
                panel.diff = file?.patch ? require("./patch").prepare(file, first) : null;
                changed.Fire();
            },
            chat(pr) {
                if (!current() || !Composer.Active()) return;
                if (Composer.Directory() !== panel.directory) return;
                Composer.InsertText(`\n${I18n.T("prompt")} ${pr.url}\n`);
                Composer.Focus();
            },
            external(pr) {
                System.OpenExternal(pr.url);
            },
        };
        active = panel;
        const first = pending?.id === props.sessionId && pending.directory === props.directory ? pending.route : null;
        if (pending?.id === props.sessionId) pending = null;
        if (first) return panel.open(first);
        if (previous?.page) {
            panel.state = previous.page;
            if (previous.filename) panel.diff = require("./patch").prepare(panel.state.data[previous.expanded], previous.first);
            return;
        }
        panel.open(previous?.route ?? { tab: "open" }, previous);
    }

    ctx.AddPanel({
        id: "main", title: "GitHub", icon: "pull-request", order: 12, width: 480,
        description: I18n.T("openPanel"),
        mobile: { title: "GitHub", order: 12, kind: "menu", icon: "pull-request" },
        onClose(props) {
            history.delete(props.sessionId);
            if (active?.id === props.sessionId) active = null;
            if (pending?.id === props.sessionId) pending = null;
        },
        render(view, props) {
            const ui = require("@quati/ui");
            changed.Version();
            const session = Sessions.Routed();
            if (!localSession(session)) return ui.text(I18n.T("local"), { pad: 16, wrap: true });
            if (!env.ligado.Get()) return ui.col({ pad: 16, gap: 12 }, [
                ui.text(I18n.T("convite"), { wrap: true }),
                ui.button({ text: I18n.T("ligar"), onPress: () => env.liga(true) }),
            ]);
            if (!routed(props.sessionId, props.directory)) return null;
            if (active?.id !== props.sessionId || active.directory !== props.directory) {
                if (!props.active) return null;
                select(props);
            }
            return require("./panel").render(active, Composer.Active(), props.width, head(session).pr);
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
    // in the panel. A branch pull request shows quietly; a pinned one is marked.
    ctx.AddSlot({
        id: "pull",
        at: "session.header",
        order: 15,
        render(view, props) {
            const ui = require("@quati/ui");
            changed.Version();
            const session = Sessions.Routed();
            if (!routed(props.sessionId, props.directory)) return null;
            const state = head(session);
            if (state.pr == null) return null;
            const pr = state.pr;
            return ui.button({
                key: "github-pull",
                text: `#${pr.number}`,
                icon: "pull-request",
                variant: state.pinned ? "outline" : "ghost",
                size: props.compact ? "small" : "normal",
                label: I18n.T("header.label", { number: pr.number, title: pr.title ?? "" }),
                help: `${I18n.T(state.pinned ? "linked" : "branchPR")} · ${pr.title ?? pr.url}`,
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
        title: "GitHub",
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
            Layout.OpenPanel("main", { sessionId: sid ?? Sessions.Routed()?.id });
        },
    });

    ctx.AddCommand({
        id: "open", title: I18n.T("openPanel"), section: "session", requiresSession: true,
        bind: "ctrl+alt+g",
        run() {
            const session = Sessions.Routed();
            if (session) Layout.OpenPanel("main", { sessionId: session.id });
        },
    });

    if (typeof Sessions.SetOwner === "function") {
        refreshBadges();
        if (typeof Sessions.Changed?.Connect === "function") Sessions.Changed.Connect(scheduleBadges);
        if (typeof Sessions.RoutedChanged?.Connect === "function") Sessions.RoutedChanged.Connect(scheduleBadges);
    }
};
