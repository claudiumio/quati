import { expect, test } from "bun:test"
import { chmod, mkdir } from "node:fs/promises"
import path from "node:path"
import { tmpdir } from "../../../../fixture/tmpdir"

// In its own process, because the home folder and PATH belong to the whole process.
test.skipIf(process.platform === "win32")("finds Claude Code where its installer puts it, outside PATH", async () => {
  await using home = await tmpdir()
  const claude = path.join(home.path, ".local", "bin", "claude")
  await mkdir(path.dirname(claude), { recursive: true })
  await Bun.write(claude, "#!/bin/sh\n")
  await chmod(claude, 0o755)
  const child = Bun.spawn(
    [
      process.execPath,
      "-e",
      'const { ClaudeIO } = await import("@quati/core/plugin/provider/claude-agent/claude/io"); console.log(ClaudeIO.real.which())',
    ],
    {
      cwd: import.meta.dir,
      env: { ...process.env, HOME: home.path, PATH: "/usr/bin:/bin", QUATI_CLAUDE_PATH: "" },
      stdout: "pipe",
      stderr: "inherit",
    },
  )
  expect((await new Response(child.stdout).text()).trim()).toBe(claude)
})
