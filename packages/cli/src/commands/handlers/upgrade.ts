import { log } from "@clack/prompts"
import { Effect } from "effect"
import { Commands } from "../commands"
import { Runtime } from "../../framework/runtime"
import { Updater } from "../../services/updater"

export default Runtime.handler(
  Commands.commands.upgrade,
  Effect.fn("cli.upgrade")(() => Effect.sync(() => log.info(Updater.message))),
)
