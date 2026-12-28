const { test } = require("bun:test");
const assert = require("node:assert/strict");
const github = require("../plugins/prs/client");

function desktop(patch = "+example") {
    const opened = [];
    const tasks = [];
    const pins = new Map();
    const calls = [];
    const panels = [];
    let version = 0;
    const signal = { Connect() {}, Fire() { version++; }, Version: () => version };
    const session = { id: "a", serverId: "local", directory: "/project" };
    let enabled = false;
    const services = {
        I18n: { T: (key) => key },
        Sessions: { Routed: () => ({ ...session }) },
        Server: { IsLocal: () => session.serverId === "local" },
        Layout: { OpenPanel: (id, props) => panels.push([id, props.sessionId]) },
        Composer: { Active: () => true },
        System: { OpenExternal: (url) => opened.push(url) },
        Store: { SessionValue: () => ({ Changed: signal, Get: (id) => pins.get(id), Set: (id, v) => pins.set(id, v) }) },
        Process: { RunAsync: async ({ program, args, cwd }) => {
            calls.push(cwd);
            if (program === "git") return { ok: true, stdout: "main" };
            if (args[1] === "list") return { ok: true, stdout: "[]" };
            if (args[0] === "api") return { ok: true, stdout: JSON.stringify(
                Array.from({ length: 20 }, (_, i) => ({ filename: `${args[3]}-${i}`, patch: i === 0 ? patch : "+example" }))
            ) };
            const number = args[2] === "--json" ? 7 : 42;
            return { ok: true, stdout: JSON.stringify({
                number, title: "Example", state: "OPEN", url: `https://github.com/example/project/pull/${number}`,
                comments: [], reviews: [], headRefName: "feature", baseRefName: "main",
            }) };
        } },
    };
    const ctx = {
        GetService: (name) => services[name], CreateSignal: () => signal,
        CreateEditor: (value) => ({ Changed: signal, SetText(text) { value = text; }, Text: () => value }),
        AddSlot(slot) { ctx.slot = slot; }, AddPanel(panel) { ctx.panel = panel; },
        AddLinkHandler(handler) { ctx.handler = handler; }, AddMenuItem() {}, AddCommand() {},
    };
    const ui = new Proxy({}, { get: () => (...args) => args });
    function load(name) {
        if (name === "@quati/ui") return ui;
        if (name === "./client") return github;
        const code = require("node:fs").readFileSync(require.resolve(`../plugins/prs/${name}`), "utf8");
        const module = {};
        require("node:vm").runInNewContext(code, { module, Buffer, require: load, task: { defer: (fn) => tasks.push(fn) } });
        return module.exports;
    }
    load("conversation")(ctx, { ligado: { Get: () => enabled, Changed: signal } });
    const props = () => ({ sessionId: session.id, directory: session.directory, active: true, width: 480 });
    const header = () => ctx.slot.render(null, props())?.[0];
    const button = (key) => ctx.panel.render(null, props()).flat(Infinity).find((v) => v?.key === key);
    return { tasks, calls, panels, session, ctx, header, button, opened, signal, enable() { enabled = true; },
        flush: () => Promise.all(tasks.splice(0).map((fn) => fn())) };
}

test("switching conversations restores the page, expanded patch and query without a new request", async () => {
    const app = desktop();
    app.enable();
    app.button("search").editor.SetText("fix");
    await app.flush();
    app.ctx.handler.open({ href: "quati-pr:42" });
    await app.flush();
    app.button("detail").onChange({ value: "files" });
    await app.flush();
    app.button("next").onPress();
    await app.flush();
    app.button("file-0").onPress();
    app.session.id = "b";
    assert.equal(app.button("search").editor.Text(), "");
    await app.flush();
    app.session.id = "a";
    assert.equal(app.button("detail")?.value, "files");
    assert.match(app.button("file-0").label, /page=2/);
    assert.ok(app.button("patch-0").renderRow(0).flat(Infinity).includes("+example"));
    assert.equal(app.tasks.length, 0);
    app.button("back").onPress();
    assert.equal(app.button("search").editor.Text(), "fix");
    app.session.directory = "/elsewhere";
    assert.equal(app.button("search").editor.Text(), "");
});

