// Monta o .deb, o .tar.gz e, em x64, o .AppImage do Quati Code para Linux.
//   bun empacotar-linux.ts APP SERVIDOR SAIDA VERSAO
// APP é o target/<perfil>/quati-desktop, compilado com QUATI_RUNE_EMBED_I18N=1. SERVIDOR é o binário `quati`.
import { $ } from "bun"
import { createHash } from "node:crypto"
import {
  chmodSync,
  copyFileSync,
  createReadStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

const [appArg, servidorArg, saidaArg, versao] = process.argv.slice(2)
if (!appArg || !servidorArg || !saidaArg || !versao) {
  console.error("usage: bun empacotar-linux.ts APP SERVIDOR SAIDA VERSAO")
  process.exit(1)
}
const app = realpathSync(appArg)
const servidor = realpathSync(servidorArg)
mkdirSync(saidaArg, { recursive: true })
const saida = realpathSync(saidaArg)
const aqui = import.meta.dirname
const raiz = path.resolve(aqui, "../../..")
const canal = process.env.QUATI_RUNE_BUILD_CHANNEL ?? "stable"

const canais = {
  stable: {
    id: "io.github.claudiumio.quati",
    pacote: "quati-code",
    aba: "quati",
    nomeApp: "Quati Code",
    icone: "quati",
    ligacao: "quati",
    executavel: "quati-desktop",
  },
  dev: {
    // Nome próprio para o binário gráfico: o .deb dev não pode disputar /usr/bin/quati-desktop com o stable.
    id: "io.github.claudiumio.quati.dev",
    pacote: "quati-dev",
    aba: "quati-dev",
    nomeApp: "Quati Dev",
    icone: "quati-dev",
    ligacao: "quati-dev-cli",
    executavel: "quati-dev",
  },
} as const
const config = canais[canal as keyof typeof canais]
if (!config) {
  console.error(`canal sem pacote Linux: ${canal}`)
  process.exit(1)
}
const { id, pacote, aba, nomeApp, icone, ligacao, executavel } = config

const arquiteturas = {
  x64: { arq: "amd64", nome: "x64" },
  arm64: { arq: "arm64", nome: "arm64" },
} as const
const arquitetura = arquiteturas[process.arch as keyof typeof arquiteturas]
if (!arquitetura) {
  console.error(`sem suporte: ${process.arch}`)
  process.exit(1)
}
const { arq, nome } = arquitetura

const obra = mkdtempSync(path.join(tmpdir(), "quati-linux-"))
let extra: string | undefined
try {
  const usr = path.join(obra, "usr")
  const gui = path.join(usr, "bin", executavel)
  installFile(app, gui, 0o755)
  requireOk(command(["strip", "--strip-unneeded", gui]), "strip")
  requireOk(command([gui, "--version"]), `${executavel} --version`)
  // O servidor fica sem strip: o Bun guarda o programa no fim do arquivo.
  installFile(servidor, path.join(usr, "share", aba, "quati-cli"), 0o755)
  writeFileSync(path.join(usr, "share", aba, "quati-cli.version"), `${versao}\n`)
  symlinkSync(`../share/${aba}/quati-cli`, path.join(usr, "bin", ligacao))

  const icones = path.join(aqui, canal === "stable" ? "../assets/icon-prod" : "../assets/icon-dev")
  for (const tamanho of [16, 22, 24, 32, 48, 64, 128, 256]) {
    installFile(
      path.join(icones, "linux", `${tamanho}.png`),
      path.join(usr, "share/icons/hicolor", `${tamanho}x${tamanho}/apps`, `${icone}.png`),
      0o644,
    )
  }
  installFile(path.join(icones, "art-512.png"), path.join(usr, "share/icons/hicolor/512x512/apps", `${icone}.png`), 0o644)
  installFile(path.join(raiz, "LICENSE"), path.join(usr, "share/doc", aba, "LICENSE"), 0o644)
  installFile(
    path.join(raiz, "THIRD_PARTY_NOTICES.md"),
    path.join(usr, "share/doc", aba, "THIRD_PARTY_NOTICES.md"),
    0o644,
  )
  const avisos = path.join(raiz, "AVISOS-SERVIDOR.txt")
  if (existsSync(avisos)) {
    installFile(avisos, path.join(usr, "share/doc", aba, "AVISOS-SERVIDOR.txt"), 0o644)
  }
  const aplicacoes = path.join(usr, "share/applications")
  mkdirSync(aplicacoes, { recursive: true })
  writeFileSync(
    path.join(aplicacoes, `${id}.desktop`),
    `[Desktop Entry]
Type=Application
Name=${nomeApp}
Comment=Agente de código brasileiro e de código aberto
Exec=${executavel} %u
Icon=${icone}
StartupWMClass=${id}
Categories=Development;
Terminal=false
MimeType=x-scheme-handler/quati;
`,
  )
  const base = path.join(saida, `${pacote}-${versao}-linux-${nome}`)
  if (canal === "stable") {
    requireOk(
      command([
        "tar",
        "-C",
        obra,
        "--owner=0",
        "--group=0",
        "--transform",
        `s,^usr,${pacote}-${versao},`,
        "-czf",
        `${base}.tar.gz`,
        "usr",
      ]),
      "tar",
    )
  }

  if (nome === "x64") {
    extra = mkdtempSync(path.join(tmpdir(), "quati-linux-extra-"))
    await baixar(
      extra,
      "appimagetool",
      "https://github.com/AppImage/appimagetool/releases/download/1.9.0/appimagetool-x86_64.AppImage",
      "46fdd785094c7f6e545b61afcfb0f3d98d8eab243f644b4b17698c01d06083d1",
    )
    await baixar(
      extra,
      "runtime",
      "https://github.com/AppImage/type2-runtime/releases/download/20251108/runtime-x86_64",
      "2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d",
    )
    chmodSync(path.join(extra, "appimagetool"), 0o755)
    mkdirSync(path.join(extra, "AppDir"))
    requireOk(command(["cp", "-a", usr, path.join(extra, "AppDir/usr")]), "cp -a")
    symlinkSync(`usr/bin/${executavel}`, path.join(extra, "AppDir/AppRun"))
    copyFileSync(path.join(aplicacoes, `${id}.desktop`), path.join(extra, "AppDir", `${id}.desktop`))
    copyFileSync(
      path.join(usr, "share/icons/hicolor/256x256/apps", `${icone}.png`),
      path.join(extra, "AppDir", `${icone}.png`),
    )
    requireOk(
      command(
        [
          path.join(extra, "appimagetool"),
          "--appimage-extract-and-run",
          "--no-appstream",
          "--runtime-file",
          path.join(extra, "runtime"),
          path.join(extra, "AppDir"),
          `${base}.AppImage`,
        ],
        { ARCH: "x86_64" },
      ),
      "appimagetool",
    )
  }

  if (canal === "stable") {
    const debian = path.join(obra, "DEBIAN")
    mkdirSync(debian)
    writeFileSync(
      path.join(debian, "control"),
      `Package: ${pacote}
Version: ${versao.replaceAll("-", "~")}
Architecture: ${arq}
Maintainer: Claudio <275856367+claudiumio@users.noreply.github.com>
Depends: libc6, libgcc-s1, libasound2t64 | libasound2, libfontconfig1, libxkbcommon0, libwayland-client0, libx11-6, libdbus-1-3
Recommends: git
Section: devel
Homepage: https://github.com/claudiumio/quati
Description: ${nomeApp}, agente de código brasileiro e de código aberto
 Lê o seu projeto, faz as mudanças, roda os comandos que você permitir e
 mostra tudo o que fez.
`,
    )
    const deb = `${base}.deb`
    requireOk(command(["dpkg-deb", "-Zxz", "-z6", "--root-owner-group", "--build", obra, deb]), "dpkg-deb")
    const fora = (await $`dpkg-deb --fsys-tarfile ${deb} | tar -t | grep -vE '^\./(usr/.*)?$' || true`.text()).trim()
    if (fora) {
      console.error(`o .deb instalaria fora de /usr: ${fora}`)
      process.exit(1)
    }
  }
  requireOk(command(["ls", "-la", saida]), "ls")
} finally {
  rmSync(obra, { recursive: true, force: true })
  if (extra) rmSync(extra, { recursive: true, force: true })
}

async function baixar(dir: string, nome: string, url: string, esperado: string) {
  const destino = path.join(dir, nome)
  requireOk(command(["curl", "-fsSL", "--retry", "3", "-o", destino, url]), `curl ${nome}`)
  const obtido = await hashFile(destino)
  if (obtido !== esperado) throw new Error(`${nome}: sha256 ${obtido} != ${esperado}`)
}

function installFile(src: string, dest: string, mode: number) {
  mkdirSync(path.dirname(dest), { recursive: true })
  copyFileSync(src, dest)
  chmodSync(dest, mode)
}

function command(args: string[], env: Record<string, string> = {}) {
  return Bun.spawnSync({
    cmd: args,
    stdout: "inherit",
    stderr: "inherit",
    env: { ...process.env, ...env },
  })
}

function requireOk(result: ReturnType<typeof command>, label: string) {
  if (result.exitCode !== 0) throw new Error(`${label} failed with exit code ${result.exitCode}`)
  return result
}

function hashFile(file: string) {
  return new Promise<string>((resolve, reject) => {
    const hash = createHash("sha256")
    createReadStream(file)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", reject)
      .on("end", () => resolve(hash.digest("hex")))
  })
}
