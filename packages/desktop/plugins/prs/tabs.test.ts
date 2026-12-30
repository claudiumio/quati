import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";

function signal() {
    const listeners: Array<(...args: any[]) => void> = [];
    return {
        Connect(callback: (...args: any[]) => void) {
            listeners.push(callback);
            return { Disconnect() {} };
        },
        Fire(...args: any[]) {
            for (const callback of [...listeners]) callback(...args);
        },
        Version: () => 0,
    };
}

function desktop() {
    const contributions: any = { panels: [] as any[], slots: [] as any[], links: [] as any[], menus: [] as any[], commands: [] as any[] };
    const opened: any[] = [];
    const calls: string[] = [];
    const jobs: Array<() => any> = [];
    let enabled = true;
    const session = { id: "s1", serverId: "local", directory: "/project", projectId: "p1" };
    const routedChanged = signal();
    const ligado = {
        Get: () => enabled,
        Set: (value: boolean) => { enabled = value; },
        Changed: signal(),
        Version: () => 0,
    };
    const store = new Map<string, any>();
    const linkedChanged = signal();
    const linked = {
        Get: (id: string) => store.get(id) ?? { pr: null },
        Set: (id: string, value: any) => {
            store.set(id, value);
            linkedChanged.Fire(id, value);
        },
        Changed: linkedChanged,
        Version: () => 0,
    };
    let replyState = "OPEN";
    let failure = "";
    let view: any = null;
    let apiComments: any[] = [];
    let threads: any[] = [];
    let viewer: any = null;
    const rendered: any[] = [];
    const services: Record<string, any> = {
        App: { Platform: "macos" },
        I18n: { T: (key: string) => key },
        Store: { Value: () => ligado, SessionValue: () => linked },
        Sessions: { Routed: () => session, Get: () => session, Changed: signal(), RoutedChanged: routedChanged },
        Server: { IsLocal: () => true },
        Layout: {
            OpenPanel: (id: string, options: any) => opened.push([id, options?.instance ?? null, options?.background === true]),
            PanelState: () => "closed",
        },
        Process: {
            RunAsync: async ({ program, args }: { program: string; args: string[] }) => {
                if (program === "git") return { ok: true, stdout: "main" };
                if (failure) return { ok: false, stderr: failure };
                if (args[0] === "api" && args[1] === "graphql") {
                    return {
                        ok: true,
                        stdout: JSON.stringify({ data: { viewer, repository: { pullRequest: { reviewThreads: { nodes: threads } } } } }),
                    };
                }
                if (args[0] === "api") return { ok: true, stdout: JSON.stringify(apiComments) };
                const target = args[2] && !args[2].startsWith("--") ? args[2] : "";
                calls.push(target);
                const repo = /\/acme\/([a-z]+)\//.exec(target)?.[1] ?? "acme";
                return {
                    ok: true,
                    stdout: JSON.stringify({
                        number: 42, title: `PR do repositório ${repo}`, url: target,
                        state: replyState, isDraft: false, isCrossRepository: false,
                        headRefName: "main", baseRefName: "main", author: { login: "ana" },
                        body: "", additions: 1, deletions: 1, changedFiles: 1, reviewDecision: null,
                        statusCheckRollup: [], comments: [], reviews: [],
                        ...(view || {}),
                    }),
                };
            },
        },
        Composer: { Active: () => false },
        System: { OpenExternal() {} },
        Images: {
            Load: (src: string) => src,
            State: (src: string) =>
                src === "https://example.com/badge.svg"
                    ? { status: "loaded", width: 232, height: 56, intrinsicWidth: 116, intrinsicHeight: 28, src }
                    : { status: "loaded", width: 85, height: 24, src },
        },
    };
    const ui = new Proxy({}, {
        get: (_target, key) => (...args: any[]) => {
            rendered.push({ kind: String(key), props: args[0], args });
            return { ui: String(key) };
        },
    });
    const editor = () => ({ Changed: signal(), Text: () => "", SetText() {} });
    const ctx = {
        GetService: (name: string) => services[name],
        CreateSignal: signal,
        CreateEditor: editor,
        AddPanel: (spec: any) => contributions.panels.push(spec),
        AddSlot: (spec: any) => contributions.slots.push(spec),
        AddLinkHandler: (spec: any) => contributions.links.push(spec),
        AddMenuItem: (spec: any) => contributions.menus.push(spec),
        AddCommand: (spec: any) => contributions.commands.push(spec),
    };

    function load(file: string): any {
        const module = { exports: {} };
        const code = readFileSync(join(import.meta.dir, file), "utf8");
        vm.runInNewContext(
            code,
            {
                module,
                exports: module.exports,
                require(specifier: string) {
                    if (specifier === "@quati/plugin") return { defineWindow: (fn: (ctx: any) => void) => fn };
                    if (specifier === "@quati/ui") return ui;
                    if (specifier.startsWith("./")) return load(`${specifier.slice(2)}.js`);
                    throw new Error(`unexpected require: ${specifier}`);
                },
                task: {
                    defer: (fn: () => void) => jobs.push(fn),
                    spawn: (fn: () => void) => jobs.push(fn),
                    delay: (_seconds: number, _fn: () => void) => ({ cancel() {} }),
                    signal: {},
                },
                console,
                Buffer,
                setTimeout,
                clearTimeout,
                setInterval,
                clearInterval,
            },
            { filename: file },
        );
        return module.exports;
    }

    load("init.js")(ctx);
    const panel = contributions.panels[0];
    return {
        ...contributions,
        opened,
        calls,
        ligado,
        linked,
        rendered,
        reply(state: string) {
            replyState = state;
        },
        fail(message: string) {
            failure = message;
        },
        detail(data: any) {
            view = data;
        },
        comments(list: any[]) {
            apiComments = list;
        },
        threads(list: any[]) {
            threads = list;
        },
        signedInAs(login: string) {
            viewer = { login };
        },
        header() {
            contributions.slots.find((slot: any) => slot.id === "pull").render({}, { sessionId: "s1", directory: "/project", compact: false });
        },
        move(directory: string) {
            session.directory = directory;
            routedChanged.Fire();
        },
        render(instance: string) {
            panel.render({}, { sessionId: "s1", instance, directory: "/project", width: 480 });
        },
        list() {
            return panel.list("s1", ["main", "pr-42"]).map((tab: any) => [tab.instance, tab.title]);
        },
        async drain() {
            while (jobs.length > 0) {
                const job = jobs.shift()!;
                await job();
            }
        },
    };
}