test("a virtual patch reaches the last hunk beyond 512 KiB and restores the reading position", async () => {
    const app = desktop("@@ -1,0 +1,12000 @@\n" + ("+" + "é".repeat(24) + "\n").repeat(12000)
        + "@@ -82,2 +12082,2 @@\n-old\n+last\n same\n\\ No newline at end of file\n");
    app.enable();
    app.ctx.handler.open({ href: "quati-pr:42" });
    assert.ok(app.button("back"));
    await app.flush();
    app.button("detail").onChange({ value: "files" });
    await app.flush();
    app.button("file-0").onPress();
    const list = app.button("patch-0");
    assert.equal(list.count, 12006);
    const text = (i) => list.renderRow(i).flat(Infinity).filter((v) => typeof v === "string" && v);
    assert.deepEqual(text(12002), ["82", "-old"]);
    assert.deepEqual(text(12003), ["12082", "+last"]);
    assert.deepEqual(text(12004), ["83", "12083", " same"]);
    assert.deepEqual(text(12005), ["\\ No newline at end of file"]);
    app.button("next-hunk").onPress();
    list.onVisibleRows({ first: 0, last: 24 });
    assert.equal(app.button("patch-0").scrollToIndex, 12005);
    const before = app.signal.Version();
    app.button("patch-0").onVisibleRows({ first: 11990, last: 12006 });
    assert.equal(app.signal.Version(), before + 1);
    assert.equal(app.button("patch-0").scrollToIndex, undefined);
    app.button("patch-0").onVisibleRows({ first: 100, last: 124 });
    assert.equal(app.signal.Version(), before + 1);
    app.button("next-hunk").onPress();
    assert.equal(app.button("patch-0").scrollToIndex, 12005);
    app.button("patch-0").onVisibleRows({ first: 11990, last: 12006 });
    app.session.id = "b";
    assert.ok(app.button("search"));
    await app.flush();
    app.session.id = "a";
    assert.equal(app.button("detail").value, "files");
    assert.equal(app.tasks.length, 1);
    await app.flush();
    assert.equal(app.button("patch-0").scrollToIndex, 11990);
    app.button("previous-hunk").onPress();
    assert.equal(app.button("patch-0").scrollToIndex, 0);
    app.button("patch-0").onVisibleRows({ first: 0, last: 24 });
    assert.equal(app.button("patch-0").scrollToIndex, undefined);
    app.button("patch-0").onVisibleRows({ first: 100, last: 124 });
    app.button("previous-hunk").onPress();
    assert.equal(app.button("patch-0").scrollToIndex, 0);
    assert.deepEqual(app.opened, []);
});

test("a file without a GitHub patch still offers the external files page", async () => {
    const app = desktop(null);
    app.enable();
    app.ctx.handler.open({ href: "quati-pr:42" });
    assert.ok(app.button("back"));
    await app.flush();
    app.button("detail").onChange({ value: "files" });
    await app.flush();
    app.button("file-0").onPress();
    assert.equal(app.button("patch-0"), undefined);
    app.button("retry").onPress();
    assert.deepEqual(app.opened, ["https://github.com/example/project/pull/42/files"]);
});

test("switching while loading restores the requested PR, but a new link takes precedence", async () => {
    const app = desktop();
    app.enable();
    app.ctx.handler.open({ href: "quati-pr:42" });
    assert.ok(app.button("back"));
    app.session.id = "b";
    assert.ok(app.button("search"));
    await app.flush();
    app.session.id = "a";
    assert.ok(app.button("back"));
    await app.flush();
    assert.ok(app.button("detail"));
    app.session.id = "b";
    app.ctx.handler.open({ href: "quati-pr:42" });
    assert.ok(app.button("back"));
    await app.flush();
    assert.ok(app.button("detail"));
});

test("conversation links wait for consent, follow the branch and keep pins local to a session", async () => {
    const { tasks, calls, panels, session, ctx, header, button, enable } = desktop();
    const url = { href: "https://github.com/example/project/pull/42" };
    assert.equal(header(), undefined);
    assert.equal(ctx.handler.match(url), false);
    assert.equal(tasks.length, 0);
    enable();
    assert.equal(ctx.handler.match(url), true);
    ctx.handler.open({ href: "quati-pr:42" });
    assert.deepEqual(panels, [["main", "a"]]);
    assert.equal(button("link"), undefined);
    await Promise.all(tasks.splice(0).map((fn) => fn()));
    assert.equal(header().text, "#7");
    button("link").onPress();
    assert.equal(header().text, "#42");
    const pinned = header();
    session.id = "b";
    pinned.onPress();
    assert.equal(panels.length, 1);
    assert.equal(header().text, "#7");
    session.id = "a";
    header().onPress();
    assert.equal(panels.length, 2);
    await tasks.shift()();
    button("link").onPress();
    assert.equal(header().text, "#7");
    session.directory = "/other";
    assert.equal(header(), undefined);
    session.serverId = "remote";
    await tasks.shift()();
    assert.equal(ctx.handler.match(url), false);
    assert.deepEqual(calls, ["/project", "/project", "/project"]);
});

test("chat links resolve PRs without accepting issue URLs or unrelated hosts", () => {
    const url = "https://github.com/example/project/pull/17";
    assert.deepEqual(github.target(`${url}/files#diff-123`), { number: 17, url });
    assert.deepEqual(github.target("quati-pr:42"), { number: 42 });
    for (const href of ["https://github.com/example/project/issues/17", `${url}x`, "quati-pr:0",
        "https://github.com.example.com/example/project/pull/17", "quati-pr:--help"]) {
        assert.equal(github.target(href), null);
    }
});

