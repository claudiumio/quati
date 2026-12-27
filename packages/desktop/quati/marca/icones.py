"""Regenera os ícones com o mascote do app: python3 quati/marca/icones.py (Pillow)."""
import json
import re
from pathlib import Path

from PIL import Image, ImageDraw

raiz = Path(__file__).resolve().parents[2]
assets = raiz / "apps/desktop/assets"
web = raiz / "apps/web/pwa/icons"

# Cada trecho gerado por tira() em marca.py representa uma linha de pixels.
fonte = (raiz / "crates/quati-ui/src/quati/desenhos.rs").read_text()
parado = fonte.split("const PARADO:", 1)[1].split("=", 1)[1].lstrip()
camadas, _ = json.JSONDecoder().raw_decode(parado[1:].lstrip())
quati = Image.new("RGBA", (26, 18))
for camada, cor in zip(camadas[:2], ("#FFFFFF", "#8B95B5"), strict=True):
    for x, y, largura in re.findall(r"M(\d+) (\d+)h(\d+)v1h-\d+z", camada):
        quati.paste(cor, (int(x), int(y), int(x) + int(largura), int(y) + 1))
# Nos ícones o rabo se curva sobre as costas. As lacunas separam os três anéis.
rabo = ImageDraw.Draw(quati)
for x, y in [(2, 8), (2, 7), (1, 4), (2, 3), (5, 2), (6, 2)]:
    rabo.rectangle((x, y, x + 1, y + 1), "#9176FF")


def icone(n, grade=26.5, arredondado=True):
    lado = 256 if n < 64 else n
    fundo = Image.new("RGBA", (lado, lado), "#0E0F13")
    if arredondado:
        mascara = Image.new("L", (lado, lado))
        ImageDraw.Draw(mascara).rounded_rectangle((0, 0, lado - 1, lado - 1), lado / 4.5, 255)
        fundo.putalpha(mascara)
    escala = lado / grade
    tamanho = tuple(round(t * escala) for t in quati.size)
    # Centro óptico na altura do tronco, compensando o peso à esquerda do focinho.
    origem = (round(lado / 2 - 12.5 * escala), round(lado / 2 - 11.5 * escala))
    fundo.alpha_composite(quati.resize(tamanho, Image.Resampling.NEAREST), origem)
    return fundo.resize((n, n), Image.Resampling.LANCZOS)


mac = Image.new("RGBA", (1024, 1024))
mac.alpha_composite(icone(824), (100, 100))
for pasta in ("icon", "icon-dev", "icon-prod"):
    destino = assets / pasta
    icone(512).save(destino / "art-512.png")
    for n in (16, 22, 24, 32, 48, 64, 128, 256):
        icone(n).save(destino / f"linux/{n}.png")
    if pasta != "icon-prod":
        mac.save(destino / "icon-1024.png")
    if pasta != "icon":
        icone(512).save(destino / "icon.png")
        for n in (32, 64, 128, 256):
            icone(n).save(destino / ("128x128@2x.png" if n == 256 else f"{n}x{n}.png"))
    pacote = assets if pasta == "icon" else destino
    mac.save(pacote / "icon.icns")
    icone(256).save(pacote / "icon.ico", sizes=[(n, n) for n in (16, 24, 32, 48, 64, 128, 256)])

icone(1024, arredondado=False).convert("RGB").save(assets / "icon-prod/icon.icon/Assets/icon.png")
for nome, n in (("favicon-32", 32), ("favicon-96", 96), ("icon-192", 192), ("icon-512", 512)):
    icone(n).save(web / f"{nome}.png")
for nome, n in (("apple-touch-icon", 180), ("maskable-192", 192), ("maskable-512", 512)):
    # A zona segura dos ícones maskable é um círculo de 80% do lado.
    icone(n, 36 if nome.startswith("maskable") else 26.5, False).convert("RGB").save(web / f"{nome}.png")
# O GitHub já encolhe a logo do app dentro do círculo, então ela vai quase sem margem.
icone(870, 26, False).convert("RGB").save(raiz.parents[1] / ".github/assets/quaticode-avatar.png")