test("falha do gh aparece no cabeçalho no lugar do PR", async () => {
    const app = desktop();
    app.fail("run gh auth login");
    app.header();
    await app.drain();
    app.header();
    expect(app.rendered.some((node: any) => node.props?.key === "github-pull-error" && node.props?.label === "login")).toBe(true);
});

test("mover a sessão de pasta esquece as abas da pasta antiga", async () => {
    const app = desktop();
    app.links[0].open({ href: "https://github.com/acme/a/pull/42" });
    app.render("pr-42");
    await app.drain();
    expect(app.list()).toEqual([["main", "panelTitle"], ["pr-42", "#42 PR do repositório a"]]);
    app.move("/project-b");
    expect(app.list()).toEqual([["main", "panelTitle"], ["pr-42", "#42"]]);
});

test("desvincular durante a consulta do PR não traz o PR de volta", async () => {
    const app = desktop();
    app.linked.Set("s1", { pr: { number: 42, title: "PR antigo", url: "https://github.com/acme/a/pull/42", state: "OPEN" }, directory: "/project" });
    app.header();
    app.linked.Set("s1", { pr: null });
    await app.drain();
    expect(app.linked.Get("s1")).toEqual({ pr: null });
});

test("vincular outro PR durante a consulta não devolve o anterior", async () => {
    const app = desktop();
    app.linked.Set("s1", { pr: { number: 42, title: "PR antigo", url: "https://github.com/acme/a/pull/42", state: "OPEN" }, directory: "/project" });
    app.header();
    app.linked.Set("s1", { pr: { number: 43, title: "Novo", url: "https://github.com/acme/a/pull/43", state: "OPEN" }, directory: "/project" });
    await app.drain();
    expect(app.linked.Get("s1").pr.number).toBe(43);
});

