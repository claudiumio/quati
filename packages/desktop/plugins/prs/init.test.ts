import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";

function desktop() {
    const contributions = {
        panels: [] as any[],
        slots: [] as any[],
        links: [] as any[],
        menus: [] as any[],
        commands: [] as any[],
        titlebars: [] as any[],
        popovers: [] as any[],
        dialogs: [] as any[],
    };
    const opened: any[] = [];
    const strip = new Set<string>();
    const session = { id: "s1", serverId: "local", directory: "/project", projectId: "p1" };
    const signal = { Connect() {}, Fire() {}, Version: () => 0 };
    let enabled = false;
    const ligado = { Get: () => enabled, Set: (value: boolean) => { enabled = value; }, Changed: signal, Version: () => 0 };
    const services: Record<string, any> = {
        App: { Platform: "macos" },
        I18n: { T: (key: string) => key },
        Store: {
            Value: () => ligado,
            SessionValue: () => ({ Get: () => null, Set() {}, Changed: signal, Version: () => 0 }),
        },
        Sessions: { Routed: () => ({ ...session }), Get: () => session },
        Server: { IsLocal: () => true },
        Layout: {
            OpenPanel: (id: string, options: any) => {
                opened.push([id, options?.sessionId ?? null, options?.instance ?? null, options?.background === true]);
                if (options?.instance) strip.add(options.instance);
            },
            PanelState: (id: string) => (strip.has(id) ? "selected" : "closed"),
            PanelStrip: (sessionId?: string) => sessionId ?? session.id,
        },
        Process: { RunAsync: async () => ({ ok: true, stdout: "[]" }) },
        Composer: { Active: () => false },
        System: { OpenExternal() {} },
    };
    const ctx = {
        GetService: (name: string) => services[name],
        CreateSignal: () => signal,
        FocusChanged: signal,
        CreateEditor: () => ({ Changed: signal, Text: () => "", SetText() {} }),
        AddPanel: (spec: any) => contributions.panels.push(spec),
        AddSlot: (spec: any) => contributions.slots.push(spec),
        AddLinkHandler: (spec: any) => contributions.links.push(spec),
        AddMenuItem: (spec: any) => contributions.menus.push(spec),
        AddCommand: (spec: any) => contributions.commands.push(spec),
        AddTitlebarItem: (spec: any) => contributions.titlebars.push(spec),
        AddPopover: (spec: any) => contributions.popovers.push(spec),
        AddDialog: (spec: any) => contributions.dialogs.push(spec),
    };

    function load(file: string): any {
        const module = { exports: {} };
        const filename = join(import.meta.dir, file);
        const code = readFileSync(filename, "utf8");
        const context = {
            module,
            exports: module.exports,
            require(specifier: string) {
                if (specifier === "@quati/plugin") return { defineWindow: (fn: (ctx: any) => void) => fn };
                if (specifier === "@quati/ui") return {};
                if (specifier.startsWith("./")) return load(`${specifier.slice(2)}.js`);
                throw new Error(`unexpected require: ${specifier}`);
            },
            task: { defer() {}, spawn() {}, delay() {}, signal: {} },
            console,
            Buffer,
            setTimeout,
            clearTimeout,
            setInterval,
            clearInterval,
        };
        vm.runInNewContext(code, context, { filename });
        return module.exports;
    }

    load("init.js")(ctx);
    return { ...contributions, opened, enable: () => { enabled = true; }, close: (instance: string) => strip.delete(instance) };
}

test("os PRs ficam na barra lateral direita, sem UI de PR na esquerda", () => {
    const app = desktop();
    expect(app.panels.map((panel) => [panel.id, panel.title, panel.icon])).toEqual([["main", "panelTitle", "pull-request"]]);
    expect(app.slots.map((slot) => [slot.id, slot.at])).toEqual([
        ["badges", "sidebar.header"],
        ["pull", "session.header"],
    ]);
    expect(app.slots.find((slot) => slot.id === "badges").render()).toBeNull();
    expect(app.slots.some((slot) => slot.at === "sidebar.footer")).toBe(false);
    expect(app.links.map((link) => link.id)).toEqual(["pull"]);
    expect(app.menus.map((menu) => [menu.menu, menu.id])).toEqual([
        ["session.panel", "open"],
        ["session.row", "titleMode"],
    ]);
    expect(app.commands.map((command) => command.id)).toEqual(["open", "titleMode"]);
    expect(app.titlebars).toEqual([]);
    expect(app.popovers).toEqual([]);
    expect(app.dialogs).toEqual([]);
});

test("a lista e cada PR têm abas próprias", () => {
    const app = desktop();
    const panel = app.panels[0];
    expect(panel.list("s1", ["main", "pr-42@example/project"]).map((tab: any) => [tab.instance, tab.title, tab.fallback === true, tab.pinned === true])).toEqual([
        ["main", "panelTitle", true, false],
        ["pr-42@example/project", "#42", false, false],
    ]);
});

test("a aba da lista é acrescentada uma vez e depois fica quieta", () => {
    const app = desktop();
    app.enable();
    const link = app.links[0];
    link.open({ href: "https://github.com/example/project/pull/42" });
    link.open({ href: "https://github.com/example/project/pull/43" });
    expect(app.opened).toEqual([
        ["main", "s1", "main", true],
        ["main", "s1", "pr-42@example/project", false],
        ["main", "s1", "pr-43@example/project", false],
    ]);
    app.close("main");
    link.open({ href: "https://github.com/example/project/pull/44" });
    expect(app.opened.slice(3)).toEqual([
        ["main", "s1", "main", true],
        ["main", "s1", "pr-44@example/project", false],
    ]);
});

test("um link de PR no chat abre a aba daquele PR, com a lista ao lado", () => {
    const app = desktop();
    app.enable();
    const link = app.links[0];
    expect(link.match({ href: "https://github.com/example/project/pull/42" })).toBe(true);
    expect(link.match({ href: "https://github.com/example/project/issues/42" })).toBe(false);
    link.open({ href: "https://github.com/example/project/pull/42" });
    expect(app.opened).toEqual([
        ["main", "s1", "main", true],
        ["main", "s1", "pr-42@example/project", false],
    ]);
});
