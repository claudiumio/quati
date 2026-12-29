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
    const ligado = {
        Get: () => enabled,
        Set: (value: boolean) => { enabled = value; },
        Changed: signal(),
        Version: () => 0,
    };
    const linked = { Get: () => null, Set() {}, Changed: signal(), Version: () => 0 };
    const services: Record<string, any> = {
        App: { Platform: "macos" },
        I18n: { T: (key: string) => key },
        Store: { Value: () => ligado, SessionValue: () => linked },
        Sessions: { Routed: () => session, Get: () => session, Changed: signal(), RoutedChanged: signal() },
        Server: { IsLocal: () => true },
        Layout: {
            OpenPanel: (id: string, options: any) => opened.push([id, options?.instance ?? null, options?.background === true]),
            PanelState: () => "closed",
        },
        Process: {
            RunAsync: async ({ program, args }: { program: string; args: string[] }) => {
                if (program === "git") return { ok: true, stdout: "main" };
                const target = args[2] && !args[2].startsWith("--") ? args[2] : "";
                calls.push(target);
                const repo = /\/acme\/([a-z]+)\//.exec(target)?.[1] ?? "acme";
                return {
                    ok: true,
                    stdout: JSON.stringify({
                        number: 42, title: `PR do repositório ${repo}`, url: target,
                        state: "OPEN", isDraft: false, isCrossRepository: false,
                        headRefName: "main", baseRefName: "main", author: { login: "ana" },
                        body: "", additions: 1, deletions: 1, changedFiles: 1, reviewDecision: null,
                        statusCheckRollup: [], comments: [], reviews: [],
                    }),
                };
            },
        },
        Composer: { Active: () => false },
        System: { OpenExternal() {} },
    };
    const ui = new Proxy({}, { get: (_target, key) => (..._args: any[]) => ({ ui: String(key) }) });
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
