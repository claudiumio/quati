#!/usr/bin/env python3
"""Traz o logo, o mascote e o rabo finais para o app: gera crates/quati-ui/src/quati/desenhos.rs e
todos os ícones do app.   uso: marca.py <pasta quati-logo>   (precisa de Pillow)"""
import json
import re
import shutil
import sys
from pathlib import Path

from PIL import Image

L = Path(sys.argv[1])
R = Path(__file__).resolve().parents[2]


def caminhos(arq):
    s = (L / "final/svg" / arq).read_text()
    return [float(v) for v in re.search(r'viewBox="([^"]+)"', s)[1].split()], re.findall(r' d="([^"]+)"', s)


def leva(d, k, ox, oy):
    fm = lambda v: ("%.3f" % v).rstrip("0").rstrip(".")
    out = []
    for cmd, args in re.findall(r"([MLHVCQZ])([^MLHVCQZ]*)", d):
        n = [float(x) for x in re.findall(r"-?\d*\.?\d+", args)]
        if cmd == "H":
            r = [fm(v * k + ox) for v in n]
        elif cmd == "V":
            r = [fm(v * k + oy) for v in n]
        else:
            r = [fm(v * k + (ox if i % 2 == 0 else oy)) for i, v in enumerate(n)]
        out.append(cmd + " ".join(r))
    return "".join(out)


def caixa(arq, w, h):
    (x, y, vw, vh), ps = caminhos(arq)
    k = min(w / vw, h / vh)
    return [leva(p, k, (w - vw * k) / 2 - x * k, (h - vh * k) / 2 - y * k) for p in ps], vw * k


def fatias(d):
    return [p + "Z" for p in d.split("Z") if p]


def pecas(d):
    """Cada contorno com os furos dele. O Rune apaga a letra cujos contornos se cruzam, como o t."""
    def area(p):
        n = [float(v) for v in re.findall(r"-?\d*\.?\d+", re.sub(r"([HV])([^A-Z]*)", "", p))]
        return min(n[::2]), min(n[1::2]), max(n[::2]), max(n[1::2])
    fora = []
    for p in sorted(fatias(d), key=lambda p: (area(p)[0] - area(p)[2]) * (area(p)[3] - area(p)[1])):
        a = area(p)
        dono = next((f for f in fora if f[0][0] < a[0] and f[0][1] < a[1] and f[0][2] > a[2] and f[0][3] > a[3]), None)
        if dono:
            dono[1] += p
        else:
            fora.append([a, p])
    return [p for _, p in fora]


def tira(quadro, letra):
    """Os pixels de uma cor, linha a linha, num caminho só."""
    return "".join(f"M{m.start()} {y}h{len(m[0])}v1h-{len(m[0])}z" for y, l in enumerate(quadro) for m in re.finditer(letra + "+", l))


def separa(arq):
    """O nome na caixa de 234 por 42: a largura do desenho, o q com as letras e as fatias do rabo."""
    ps, larg = caixa(arq, 234, 42)
    rabo = next(i for i, p in enumerate(ps) if "Q" not in p and "C" not in p)
    return larg, [x for i, p in enumerate(ps) if i != rabo for x in pecas(p)], fatias(ps[rabo])


largura, corpo, aneis = separa("quati-code-cor-atual.svg")
largura_peq, corpo_peq, aneis_peq = separa("quati-code-pequeno-cor-atual.svg")
sim, _ = caixa("quati-simbolo-cor-atual.svg", 24, 24)
peq, _ = caixa("quati-simbolo-pequeno-cor-atual.svg", 24, 24)
lista = lambda a: "[\n" + "".join(f'    "{p}",\n' for p in a) + "]"
s = "//! Gerado por quati/marca/marca.py a partir dos arquivos finais do logo. Não edite.\n\n"
s += f"/// Quanto da caixa do nome o desenho ocupa, centrado.\npub const LARGURA: f32 = {largura:.3f};\npub const LARGURA_PEQUENA: f32 = {largura_peq:.3f};\n"
for doc, n, a in (("O q e as letras.", "CORPO", corpo), ("As fatias do rabo no nome, da raiz à ponta.", "ANEIS", aneis),
                  ("O nome para menos de 160 pontos de largura.", "CORPO_PEQUENO", corpo_peq), ("O rabo dele.", "ANEIS_PEQUENOS", aneis_peq),
                  ("O símbolo: o q e as fatias.", "SIMBOLO", [sim[0], *fatias("".join(sim[1:]))]), ("O símbolo para até 48 pontos.", "SIMBOLO_PEQUENO", [peq[0], *fatias("".join(peq[1:]))])):
    s += f"/// {doc}\npub const {n}: [&str; {len(a)}] = {lista(a)};\n"
