// The GitHub plugin: pull requests of a session's own repository, read through the GitHub CLI.
// The panel browses and reviews them; the header carries the pull request this conversation
// follows (`#12`), and `PR #12` in a prompt or reply opens that pull request in the panel.

// How long the branch's pull request stays trusted before the header asks again.
const HEAD_TTL_MS = 60_000;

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
    linked.Changed.Connect(() => changed.Fire());
    env.ligado.Changed.Connect(() => changed.Fire());
    let active = null;
    let pending = null;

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
                changed.Fire();
            });
        }
        return { pr: cached?.pr, pinned: false };
    }

    function openPR(target) {
        const session = Sessions.Routed();
        if (!localSession(session) || target == null || (!env.ligado.Get() && target.url)) return;
        Layout.OpenPanel("main", { sessionId: session.id });
        const route = { tab: "summary", pr: { number: target.number, url: target.url }, from: "open" };
        if (!env.ligado.Get() || active?.id !== session.id || active.directory !== session.directory) {
            pending = { id: session.id, directory: session.directory, route };
            return;
        }
        active.open(route);
    }

    function select(props) {
        const client = require("./client");
        const current = () => active === panel && routed(panel.id, panel.directory);
        search.SetText("");
        const panel = {
            client,
            id: props.sessionId,
            directory: props.directory,
            search,
            state: null,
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
            open(route) {
                if (!current()) return;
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
                        const data = await client.load(Process, panel.directory, route);
                        panel.state = client.step(panel.state, { type: "loaded", request, data });
                    } catch (error) {
                        panel.state = client.step(panel.state, { type: "failed", request, error: error.message });
                    }
                    if (active === panel) changed.Fire();
                });
                changed.Fire();
            },
            toggle(index) {
                panel.state = client.step(panel.state, { type: "toggle", index });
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
        pending = null;
        panel.open(first ?? { tab: "open" });
    }

    ctx.AddPanel({
        id: "main", title: "GitHub", icon: "pull-request", order: 12, width: 480,
        description: I18n.T("openPanel"),
        mobile: { title: "GitHub", order: 12, kind: "menu", icon: "pull-request" },
        onClose(props) {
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
};
