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
    const linked = new Map<string, any>();
    const modes = new Map<string, string>();
    const patches: Array<{ id: string; title: string; server?: string }> = [];
    const dialogCalls: any[] = [];
    let selected: string | null = null;
    let generated = 0;
    let gate: Promise<void> | null = null;
    const pulls: Record<string, { title: string; state: string }> = {};
    const jobs: Array<() => any> = [];
    const timers: Array<() => void> = [];
    let now = 1_000_000;
    const RealDate = Date;
    class FakeDate extends RealDate {
        static now() {
            return now;
        }
    }
    const linkedChanged = signal();
    const modeChanged = signal();
    const ligadoChanged = signal();
    const sessionsChanged = signal();
    const routedChanged = signal();
    const eventSignals = new Map<string, ReturnType<typeof signal>>();
    let enabled = true;
    const sessions = [
        { id: "a", serverId: "local", directory: "/project-a", title: "A", busy: false, version: 1, messagesVersion: 1, cost: 0 },
        { id: "b", serverId: "local", directory: "/project-b", title: "B", busy: false, version: 1, messagesVersion: 1, cost: 0 },
        { id: "c", serverId: "local", directory: "/project-c", title: "C", busy: false, version: 1, messagesVersion: 1, cost: 0 },
        { id: "child", parentId: "a", serverId: "local", directory: "/project-a", title: "child", busy: false, version: 1, messagesVersion: 1, cost: 0 },
    ];
    const prTitles: Record<string, string | null> = { "/project-a": "PR 42", "/project-b": "PR 77", "/project-c": null };
    const ligado = {
        Get: () => enabled,
        Set: (value: boolean) => {
            enabled = value;
            ligadoChanged.Fire(value);
        },
        Changed: ligadoChanged,
        Version: () => 0,
    };
    const linkedStore = {
        Get: (id: string) => linked.get(id) ?? { pr: null },
        Set: (id: string, value: any) => {
            linked.set(id, value);
            linkedChanged.Fire(id, value);
        },
        Changed: linkedChanged,
        Version: () => 0,
    };
    const titleModeStore = {
        Get: (id: string) => modes.get(id) ?? "off",
        Set: (id: string, value: string) => {
            modes.set(id, value);
            modeChanged.Fire(id, value);
        },
        Changed: modeChanged,
        Version: () => 0,
    };
    const menus: any[] = [];
    const commands: any[] = [];
    const services: Record<string, any> = {
        App: { Platform: "macos" },
        I18n: { T: (key: string) => key },
        Store: {
            Value: () => ligado,
            SessionValue: (name: string) => (name === "linked" ? linkedStore : titleModeStore),
        },
        Sessions: {
            List: () => sessions,
            Routed: () => sessions[0],
            Get: (id: string) => sessions.find((s) => s.id === id) ?? null,
            SetOwner: () => {},
            Changed: sessionsChanged,
            RoutedChanged: routedChanged,
        },
        Server: {
            IsLocal: () => true,
            EncodeUri: (text: string) => encodeURIComponent(text),
            RequestAsync: async (method: string, path: string, body: any, options: any) => {
                const id = decodeURIComponent(path.slice("/api/session/".length));
                if (method === "PATCH" && typeof body?.title === "string") {
                    patches.push({ id, title: body.title, server: options?.server });
                    if (body.title === "") await gate;
                    const session = sessions.find((s) => s.id === id);
                    if (session) session.title = body.title === "" ? `Generated ${++generated}` : body.title;
                }
                return { ok: true, status: 204, text: "" };
            },
            OnEvent: (prefix: string) => {
                let sig = eventSignals.get(prefix);
                if (!sig) {
                    sig = signal();
                    eventSignals.set(prefix, sig);
                }
                return sig;
            },
        },
        Dialog: {
            SelectAsync: async (spec: any) => {
                dialogCalls.push(spec);
                return selected;
            },
        },
        Layout: { OpenPanel() {} },
        Process: {
            RunAsync: async ({ program, args, cwd }: { program: string; args: string[]; cwd?: string }) => {
                if (program === "git") return { ok: true, stdout: "feat/thread-branch" };
                const pull = pulls[args[2]];
                if (args[0] === "pr" && args[1] === "view" && pull) {
                    return { ok: true, stdout: JSON.stringify({ number: Number(args[2].split("/").pop()), url: args[2], ...pull }) };
                }
                if (args[0] === "pr" && args[1] === "view") {
                    const title = prTitles[cwd ?? ""];
                    if (title == null) return { ok: false, status: 1, stdout: "", stderr: "no pull requests found for branch", timedOut: false };
                    return {
                        ok: true,
                        stdout: JSON.stringify({
                            number: cwd === "/project-a" ? 42 : 77, title, state: "OPEN",
                            url: `https://github.com/acme/app/pull/${cwd === "/project-a" ? 42 : 77}`,
                            isDraft: false, isCrossRepository: false, headRefName: "feat/thread-branch", baseRefName: "main",
                            author: { login: "ana" },
                        }),
                    };
                }
                return { ok: true, stdout: "[]" };
            },
        },
        Composer: { Active: () => false },
        System: { OpenExternal() {} },
    };
    const editor = () => ({ Changed: signal(), Text: () => "", SetText() {} });
    const ctx = {
        GetService: (name: string) => services[name],
        CreateSignal: signal,
        FocusChanged: signal(),
        CreateEditor: editor,
        AddPanel() {},
        AddSlot() {},
        AddLinkHandler() {},
        AddMenuItem: (spec: any) => menus.push(spec),
        AddCommand: (spec: any) => commands.push(spec),
    };

    function load(file: string): any {
        const module = { exports: {} };
        const filename = join(import.meta.dir, file);
        const code = readFileSync(filename, "utf8");
        vm.runInNewContext(
            code,
            {
                module,
                exports: module.exports,
                require(specifier: string) {
                    if (specifier === "@quati/plugin") return { defineWindow: (fn: (ctx: any) => void) => fn };
                    if (specifier === "@quati/ui") return {};
                    if (specifier.startsWith("./")) return load(`${specifier.slice(2)}.js`);
                    throw new Error(`unexpected require: ${specifier}`);
                },
                task: {
                    defer: (fn: () => void) => jobs.push(fn),
                    spawn: (fn: () => void) => jobs.push(fn),
                    delay: (_seconds: number, fn: () => void) => {
                        timers.push(fn);
                        return { cancel() {} };
                    },
                    signal: {},
                },
                Date: FakeDate,
                console,
                Buffer,
                setTimeout,
                clearTimeout,
                setInterval,
                clearInterval,
            },
            { filename },
        );
        return module.exports;
    }

    async function drain() {
        while (jobs.length > 0) {
            const job = jobs.shift()!;
            await job();
        }
    }

    async function flushTimers() {
        const due = timers.splice(0);
        for (const timer of due) await timer();
        await drain();
    }

    async function settle() {
        for (let i = 0; i < 6; i += 1) {
            await drain();
            await new Promise((resolve) => setTimeout(resolve, 0));
        }
    }

    function fireEvent(type: string, data: any) {
        for (const [prefix, sig] of eventSignals) {
            if (type.startsWith(prefix)) sig.Fire({ type, data, serverId: "local" });
        }
    }

    load("init.js")(ctx);
    return {
        menus,
        commands,
        sessions,
        prTitles,
        pulls,
        patches,
        dialogCalls,
        modes,
        titleModeStore,
        linkedStore,
        sessionsChanged,
        setSelected(value: string | null) {
            selected = value;
        },
        // Keeps every title generation waiting on the model until the returned function runs.
        holdGeneration() {
            const held = Promise.withResolvers<void>();
            gate = held.promise;
            return held.resolve;
        },
        settle,
        drain,
        flushTimers,
        fireEvent,
        advance(milliseconds: number) {
            now += milliseconds;
        },
    };
}

