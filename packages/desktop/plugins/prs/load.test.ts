import { expect, test } from "bun:test";
import client from "./client.js";

test("a consulta do resumo soma os bytes das duas respostas do gh", async () => {
    const detail = JSON.stringify({
        number: 1, title: "PR", url: "https://github.com/acme/a/pull/1",
        state: "OPEN", author: { login: "eu" }, statusCheckRollup: [],
    });
    const attention = JSON.stringify({
        data: { viewer: { login: "eu" }, repository: { pullRequest: { reviewThreads: { nodes: [] } } } },
    });
    const Process = {
        RunAsync: async ({ args }: { args: string[] }) => ({
            ok: true, stdout: args[0] === "api" ? attention : detail,
        }),
    };
    let bytes = 0;
    await client.load(Process, "/project", { tab: "summary", pr: { number: 1, url: "https://github.com/acme/a/pull/1" } }, (size: number) => {
        bytes = size;
    });
    expect(bytes).toBe(Buffer.byteLength(detail, "utf8") + Buffer.byteLength(attention, "utf8"));
});
