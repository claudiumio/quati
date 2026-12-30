import { expect, test } from "bun:test";
import client from "./client.js";

const url = (number: number) => `https://github.com/acme/app/pull/${number}`;
const mine = { number: 1, url: url(1), state: "OPEN", author: { login: "eu" }, statusCheckRollup: [] };
const asked = { number: 2, url: url(2), state: "OPEN", author: { login: "marina" }, reviewRequests: [{ login: "eu" }] };
const quiet = { number: 3, url: url(3), state: "OPEN", author: { login: "marina" }, reviewRequests: [] };

function github(items: object[], graphql: object | null) {
    const asks: string[][] = [];
    return {
        asks,
        RunAsync: async ({ program, args }: { program: string; args: string[] }) => {
            if (program === "git") return { ok: true, stdout: "main" };
            asks.push(args);
            if (args[1] !== "graphql") return { ok: true, stdout: JSON.stringify(items) };
            if (!graphql) return { ok: false, stderr: "HTTP 502" };
            return { ok: true, stdout: JSON.stringify(graphql) };
        },
    };
}

const reply = {
    data: {
        viewer: { login: "eu" },
        repository: {
            pullRequests: {
                nodes: [{ number: 1, reviewThreads: { nodes: [
                    { isResolved: false, comments: { nodes: [{ author: { login: "rafael" } }] } },
                    { isResolved: true, comments: { nodes: [{ author: { login: "bia" } }] } },
                ] } }],
            },
        },
    },
};

async function land(items: object[], graphql: object | null) {
    const request = client.step(null, { type: "open", route: { tab: "open", page: 1, landing: true } });
    const data = await client.load(github(items, graphql), "/project", request.route);
    return client.step(request, { type: "loaded", request, data });
}

test("a lista junta pedidos de revisão e comentários em aberto e abre no que espera por mim", async () => {
    const state = await land([mine, asked, quiet], reply);
    expect(state.route.tab).toBe("mine");
    expect(state.data.items.map((pr: any) => client.need(pr)?.kind)).toEqual(["reply", "review", undefined]);
});

test("conversas além das primeiras 100 continuam esperando por mim", async () => {
    const asks: string[][] = [];
    const Process = {
        RunAsync: async ({ program, args }: { program: string; args: string[] }) => {
            if (program === "git") return { ok: true, stdout: "main" };
            asks.push(args);
            if (args[1] !== "graphql") return { ok: true, stdout: JSON.stringify([mine]) };
            if (!args.join(" ").includes("pullRequest(number")) {
                return {
                    ok: true,
                    stdout: JSON.stringify({
                        data: {
                            viewer: { login: "eu" },
                            repository: {
                                pullRequests: {
                                    pageInfo: { hasNextPage: false },
                                    nodes: [{ number: 1, reviewThreads: { pageInfo: { hasNextPage: true, endCursor: "page-2" }, nodes: [] } }],
                                },
                            },
                        },
                    }),
                };
            }
            return {
                ok: true,
                stdout: JSON.stringify({
                    data: {
                        repository: {
                            pullRequest: {
                                reviewThreads: {
                                    pageInfo: { hasNextPage: false },
                                    nodes: [{ isResolved: false, comments: { nodes: [{ author: { login: "rafael" } }] } }],
                                },
                            },
                        },
                    },
                }),
            };
        },
    };
    const request = client.step(null, { type: "open", route: { tab: "open", page: 1, landing: true } });
    const data = await client.load(Process, "/project", request.route);
    const state = client.step(request, { type: "loaded", request, data });
    expect(state.route.tab).toBe("mine");
    expect(client.need(state.data.items[0])).toEqual({ kind: "reply", name: "rafael", go: "comments" });
    expect(asks.some((args) => args.includes("cursor=page-2"))).toBe(true);
});

test("sem nada à espera, ou sem a resposta dos comentários, a lista abre nos abertos", async () => {
    expect((await land([quiet], reply)).route.tab).toBe("open");
    const blind = await land([mine, asked], null);
    expect(blind.route.tab).toBe("open");
    expect(blind.data.items).toHaveLength(2);
});

test("\"Precisa de mim\" avisa quando não dá para saber, em vez de dizer que nada espera", async () => {
    await expect(client.load(github([mine], null), "/project", { tab: "mine", page: 1 })).rejects.toThrow("unavailable");
});

test("PRs integrados não gastam a consulta de comentários", async () => {
    const gh = github([{ ...mine, state: "MERGED" }], reply);
    await client.load(gh, "/project", { tab: "merged", page: 1 });
    expect(gh.asks.map((args) => args[0])).toEqual(["pr"]);
});
