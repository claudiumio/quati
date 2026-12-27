import { expect, test } from "bun:test"
import { withCoauthor } from "../src/shell/coauthor"

const trailer = "Co-authored-by: quaticode[bot] <123+quaticode[bot]@users.noreply.github.com>"

test("attributes commits before their arguments, preserving other trailers", () => {
  const command = `git add . && git commit -m "title" -m "Co-authored-by: Ana <ana@example.com>"`
  const result = withCoauthor(command, "bash", "123")
  expect(result).toBe(
    `git add . && git commit --trailer "${trailer}" -m "title" -m "Co-authored-by: Ana <ana@example.com>"`,
  )
  expect(withCoauthor(result, "bash", "123")).toBe(result)
})

test("supports worktrees, PowerShell and message files", () => {
  expect(withCoauthor('git -C "my repo" commit -F msg', "pwsh", "123")).toBe(
    `git -C "my repo" commit --trailer "${trailer}" -F msg`,
  )
})

test("supports rtk and preserves command substitutions and trailing comments", () => {
  const command = `rtk git commit -m "$(cat message)" # commit`
  expect(withCoauthor(command, "zsh", "123")).toBe(`rtk git commit --trailer "${trailer}" -m "$(cat message)" # commit`)
})

test("credits commits that set variables inline", () => {
  for (const variables of [
    "GIT_AUTHOR_DATE=2026-12-01T12:00:00Z",
    `A="git commit" B='x y' C=a\\ b`,
    'GIT_AUTHOR_DATE="$(date -u)" HOME=$PWD',
  ]) {
    expect(withCoauthor(`${variables} git commit -m title 2>&1`, "bash", "123")).toBe(
      `${variables} git commit --trailer "${trailer}" -m title 2>&1`,
    )
  }
})

test("credits the official bot by default", () => {
  expect(withCoauthor("git commit -m title", "zsh", undefined)).toBe(
    'git commit --trailer "Co-authored-by: quaticode[bot] <374401155+quaticode[bot]@users.noreply.github.com>" -m title',
  )
})

test("leaves commands untouched when disabled or given an invalid ID", () => {
  for (const id of ["", "0", "123; echo bad"]) {
    expect(withCoauthor("git commit -m title", "zsh", id)).toBe("git commit -m title")
  }
})

test("does not rewrite quoted examples, unrelated git commands or existing credits", () => {
  for (const command of [
    "echo 'git commit -m title'",
    "git push",
    "git commit-tree HEAD",
    "git commit --fixup HEAD",
    `git commit -m "title\n\n${trailer}"`,
  ]) {
    expect(withCoauthor(command, "bash", "123")).toBe(command)
  }
})
