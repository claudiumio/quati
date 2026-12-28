// Assina o app de Mac e monta o .dmg.
//   bun empacotar-mac.ts "Quati Code.app" SAIDA NOME [ROTULO]
//
// Sem os segredos abaixo, a assinatura é local (ad hoc) e o macOS avisa na primeira abertura. Com eles, o app sai com a
// assinatura Developer ID, e o .dmg, reconhecido pela Apple:
//   MAC_CERTIFICADO        o .p12 do certificado "Developer ID Application", em base64
//   MAC_CERTIFICADO_SENHA  a senha do .p12
//   APPLE_ID, APPLE_TIME, APPLE_SENHA  a conta, o Team ID e uma senha de app dela, para o reconhecimento (notarização)
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

const [appArg, saidaArg, nome, rotuloArg] = process.argv.slice(2)
if (!appArg || !saidaArg || !nome) {
  console.error('usage: bun empacotar-mac.ts "Quati Code.app" SAIDA NOME [ROTULO]')
  process.exit(1)
}
const app = path.resolve(appArg)
const rotulo = rotuloArg ?? path.basename(appArg, ".app")
mkdirSync(saidaArg, { recursive: true })
const dmg = path.join(realpathSync(saidaArg), `${nome}.dmg`)
const aqui = path.resolve(import.meta.dirname, "..")
const direitos = path.resolve(aqui, "../browser-engine/entitlements.plist")

let identidade = "-"
let tempo = "--timestamp=none"
let obra: string | undefined
let chaveiro: string | undefined
let antes: string[] | undefined
try {
  const certificado = process.env.MAC_CERTIFICADO
  if (certificado) {
    obra = mkdtempSync(path.join(tmpdir(), "quati-mac-"))
    chaveiro = path.join(obra, "quati.keychain-db")
    const senha = crypto.randomUUID()
    antes = (await output(["security", "list-keychains", "-d", "user"]))
      .split(/\r?\n/)
      .map((line) => line.trim().replace(/^"(.*)"$/, "$1"))
      .filter(Boolean)
    writeFileSync(path.join(obra, "c.p12"), Buffer.from(certificado, "base64"))
    requireOk(command(["security", "create-keychain", "-p", senha, chaveiro]), "security create-keychain")
    requireOk(command(["security", "unlock-keychain", "-p", senha, chaveiro]), "security unlock-keychain")
    requireOk(
      command([
        "security",
        "import",
        path.join(obra, "c.p12"),
        "-k",
        chaveiro,
        "-P",
        process.env.MAC_CERTIFICADO_SENHA ?? "",
        "-T",
        "/usr/bin/codesign",
      ]),
      "security import",
    )
    requireOk(
      command([
        "security",
        "set-key-partition-list",
        "-S",
        "apple-tool:,apple:",
        "-s",
        "-k",
        senha,
        chaveiro,
      ]),
      "security set-key-partition-list",
    )
    requireOk(command(["security", "list-keychains", "-d", "user", "-s", chaveiro, ...antes]), "security list-keychains")
    const identidades = await output(["security", "find-identity", "-p", "codesigning", chaveiro])
    identidade =
      identidades
        .split(/\r?\n/)
        .find((line) => /1\)/.test(line))
        ?.trim()
        .split(/\s+/)[1] ?? ""
    tempo = "--timestamp"
  }

  const assinar = (...args: string[]) =>
    requireOk(
      command(["codesign", "--force", "--options", "runtime", tempo, "--sign", identidade, ...args]),
      "codesign",
    )
  const bibliotecas = await output(["find", path.join(app, "Contents"), "-path", "*/Frameworks/*", "-type", "f"])
  for (const biblioteca of bibliotecas.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)) {
    assinar(biblioteca)
  }
  assinar("--entitlements", direitos, path.join(app, "Contents/Resources/quati-cli"))
  assinar("--entitlements", direitos, app)
  requireOk(command(["codesign", "--verify", "--deep", "--strict", app]), "codesign verify")

  requireOk(
    command([
      "pipx",
      "run",
      "--spec",
      "dmgbuild==1.6.5",
      "dmgbuild",
      "-s",
      path.join(aqui, "instalador/dmg.py"),
      "-D",
      `app=${app}`,
      "-D",
      `aqui=${path.join(aqui, "instalador")}`,
      rotulo,
      dmg,
    ]),
    "dmgbuild",
  )
  if (identidade !== "-") assinar(dmg)
  if (process.env.APPLE_ID && identidade !== "-") {
    requireOk(
      command([
        "xcrun",
        "notarytool",
        "submit",
        dmg,
        "--apple-id",
        process.env.APPLE_ID,
        "--team-id",
        process.env.APPLE_TIME ?? "",
        "--password",
        process.env.APPLE_SENHA ?? "",
        "--wait",
      ]),
      "notarytool",
    )
    requireOk(command(["xcrun", "stapler", "staple", dmg]), "stapler")
  }
  requireOk(command(["hdiutil", "verify", "-quiet", dmg]), "hdiutil verify")
  requireOk(command(["ls", "-la", dmg]), "ls")
} finally {
  if (antes && chaveiro) {
    command(["security", "list-keychains", "-d", "user", "-s", ...antes])
    command(["security", "delete-keychain", chaveiro])
  }
  if (obra && existsSync(obra)) rmSync(obra, { recursive: true, force: true })
}

function command(args: string[]) {
  return Bun.spawnSync({ cmd: args, stdout: "inherit", stderr: "inherit" })
}

function output(args: string[]) {
  const result = Bun.spawnSync({ cmd: args, stdout: "pipe", stderr: "pipe" })
  requireOk(result, args.join(" "))
  return result.stdout.toString()
}

function requireOk(result: ReturnType<typeof command>, label: string) {
  if (result.exitCode !== 0) throw new Error(`${label} failed with exit code ${result.exitCode}`)
  return result
}
