import { expect, test } from "bun:test";
import client from "./client.js";

const passed = { name: "lint", conclusion: "SUCCESS" };
const pr = (extra: object) => ({
    number: 1, state: "OPEN", isDraft: false, author: { login: "eu" }, statusCheckRollup: [passed],
    attention: { viewer: "eu", threads: [] }, ...extra,
});
const others = (extra: object) => pr({ author: { login: "marina" }, ...extra });

test("o PR de outra pessoa só espera por mim quando pediram minha revisão", () => {
    expect(client.need(others({}))).toBeNull();
    expect(client.need(others({ reviewRequests: [{ login: "rafael" }] }))).toBeNull();
    expect(client.need(others({ reviewRequests: [{ login: "eu" }] }))).toEqual({ kind: "review", go: "files" });
});

test("no meu PR a falha vem antes da revisão, e a revisão antes dos comentários", () => {
    const changes = {
        reviewDecision: "CHANGES_REQUESTED", latestReviews: [{ state: "CHANGES_REQUESTED", author: { login: "marina" } }],
        attention: { viewer: "eu", threads: ["rafael"] },
    };
    expect(client.need(pr({ ...changes, statusCheckRollup: [passed, { context: "linux", state: "FAILURE" }] }))).toEqual({ kind: "failed", name: "linux", count: 1 });
    expect(client.need(pr(changes))).toEqual({ kind: "changes", name: "marina", go: "comments" });
    expect(client.need(pr({ ...changes, attention: { viewer: "eu", threads: [] } }))).toEqual({ kind: "changes", name: "marina", go: "github" });
    expect(client.need(pr({ attention: changes.attention }))).toEqual({ kind: "reply", name: "rafael", go: "comments" });
});

test("comentário que eu respondi por último não espera por mim", () => {
    expect(client.need(pr({ attention: { viewer: "eu", threads: ["eu"] } }))).toBeNull();
});

test("aprovado só está pronto sem verificação pendente nem conflito", () => {
    const approved = { reviewDecision: "APPROVED" };
    expect(client.need(pr(approved))).toEqual({ kind: "ready", go: "github" });
    expect(client.need(pr({ ...approved, statusCheckRollup: [{ name: "mac", status: "IN_PROGRESS" }] }))).toBeNull();
    expect(client.need(pr({ ...approved, mergeable: "CONFLICTING" }))).toBeNull();
});

test("rascunho, PR fechado e gh sem login não esperam por ninguém", () => {
    const waiting = { reviewDecision: "APPROVED" };
    expect(client.need(pr({ ...waiting, isDraft: true }))).toBeNull();
    expect(client.need(pr({ ...waiting, state: "MERGED" }))).toBeNull();
    expect(client.need(pr({ ...waiting, attention: null }))).toBeNull();
});