test("closed asks GitHub for unmerged pull requests only; merged asks for merged", async () => {
    const calls = [];
    const process = { RunAsync: async ({ program, args }) => {
        if (program === "gh") { calls.push(args.slice(0, 4).join(" ")); return { ok: true, stdout: "[]" }; }
        return { ok: true, stdout: "main" };
    } };
    await github.load(process, "/project", { tab: "closed" });
    await github.load(process, "/project", { tab: "merged" });
    assert.deepEqual(calls, ["pr list --state closed", "pr list --state merged"]);
});

test("a loaded summary keeps its number, URL and title for the header and the back link", () => {
    const route = { tab: "summary", pr: { number: 127 } };
    const request = github.step(null, { type: "open", route });
    const data = { number: 127, url: "https://github.com/example/project/pull/127", title: "Review me", state: "OPEN" };
    const state = github.step(request, { type: "loaded", request, data });
    assert.equal(state.route.pr.number, 127);
    assert.equal(state.route.pr.url, data.url);
    assert.equal(state.route.pr.title, data.title);
});

test("a chat number opens the summary even when the PR is outside the loaded list", async () => {
    const pr = { number: 127, url: "https://github.com/example/project/pull/127", title: "Review me", state: "OPEN" };
    const process = { RunAsync: async ({ args }) => {
        assert.deepEqual(args.slice(0, 3), ["pr", "view", "127"]);
        return { ok: true, stdout: JSON.stringify(pr) };
    } };
    const route = { tab: "summary", pr: { number: 127 }, from: "open" };
    const request = github.step(null, { type: "open", route });
    const data = await github.load(process, "/project", route);
    const state = github.step(request, { type: "loaded", request, data });
    assert.equal(state.route.pr.url, pr.url);
    assert.equal(state.route.pr.title, "Review me");
});

test("checks distinguish failures, pending jobs and skipped checks from successes", () => {
    const checks = [
        { conclusion: "SUCCESS" }, { state: "SUCCESS" }, { conclusion: "", status: "IN_PROGRESS" },
        { state: "ERROR" }, { conclusion: "SKIPPED" }, { conclusion: "CANCELLED" },
    ];
    assert.deepEqual(checks.map(github.checkGroup), ["passed", "passed", "pending", "failed", "skipped", "failed"]);
});

test("check details close when the user leaves the summary", () => {
    const ready = { kind: "ready", route: { tab: "summary" }, data: {} };
    const expanded = github.step(ready, { type: "toggle", index: "checks" });
    assert.equal(expanded.expanded, "checks");
    assert.equal(github.step(expanded, { type: "open", route: { tab: "files" } }).expanded, undefined);
});

test("search matches number, author and branch; a fork cannot claim the current branch", () => {
    const pr = { number: 42, title: "Login", author: { login: "ana" }, headRefName: "fix/auth" };
    const fork = { ...pr, number: 12, isCrossRepository: true };
    const list = [fork, pr];
    assert.deepEqual(github.filter(list, "fix/auth", ""), [pr, fork]);
    assert.deepEqual(github.filter(list, "", "#42"), [pr]);
    assert.deepEqual(github.filter(list, "", "ANA"), list);
    assert.deepEqual(github.filter(list, "", "auth"), list);
    assert.deepEqual(github.filter(list, "", "typo"), []);
});

test("a failed login never looks like an empty repository", async () => {
    const process = { RunAsync: async () => ({ ok: false, stderr: "Please run: gh auth login" }) };
    await assert.rejects(github.load(process, "/project", { tab: "open" }), /login/);
});

test("leaving a PR discards late responses, including when returning to the same PR", () => {
    const route = { tab: "files", pr: { number: 42 } };
    const first = github.step(null, { type: "open", route });
    const second = github.step(first, { type: "open", route });
    assert.equal(github.step(second, { type: "loaded", request: first, data: [] }), second);
    assert.equal(github.step(second, { type: "loaded", request: second, data: [] }).kind, "ready");
});

test("an expanded diff collapses and does not carry over to another page", () => {
    const route = { tab: "files", page: 1 };
    const ready = { kind: "ready", route, data: [{ filename: "main.rs" }] };
    const expanded = github.step(ready, { type: "toggle", index: 0 });
    assert.equal(expanded.expanded, 0);
    assert.equal(github.step(expanded, { type: "toggle", index: 0 }).expanded, null);
    assert.equal(github.step(expanded, { type: "open", route: { ...route, page: 2 } }).expanded, undefined);
});

test("the files page follows the selected pull request even if the Git remote changes", async () => {
    const pr = { number: 7, url: "https://github.com/example/project/pull/7" };
    const process = { RunAsync: async ({ args }) => {
        assert.ok(args.includes("repos/example/project/pulls/7/files?per_page=20&page=2"));
        return { ok: true, stdout: "[]" };
    } };
    assert.deepEqual(await github.load(process, "/project", { tab: "files", pr, page: 2 }), []);
});