test("quando o PR vinculado mescla, o vínculo cai", async () => {
    const app = desktop();
    app.linked.Set("s1", { pr: { number: 42, title: "PR do repositório a", url: "https://github.com/acme/a/pull/42", state: "OPEN" }, directory: "/project" });
    app.reply("MERGED");
    app.header();
    await app.drain();
    expect(app.linked.Get("s1").pr).toBeNull();
});

test("a conversa intercala commits e comentários do mais atual para o mais antigo", async () => {
    const app = desktop();
    app.detail({
        comments: [
            { author: { login: "ana" }, body: "comentário antigo", createdAt: "2026-12-28T10:00:00Z" },
            { author: { login: "bia" }, body: "comentário novo", createdAt: "2026-12-28T14:00:00Z" },
        ],
        reviews: [
            { author: { login: "caio" }, state: "CHANGES_REQUESTED", body: "revisão intermediária", submittedAt: "2026-12-28T12:30:00Z" },
        ],
        commits: [
            { oid: "1111111111111111111111111111111111111111", messageHeadline: "commit entre", committedDate: "2026-12-28T13:00:00Z", authors: [{ login: "duda" }] },
            { oid: "2222222222222222222222222222222222222222", messageHeadline: "commit antigo", committedDate: "2026-12-28T09:00:00Z", authors: [{ login: "eva" }] },
        ],
    });
    app.links[0].open({ href: "https://github.com/acme/a/pull/42" });
    app.render("pr-42");
    await app.drain();
    app.rendered.length = 0;
    app.render("pr-42");
    const marks = app.rendered
        .map((node: any) => (node.kind === "markdown" ? node.props.source : node.kind === "text" ? node.props : null))
        .filter((text: any) => typeof text === "string");
    const order = ["comentário novo", "commit entre", "revisão intermediária", "comentário antigo", "commit antigo"];
    const positions = order.map((text) => marks.indexOf(text));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(marks.filter((text: string) => text.startsWith("time.")).length).toBe(5);
});

test("comentários inline mostram o estado da thread e vêm do mais atual para o mais antigo", async () => {
    const app = desktop();
    app.comments([
        { id: 1, author: "greptile-apps", path: "src/a.js", line: 10, original_line: 10, body: "pedido antigo", created_at: "2026-12-28T10:00:00Z" },
        { id: 2, author: "greptile-apps", path: "src/b.js", line: null, original_line: 20, body: "pedido novo", created_at: "2026-12-28T12:00:00Z" },
    ]);
    app.threads([
        { isResolved: true, isOutdated: false, comments: { nodes: [{ databaseId: 1 }] } },
        { isResolved: false, isOutdated: true, comments: { nodes: [{ databaseId: 2 }] } },
    ]);
    app.links[0].open({ href: "https://github.com/acme/a/pull/42" });
    app.render("pr-42");
    await app.drain();
    app.rendered.length = 0;
    app.render("pr-42");
    const tabs = app.rendered.find((node: any) => node.kind === "tabs" && node.props?.key === "detail");
    tabs.props.onChange({ value: "comments" });
    await app.drain();
    app.rendered.length = 0;
    app.render("pr-42");
    const marks = app.rendered
        .map((node: any) => (node.kind === "markdown" ? node.props.source : node.kind === "text" ? node.props : null))
        .filter((text: any) => typeof text === "string");
    expect(marks.indexOf("pedido novo")).toBeLessThan(marks.indexOf("pedido antigo"));
    expect(marks.includes("src/b.js:20")).toBe(true);
    expect(marks.includes("src/a.js:10")).toBe(true);
    expect(marks.includes("resolved")).toBe(true);
    expect(marks.includes("unresolved")).toBe(true);
    expect(marks.includes("outdated")).toBe(true);
});

