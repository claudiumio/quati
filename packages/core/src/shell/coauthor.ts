import { ShellScan } from "./scan.js"
import { ShellSelect } from "./select.js"

// The user ID of https://github.com/apps/quaticode's bot, which GitHub needs to link the credit.
const BOT_ID = "374401155"

// Inline variables, as in `A=1 B="x y" git commit`. The scanner keeps them in the source but not in the words.
const VARIABLES =
  /^(?:[A-Za-z_]\w*\+?=(?:[^\s'"\\$`;&|<>()]|\\.|'[^']*'|"(?:[^"\\$`]|\\.|\$\([^()]*\)|\$(?!\())*"|\$\([^()]*\)|\$(?![({'"]))*\s+)+/

/** Credits Quati on direct `git commit` commands. An empty `id` turns it off. */
export function withCoauthor(command: string, shell: string, id = BOT_ID) {
  if (!/^[1-9]\d*$/.test(id) || !command.includes("commit")) return command
  const email = `${id}+quaticode[bot]@users.noreply.github.com`
  const name = ShellSelect.name(shell)
  const scan = ShellSelect.ps(shell)
    ? ShellScan.scanPowerShell(command)
    : ShellScan.scan(command, name === "bash" || name === "zsh" ? name : "posix")
  if (scan.kind === "opaque") return command

  // Only edit commands we can locate from the start, never text inside a quote or heredoc.
  let cursor = 0
  let result = ""
  for (const part of scan.commands) {
    const separator = /^\s*(?:(?:&&|\|\||;)\s*)?/.exec(command.slice(cursor))?.[0] ?? ""
    if (!command.startsWith(part.resource, cursor + separator.length)) break
    cursor += separator.length + part.resource.length
    result += separator
    const args = part.rawWords
    const git = args[0] === "rtk" ? 1 : 0
    let index = git + 1
    while (args[index] === "-C" || args[index] === "-c") index += 2
    if (
      args[git] !== "git" ||
      args[index] !== "commit" ||
      part.resource.includes(email) ||
      part.words.some((arg) => /^--(?:fixup|squash)(?:=|$)/.test(arg))
    ) {
      result += part.resource
      continue
    }
    let end = VARIABLES.exec(part.resource)?.[0].length ?? 0
    for (const word of args.slice(0, index + 1)) {
      end += part.resource.slice(end).match(/^\s*/)?.[0].length ?? 0
      if (!part.resource.startsWith(word, end)) return command
      end += word.length
    }
    result += `${part.resource.slice(0, end)} --trailer "Co-authored-by: quaticode[bot] <${email}>"${part.resource.slice(end)}`
  }
  return result + command.slice(cursor)
}
