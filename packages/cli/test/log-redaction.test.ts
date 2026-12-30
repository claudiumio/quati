import { expect, test } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"
import { isolatedEnv } from "./fixture/environment"
import { tmpdir } from "./fixture/tmpdir"

test.concurrent.each([
  [
    ["--server", "http://127.0.0.1:9", "api", "GET", "/api/info", "--header", "Authorization: Bearer not-in-log", "--data", '{"password":"not-in-log"}'],
    ["--server", "http://127.0.0.1:9", "api", "GET", "/api/info", "--header", "<redacted>", "--data", "<redacted>"],
  ],
  [
    ["--server", "http://127.0.0.1:9", "api", "GET", "/api/info", "--header=Authorization: Bearer not-in-log", "-H", "X-Key: not-in-log", "-d", "not-in-log"],
    ["--server", "http://127.0.0.1:9", "api", "GET", "/api/info", "--header=<redacted>", "-H", "<redacted>", "-d", "<redacted>"],
  ],
  [
    ["mcp", "add", "example", "--global", "--env", "API_KEY=not-in-log", "--", "echo"],
    ["mcp", "add", "example", "--global", "--env", "<redacted>", "--", "echo"],
  ],
  [
    ["--server", "http://127.0.0.1:9", "auth", "login", "--answer", "not-in-log"],
    ["--server", "http://127.0.0.1:9", "auth", "login", "--answer", "<redacted>"],
  ],
  [
    [
      "--server",
      "https://user:not-in-log@127.0.0.1:9/v1?token=not-in-log",
      "--url=https://user:not-in-log@127.0.0.1:9/v2?key=not-in-log",
      "service",
      "status",
    ],
    [
      "--server",
      "https://127.0.0.1:9/v1?<redacted>",
      "--url=https://127.0.0.1:9/v2?<redacted>",
      "service",
      "status",
    ],
  ],
])("command secrets and URL credentials stay out of the CLI log: %j", async (args, logged) => {
  await using root = await tmpdir()
  const child = Bun.spawn([process.execPath, path.join(import.meta.dir, "../src/index.ts"), ...args], {
    env: isolatedEnv(root.path),
    stdout: "ignore",
    stderr: "ignore",
  })
  await child.exited
  const directory = path.join(root.path, "data", "quati", "log")
  const log = (
    await Promise.all((await fs.readdir(directory)).map((file) => Bun.file(path.join(directory, file)).text()))
  ).join("")
  expect(log).toContain(`args=${JSON.stringify(JSON.stringify(logged))}`)
  expect(log).not.toContain("not-in-log")
})