test("comentários mostram avatar, alerta, emoji e imagens do corpo", async () => {
    const app = desktop();
    app.detail({
        comments: [
            {
                author: { login: "ana" },
                createdAt: "2026-12-28T14:00:00Z",
                body: [
                    "> [!NOTE]",
                    "> Olá :rocket:",
                    "",
                    '<img alt="Selo" src="https://example.com/badge.svg">',
                    "",
                    "Texto :tada:.",
                ].join("\n"),
            },
        ],
        reviews: [],
        commits: [
            { oid: "1111111111111111111111111111111111111111", messageHeadline: "commit", committedDate: "2026-12-28T13:00:00Z", authors: [{ login: "duda" }, { login: "eva" }] },
        ],
    });
    app.comments([
        { id: 1, author: "bia", avatar: "https://avatars.githubusercontent.com/u/1?v=4", path: "src/a.js", line: 10, original_line: 10, body: "linha", created_at: "2026-12-28T12:00:00Z" },
    ]);
    app.links[0].open({ href: "https://github.com/acme/a/pull/42" });
    app.render("pr-42");
    await app.drain();
    app.rendered.length = 0;
    app.render("pr-42");
    const images = app.rendered.filter((node: any) => node.kind === "image").map((node: any) => node.args[1]);
    expect(images.some((props: any) => props?.src === "https://github.com/ana.png?size=64")).toBe(true);
    expect(images.some((props: any) => props?.src === "https://github.com/duda.png?size=64")).toBe(true);
    expect(images.some((props: any) => props?.src === "https://github.com/eva.png?size=64")).toBe(true);
    const textsAfterCommit = app.rendered.filter((node: any) => node.kind === "text").map((node: any) => node.props);
    expect(textsAfterCommit).toContain("·");
    expect(textsAfterCommit).toContain("1111111");
    expect(images.some((props: any) => props?.src === "https://example.com/badge.svg" && props?.label === "Selo")).toBe(true);
    const badge = app.rendered.find((node: any) => node.kind === "image" && node.args[1]?.src === "https://example.com/badge.svg");
    expect(badge.props.w).toBe(116);
    expect(badge.props.h).toBe(28);
    const avatar = app.rendered.find((node: any) => node.kind === "image" && node.args[1]?.src === "https://github.com/ana.png?size=64");
    expect(avatar.props.w).toBe(20);
    expect(avatar.props.h).toBe(20);
    const texts = app.rendered.filter((node: any) => node.kind === "text").map((node: any) => node.props);
    expect(texts).toContain("alert.note");
    const markdown = app.rendered.filter((node: any) => node.kind === "markdown").map((node: any) => node.props.source).join("\n");
    expect(markdown).toContain("Olá 🚀");
    expect(markdown).toContain("Texto 🎉.");
    const tabs = app.rendered.find((node: any) => node.kind === "tabs" && node.props?.key === "detail");
    tabs.props.onChange({ value: "comments" });
    await app.drain();
    app.rendered.length = 0;
    app.render("pr-42");
    const inlineImages = app.rendered.filter((node: any) => node.kind === "image").map((node: any) => node.args[1]);
    expect(inlineImages.some((props: any) => props?.src === "https://avatars.githubusercontent.com/u/1?v=4")).toBe(true);
});

test("abrir o mesmo número em outro repositório recomeça a aba daquele PR", async () => {
    const app = desktop();
    const mine = "https://github.com/acme/a/pull/42";
    const other = "https://github.com/acme/b/pull/42";
    app.links[0].open({ href: mine });
    app.render("pr-42");
    await app.drain();
    expect(app.list()).toEqual([["main", "panelTitle"], ["pr-42", "#42 PR do repositório a"]]);
    app.links[0].open({ href: other });
    expect(app.list()).toEqual([["main", "panelTitle"], ["pr-42", "#42"]]);
    app.render("pr-42");
    await app.drain();
    expect(app.list()).toEqual([["main", "panelTitle"], ["pr-42", "#42 PR do repositório b"]]);
    expect(app.calls).toEqual([mine, other]);
});

