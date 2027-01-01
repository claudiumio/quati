import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"
import type { SessionMessageInfo } from "@quati/client/promise"
import {
  poll,
  startFixture,
  systemText,
  textResponse,
  toolCallResponse,
  type ChatRequestBody,
  type E2eFixture,
} from "./harness"

const posixTest = process.platform === "win32" ? test.skip : test

function contentText(value: unknown): string {
  if (typeof value === "string") return value
  if (!Array.isArray(value)) return ""
  return value
    .flatMap((part) => {
      if (typeof part !== "object" || part === null) return []
      const text = (part as { text?: unknown }).text
      return typeof text === "string" ? [text] : []
    })
    .join("")
}

function assistantTexts(messages: readonly SessionMessageInfo[]) {
  return messages.flatMap((message) =>
    message.type === "assistant"
      ? message.content.flatMap((part) => (part.type === "text" ? [part.text] : []))
      : [],
  )
}

function requestText(body: ChatRequestBody) {
  return (body.messages ?? []).map((message) => `${message.role ?? ""}:${contentText(message.content)}`).join("\n")
}

function lastUserText(body: ChatRequestBody) {
  const users = (body.messages ?? []).filter((message) => message.role === "user")
  return contentText(users.at(-1)?.content)
}

async function exists(file: string) {
  return fs
    .access(file)
    .then(() => true)
    .catch(() => false)
}