m = json.loads((L / "mascote/quati.json").read_text())["animacoes"]
s += "/// Os quadros do mascote numa grade de 26 por 18: corpo, sombra e rabo de cada um.\n"
for n, a in m.items():
    q = a["desenho"]
    s += f"pub const {n.upper()}: [[&str; 3]; {len(q)}] = [\n" + "".join("    [" + ", ".join(f'"{tira(f, c)}"' for c in "bsr") + "],\n" for f in q) + "];\n"
r = json.loads((L / "mascote/rabo/rabo.json").read_text())
s += "/// Os anéis do rabo deitado numa grade de 44 por 12: x, y, largura e altura.\n"
s += f'pub const RABO: [[u8; 4]; {len(r["aneis"])}] = [' + ", ".join(f'[{a["x"]}, {a["y"]}, {a["largura"]}, {a["altura"]}]' for a in r["aneis"]) + "];\n"
s += "/// O balanço de cada nível: amplitude e segundos por quadro.\n"
s += f'pub const BALANCO: [(f32, f32); {len(r["niveis"])}] = [' + ", ".join(f'({a["amplitude"]:.1f}, {a["ms_por_quadro"]/1000:.3f})' for a in r["niveis"]) + "];\n"
(R / "crates/quati-ui/src/quati/desenhos.rs").write_text(s)

png = L / "final/app/png"


def lado(n):
    exato = png / f"{n}x{n}.png"
    if exato.exists():
        return Image.open(exato).convert("RGBA")
    maior = min(t for t in (48, 64, 96, 128, 192, 256, 512, 1024) if t > n)
    return Image.open(png / f"{maior}x{maior}.png").convert("RGBA").resize((n, n), Image.LANCZOS)


def quadrado(n):
    return Image.open(png / "quadrado-1024.png").convert("RGB").resize((n, n), Image.LANCZOS)


A, W = R / "apps/desktop/assets", R / "apps/web/pwa/icons"
for d in ("icon", "icon-dev", "icon-prod"):
    lado(512).save(A / d / "art-512.png")
    for n in (16, 22, 24, 32, 48, 64, 128, 256):
        lado(n).save(A / d / f"linux/{n}.png")
for d in ("icon-dev", "icon-prod"):
    lado(512).save(A / d / "icon.png")
    for nome_, n in (("32x32", 32), ("64x64", 64), ("128x128", 128), ("128x128@2x", 256)):
        lado(n).save(A / d / f"{nome_}.png")
for d in ("icon", "icon-dev"):
    shutil.copyfile(L / "final/app/mac/quati.iconset/icon_512x512@2x.png", A / d / "icon-1024.png")
quadrado(1024).save(A / "icon-prod/icon.icon/Assets/icon.png")
for d in ("", "icon-dev/", "icon-prod/"):
    shutil.copyfile(L / "final/app/mac/quati.icns", A / f"{d}icon.icns")
    shutil.copyfile(L / "final/app/quati.ico", A / f"{d}icon.ico")
for n, t in (("favicon-32", 32), ("favicon-96", 96), ("icon-192", 192), ("icon-512", 512)):
    lado(t).save(W / f"{n}.png")
for n, t in (("apple-touch-icon", 180), ("maskable-192", 192), ("maskable-512", 512)):
    quadrado(t).save(W / f"{n}.png")