const thread = (login: string, isResolved = false) => ({ isResolved, comments: { nodes: [{ databaseId: 1, author: { login } }] } });

async function opened(app: ReturnType<typeof desktop>) {
    app.links[0].open({ href: "https://github.com/acme/a/pull/42" });
    app.render("pr-42");
    await app.drain();
    app.rendered.length = 0;
    app.render("pr-42");
    return {
        keys: app.rendered.map((node: any) => node.props?.key).filter(Boolean),
        texts: app.rendered.filter((node: any) => node.kind === "text").map((node: any) => node.props),
        tabs: app.rendered.find((node: any) => node.kind === "tabs").props.items,
        need: app.rendered.find((node: any) => node.props?.key === "need")?.props,
    };
}

test("o cartão começa pelo que falta e leva à aba que responde", async () => {
    const app = desktop();
    app.signedInAs("ana");
    app.threads([thread("bia"), thread("caio", true)]);
    app.detail({
        reviewDecision: "REVIEW_REQUIRED",
        statusCheckRollup: [{ name: "lint", conclusion: "SUCCESS" }, { name: "mac", conclusion: "SKIPPED" }],
    });
    const view = await opened(app);
    expect(view.texts).toContain("need.reply");
    expect(view.texts).toContain("count.skipped");
    expect(view.texts).not.toContain("count.passed");
    expect(view.tabs.map((tab: any) => [tab.id, tab.badge])).toEqual([["summary", undefined], ["files", "1"], ["comments", "1"]]);
    view.need.onPress();
    await app.drain();
    app.rendered.length = 0;
    app.render("pr-42");
    const tabs = app.rendered.find((node: any) => node.kind === "tabs").props;
    expect(tabs.value).toBe("comments");
    expect(tabs.items[1].badge).toBe("1");
});

test("verificação com falha abre a lista sozinha e o clique recolhe", async () => {
    const app = desktop();
    app.signedInAs("ana");
    app.detail({ statusCheckRollup: [{ name: "linux-x64", conclusion: "FAILURE" }] });
    const view = await opened(app);
    expect(view.texts).toContain("need.failed");
    expect(view.texts).toContain("linux-x64");
    app.rendered.findLast((node: any) => node.props?.key === "checks").props.onPress();
    app.rendered.length = 0;
    app.render("pr-42");
    expect(app.rendered.some((node: any) => node.props === "linux-x64")).toBe(false);
});

test("sem saber quem está no gh, o PR abre sem dizer que algo espera", async () => {
    const app = desktop();
    app.detail({ statusCheckRollup: [{ name: "linux-x64", conclusion: "FAILURE" }] });
    const view = await opened(app);
    expect(view.keys).toContain("checks");
    expect(view.keys).not.toContain("need");
});

test("descrição longa recolhe e abre inteira", async () => {
    const app = desktop();
    app.detail({ body: "linha\n".repeat(30) });
    await opened(app);
    const description = () => app.rendered.findLast((node: any) => node.props?.key === "description").props;
    expect(description().clip).toBe(true);
    app.rendered.findLast((node: any) => node.props?.key === "describe").props.onPress();
    app.render("pr-42");
    expect(description().clip).toBeUndefined();
});

test("a aba do PR mede pelo número e mostra o título só quando ativa", async () => {
    const app = desktop();
    app.links[0].open({ href: "https://github.com/acme/a/pull/42" });
    app.render("pr-42");
    await app.drain();
    const tabs = app.panels[0].list("s1", ["main", "pr-42"]);
    expect(tabs.map((tab: any) => [tab.instance, tab.title, tab.short])).toEqual([
        ["main", "panelTitle", undefined],
        ["pr-42", "#42 PR do repositório a", "#42"],
    ]);
    const drawn = (active: boolean) => {
        app.rendered.length = 0;
        app.panels[0].label({}, { sessionId: "s1", instance: "pr-42", active });
        return app.rendered.filter((node: any) => node.kind === "text").map((node: any) => node.props);
    };
    expect(drawn(true)).toEqual(["#42", "PR do repositório a"]);
    expect(drawn(false)).toEqual(["#42"]);
});