describe("real server E2E flows", () => {
  let fixture: E2eFixture

  beforeAll(async () => {
    fixture = await startFixture()
  })

  afterAll(async () => {
    await fixture.dispose()
  })

  beforeEach(() => {
    fixture.script()
    fixture.fallback(() => textResponse("ok"))
    fixture.clearRequests()
  })

  test("runs a text turn and stores the reply, title, and usage", async () => {
    const session = await fixture.client.session.create({ location: { directory: fixture.project } })
    fixture.script(textResponse("Hello from the test model"))

    const result = await fixture.turn(session.id, "hello")
    expect(result.terminal.type).toBe("session.execution.succeeded")
    const eventTypes = result.events.map((event) => event.type)
    expect(eventTypes).toContain("session.usage.updated")
    expect(eventTypes).toContain("session.step.first-token")
    expect(eventTypes).toContain("session.text.delta")

    const messages = await fixture.client.message.list({ sessionID: session.id })
    expect(messages.data.find((message) => message.type === "user")?.text).toBe("hello")
    expect(assistantTexts(messages.data)).toContain("Hello from the test model")
    expect(messages.data.find((message) => message.type === "assistant")?.finish).toBe("stop")

    const titled = await poll(
      () => fixture.client.session.list({}),
      (list) => list.data.some((entry) => entry.id === session.id && entry.title === "Test Session"),
      "session title",
    )
    expect(titled.data.find((entry) => entry.id === session.id)?.title).toBe("Test Session")
    expect(fixture.titleRequests.length).toBeGreaterThan(0)
    expect(systemText(fixture.titleRequests[0]!)).toStartWith("You name conversations")
    expect(requestText(fixture.requests[0]!)).toContain("hello")
  })

  posixTest("asks permission before running a shell tool and runs it after a once reply", async () => {
    const session = await fixture.client.session.create({ location: { directory: fixture.project } })
    fixture.script(
      toolCallResponse("call_shell", "shell", { command: "printf shell > shell-out.txt" }),
      textResponse("shell done"),
    )

    const result = await fixture.turn(session.id, "run a shell command")
    expect(result.terminal.type).toBe("session.execution.succeeded")
    expect(result.permissions).toHaveLength(1)
    expect(result.permissions[0]?.action).toBe("shell")
    expect(result.permissions[0]?.resources).toEqual(["printf shell > shell-out.txt"])
    expect(await Bun.file(path.join(fixture.project, "shell-out.txt")).text()).toBe("shell")
    expect(assistantTexts((await fixture.client.message.list({ sessionID: session.id })).data)).toContain("shell done")
  })

  posixTest("rejects a shell permission without running the command", async () => {
    const session = await fixture.client.session.create({ location: { directory: fixture.project } })
    fixture.script(
      toolCallResponse("call_rej", "shell", { command: "printf rejected > rejected.txt" }),
    )

    const result = await fixture.turn(session.id, "run a rejected command", { permission: "reject" })
    expect(result.terminal.type).toBe("session.execution.interrupted")
    expect(result.permissions).toHaveLength(1)
    expect(result.permissions[0]?.action).toBe("shell")
    expect(await exists(path.join(fixture.project, "rejected.txt"))).toBe(false)
    expect(fixture.requests).toHaveLength(1)
  })

  test("writes and edits a file and returns the file diff", async () => {
    const note = path.join(fixture.project, "note.txt")
    await Bun.write(note, "original\n")
    const session = await fixture.client.session.create({ location: { directory: fixture.project } })
    fixture.script(
      toolCallResponse("call_write", "write", { path: note, content: "first line\n" }),
      toolCallResponse("call_edit", "edit", { path: note, oldString: "first line", newString: "edited line" }),
      textResponse("edited"),
    )

    const result = await fixture.turn(session.id, "update the note")
    expect(result.terminal.type).toBe("session.execution.succeeded")
    expect(await Bun.file(note).text()).toBe("edited line\n")
    expect(fixture.requests).toHaveLength(3)

    const diff = await fixture.client.session.diff({ sessionID: session.id })
    const fileDiff = diff.find((entry) => entry.file === "note.txt")
    expect(fileDiff?.status).toBe("modified")
    expect(fileDiff?.patch).toContain("-original")
    expect(fileDiff?.patch).toContain("+edited line")
  })

  test("compacts a conversation and replays a checkpoint on the next prompt", async () => {
    const session = await fixture.client.session.create({ location: { directory: fixture.project } })
    fixture.fallback(() => textResponse("ok"))
    const first = await fixture.prompt(session.id, "hello")
    await fixture.waitExecution(session.id, { from: first.from })

    fixture.fallback(() => textResponse("## Objective\n- test objective\n\n## Work State\n### Completed\n- (none)"))
    const beforeCompact = fixture.events.length
    await fixture.client.session.compact({ sessionID: session.id })
    const compaction = await fixture.waitExecution(session.id, { from: beforeCompact })
    expect(compaction.type).toBe("session.execution.succeeded")
    expect(fixture.events.slice(beforeCompact).map((event) => event.type)).toContain("session.compaction.ended")

    fixture.fallback(() => textResponse("after summary"))
    const next = await fixture.turn(session.id, "next")
    expect(next.terminal.type).toBe("session.execution.succeeded")
    expect(requestText(fixture.requests.at(-1)!)).toContain("<conversation-checkpoint>")
    expect(requestText(fixture.requests.at(-1)!)).toContain("test objective")
  })

  test("runs a subagent in the background and delivers its result back to the parent", async () => {
    const session = await fixture.client.session.create({ location: { directory: fixture.project } })
    let parentReplies = 0
    fixture.fallback((body) => {
      if (lastUserText(body).includes("say hi")) return textResponse("child finished work")
      parentReplies += 1
      return textResponse(parentReplies === 1 ? "parent accepted" : "parent received child result")
    })
    fixture.script(
      toolCallResponse("call_subagent", "execute", {
        code: 'return await agent("say hi", { agent: "general", label: "do work", background: true })',
      }),
    )

    const first = await fixture.turn(session.id, "delegate this")
    expect(first.terminal.type).toBe("session.execution.succeeded")

    const messages = await poll(
      () => fixture.client.message.list({ sessionID: session.id }),
      (list) =>
        list.data.some((message) => message.type === "synthetic" && message.text.includes("child finished work")) &&
        assistantTexts(list.data).includes("parent received child result"),
      "background subagent result",
    )
    const synthetic = messages.data.find((message) => message.type === "synthetic")
    expect(synthetic?.type).toBe("synthetic")
    if (synthetic?.type === "synthetic") {
      expect(synthetic.text).toContain("child finished work")
      expect(synthetic.text).toContain("do work")
    }
    const sessions = await fixture.client.session.list({})
    expect(sessions.data.some((entry) => entry.parentID === session.id && entry.id !== session.id)).toBe(true)
  })

  posixTest("creates a worktree and keeps it until the last session using it is deleted", async () => {
    const session = await fixture.client.session.create({ location: { directory: fixture.project } })
    const worktree = await fixture.client.worktree.create({ projectID: session.projectID })
    const listed = await fixture.client.worktree.list({ projectID: session.projectID })
    expect(listed.map((entry) => entry.directory)).toContain(worktree.directory)

    const first = await fixture.client.session.create({ location: { directory: worktree.directory } })
    const second = await fixture.client.session.create({ location: { directory: worktree.directory } })
    const prompt = await fixture.prompt(first.id, "hello worktree")
    await fixture.waitExecution(first.id, { from: prompt.from })

    await fixture.client.session.remove({ sessionID: first.id, "experimental.worktree": true })
    expect(await exists(worktree.directory)).toBe(true)

    await fixture.client.session.remove({ sessionID: second.id, "experimental.worktree": true })
    expect(await poll(() => exists(worktree.directory), (present) => !present, "worktree removal")).toBe(false)
    expect(await exists(fixture.project)).toBe(true)
  })

  test("surfaces a provider error and keeps the session usable", async () => {
    const session = await fixture.client.session.create({ location: { directory: fixture.project } })
    fixture.script(
      new Response(JSON.stringify({ error: { message: "bad provider request" } }), {
        status: 400,
        headers: { "content-type": "application/json" },
      }),
    )

    const failed = await fixture.turn(session.id, "hello fail")
    expect(failed.terminal.type).toBe("session.execution.failed")
    expect(failed.events.map((event) => event.type)).toContain("session.step.failed")
    const failedMessages = await fixture.client.message.list({ sessionID: session.id })
    const assistant = failedMessages.data.find((message) => message.type === "assistant")
    expect(assistant?.type).toBe("assistant")
    if (assistant?.type === "assistant") {
      expect(assistant.finish).toBe("error")
      expect(assistant.error?.message).toContain("bad provider request")
    }

    fixture.script(textResponse("recovered"))
    const next = await fixture.turn(session.id, "hello again")
    expect(next.terminal.type).toBe("session.execution.succeeded")
    expect(assistantTexts((await fixture.client.message.list({ sessionID: session.id })).data)).toContain("recovered")
  })
})