test("o menu de contexto da thread oferece os quatro modos de título", async () => {
    const app = desktop();
    await app.settle();
    const item = app.menus.find((menu) => menu.id === "titleMode");
    expect(item.menu).toBe("session.row");
    expect(item.when("a")).toBe(true);
    expect(item.when("child")).toBe(false);
    app.setSelected("pr");
    item.run("a");
    await app.settle();
    expect(app.dialogCalls[0].options.map((option: any) => option.value)).toEqual(["off", "pr", "work", "auto"]);
    expect(app.modes.get("a")).toBe("pr");
});

test("o modo PR usa o título do pull request da branch e acompanha quando ele muda", async () => {
    const app = desktop();
    await app.settle();
    app.setSelected("pr");
    app.menus.find((menu) => menu.id === "titleMode").run("a");
    await app.settle();
    expect(app.patches).toContainEqual({ id: "a", title: "PR 42", server: "local" });
    expect(app.sessions[0].title).toBe("PR 42");

    app.prTitles["/project-a"] = "PR 42 renomeado";
    app.advance(2 * 60_000 + 1_000);
    await app.flushTimers();
    await app.settle();
    expect(app.patches.some((patch) => patch.id === "a" && patch.title === "PR 42 renomeado")).toBe(true);
});

test("o modo automático segue o PR quando existe e o trabalho quando não existe", async () => {
    const app = desktop();
    await app.settle();
    app.setSelected("auto");
    const item = app.menus.find((menu) => menu.id === "titleMode");
    item.run("a");
    await app.settle();
    expect(app.patches).toContainEqual({ id: "a", title: "PR 42", server: "local" });
    expect(app.patches.some((patch) => patch.id === "a" && patch.title === "")).toBe(false);

    app.sessions[2].title = "C";
    item.run("c");
    await app.settle();
    expect(app.patches.some((patch) => patch.id === "c" && patch.title === "")).toBe(true);
});

