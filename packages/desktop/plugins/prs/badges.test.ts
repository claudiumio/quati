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
    const owners = new Map<string, any>();
    const calls: Array<{ program: string; args: string[]; cwd?: string }> = [];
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
    const ligadoChanged = signal();
    const sessionsChanged = signal();
    const routedChanged = signal();
    let enabled = true;
    const sessions = [
        { id: "a", serverId: "local", directory: "/project-a", title: "A", busy: false, version: 1, messagesVersion: 1, cost: 0 },
        { id: "b", serverId: "local", directory: "/project-b", title: "B", busy: false, version: 1, messagesVersion: 1, cost: 0 },
        { id: "child", parentId: "a", serverId: "local", directory: "/project-a", title: "child", busy: false, version: 1, messagesVersion: 1, cost: 0 },
    ];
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
    const services: Record<string, any> = {
        App: { Platform: "macos" },
        I18n: { T: (key: string) => key },
        Store: { Value: () => ligado, SessionValue: () => linkedStore },
        Sessions: {
            List: () => sessions,
            Routed: () => sessions[0],
            Get: (id: string) => sessions.find((s) => s.id === id) ?? null,
            SetOwner: (id: string, spec: any) => {
                if (spec == null) owners.delete(id);
                else owners.set(id, spec);
            },
            Changed: sessionsChanged,
            RoutedChanged: routedChanged,
        },
        Server: { IsLocal: () => true },
        Layout: { OpenPanel() {} },
        Process: {
            RunAsync: async ({ program, args, cwd }: { program: string; args: string[]; cwd?: string }) => {
                calls.push({ program, args, cwd });
                if (program === "git") return { ok: true, stdout: "feat/thread-branch" };
                if (args[0] === "pr" && args[1] === "view") {
                    const number = cwd === "/project-a" ? 42 : 77;
                    return {
                        ok: true,
                        stdout: JSON.stringify({
                            number, title: `PR ${number}`, state: "OPEN", url: `https://github.com/acme/app/pull/${number}`,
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
        AddMenuItem() {},
        AddCommand() {},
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

    load("init.js")(ctx);
    return {
        owners,
        calls,
        sessions,
        ligado,
        linkedStore,
        linkedChanged,
        sessionsChanged,
        drain,
        flushTimers,
        advance(milliseconds: number) {
            now += milliseconds;
        },
    };
}

test("cada thread com PR vinculado ganha um badge no dono da sessão", async () => {
    const app = desktop();
    await app.drain();
    expect(app.owners.get("a")).toEqual({ badge: "#42", icon: "pull-request" });
    expect(app.owners.get("b")).toEqual({ badge: "#77", icon: "pull-request" });
    expect(app.owners.has("child")).toBe(false);
    expect(app.calls.filter((call) => call.cwd === "/project-a" && call.args[1] === "view")).toHaveLength(1);
});

test("vincular outro PR troca o badge, desvincular volta ao da branch e desligar limpa tudo", async () => {
    const app = desktop();
    await app.drain();
    app.linkedStore.Set("a", { pr: { number: 9, url: "https://github.com/acme/app/pull/9", title: "Pinned" }, directory: "/project-a" });
    expect(app.owners.get("a")).toEqual({ badge: "#9", icon: "pull-request" });
    app.linkedStore.Set("a", { pr: null });
    expect(app.owners.get("a")).toEqual({ badge: "#42", icon: "pull-request" });
    app.ligado.Set(false);
    expect(app.owners.size).toBe(0);
    app.ligado.Set(true);
    await app.drain();
    expect(app.owners.get("a")).toEqual({ badge: "#42", icon: "pull-request" });
});

test("o PR vinculado não acompanha a sessão que mudou de pasta", async () => {
    const app = desktop();
    await app.drain();
    app.linkedStore.Set("a", { pr: { number: 9, url: "https://github.com/acme/app/pull/9", title: "Pinned" }, directory: "/project-a" });
    await app.flushTimers();
    expect(app.owners.get("a")).toEqual({ badge: "#9", icon: "pull-request" });
    app.sessions[0].directory = "/project-b";
    app.sessionsChanged.Fire();
    await app.flushTimers();
    expect(app.owners.get("a")).toEqual({ badge: "#77", icon: "pull-request" });
});

test("o badge se atualiza quando o cache expira, mesmo sem evento de sessão", async () => {
    const app = desktop();
    await app.drain();
    const views = () => app.calls.filter((call) => call.cwd === "/project-a" && call.args[1] === "view").length;
    expect(views()).toBe(1);
    app.advance(2 * 60_000 + 1_000);
    await app.flushTimers();
    expect(views()).toBe(2);
});