test("o modo agente regrava o título ao fim de uma execução concluída", async () => {
    const app = desktop();
    await app.settle();
    app.titleModeStore.Set("b", "work");
    await app.settle();
    app.fireEvent("session.execution.started", { sessionID: "b" });
    app.fireEvent("session.execution.succeeded", { sessionID: "b" });
    await app.settle();
    expect(app.patches).toContainEqual({ id: "b", title: "", server: "local" });
    expect(app.sessions[1].title.startsWith("Generated ")).toBe(true);
});

test("o modo agente não renomeia a thread sem título antes do primeiro nome", async () => {
    const app = desktop();
    await app.settle();
    app.sessions[2].title = "";
    app.titleModeStore.Set("c", "work");
    await app.settle();
    app.fireEvent("session.execution.started", { sessionID: "c" });
    app.fireEvent("session.execution.succeeded", { sessionID: "c" });
    await app.settle();
    expect(app.patches.filter((patch) => patch.id === "c")).toEqual([]);
});

test("o modo desligado não muda o título", async () => {
    const app = desktop();
    await app.settle();
    app.fireEvent("session.execution.started", { sessionID: "a" });
    app.fireEvent("session.execution.succeeded", { sessionID: "a" });
    await app.settle();
    expect(app.patches).toEqual([]);
});

test("o PR fixado numa thread em segundo plano é relido e renomeia a thread", async () => {
    const app = desktop();
    const url = "https://github.com/acme/app/pull/9";
    app.pulls[url] = { title: "Fixado", state: "OPEN" };
    app.linkedStore.Set("b", { pr: { number: 9, url, title: "Fixado", state: "OPEN" }, directory: "/project-b" });
    app.titleModeStore.Set("b", "pr");
    await app.flushTimers();
    await app.settle();
    expect(app.sessions[1].title).toBe("Fixado");

    app.pulls[url] = { title: "Fixado renomeado", state: "OPEN" };
    app.advance(2 * 60_000 + 1_000);
    await app.flushTimers();
    await app.settle();
    expect(app.sessions[1].title).toBe("Fixado renomeado");
});

test("o modo automático volta a seguir o trabalho quando o PR fixado em segundo plano é mesclado", async () => {
    const app = desktop();
    const url = "https://github.com/acme/app/pull/9";
    app.pulls[url] = { title: "Fixado", state: "OPEN" };
    app.linkedStore.Set("c", { pr: { number: 9, url, title: "Fixado", state: "OPEN" }, directory: "/project-c" });
    app.titleModeStore.Set("c", "auto");
    await app.flushTimers();
    await app.settle();
    expect(app.sessions[2].title).toBe("Fixado");

    app.pulls[url] = { title: "Fixado", state: "MERGED" };
    app.advance(2 * 60_000 + 1_000);
    await app.flushTimers();
    await app.settle();
    app.fireEvent("session.execution.started", { sessionID: "c" });
    app.fireEvent("session.execution.succeeded", { sessionID: "c" });
    await app.settle();
    expect(app.sessions[2].title).toBe("Generated 1");
});

test("execuções concluídas durante a geração do título pedem uma única nova geração", async () => {
    const app = desktop();
    await app.settle();
    app.titleModeStore.Set("b", "work");
    const finish = () => {
        app.fireEvent("session.execution.started", { sessionID: "b" });
        app.fireEvent("session.execution.succeeded", { sessionID: "b" });
    };
    const release = app.holdGeneration();
    finish();
    const settled = app.settle();
    finish();
    finish();
    expect(app.patches).toHaveLength(1);
    release();
    await settled;
    expect(app.patches).toEqual([
        { id: "b", title: "", server: "local" },
        { id: "b", title: "", server: "local" },
    ]);
});

test("desligar o modo durante a geração cancela a geração pendente", async () => {
    const app = desktop();
    await app.settle();
    app.titleModeStore.Set("b", "work");
    const finish = () => {
        app.fireEvent("session.execution.started", { sessionID: "b" });
        app.fireEvent("session.execution.succeeded", { sessionID: "b" });
    };
    const release = app.holdGeneration();
    finish();
    const settled = app.settle();
    finish();
    app.titleModeStore.Set("b", "off");
    release();
    await settled;
    expect(app.patches).toHaveLength(1);
});
