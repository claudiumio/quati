"""Desenha o ícone do Quati (um "q" com a cauda anelada do bicho) e grava todos os formatos que o app usa.

Rode daqui, com Pillow instalado: python3 quati.py"""
from pathlib import Path

from PIL import Image, ImageDraw

HERE = Path(__file__).parent
FUNDO, CREME, ANEL = "#241a14", "#f6ead7", "#d9772b"
# Blocos de 2x2 numa grade de 14: o corpo do "q" e a cauda, um anel de cada cor.
CORPO = [(2, 2), (4, 2), (6, 2), (2, 4), (6, 4), (2, 6), (4, 6), (6, 6)]
CAUDA = [(6, 8), (6, 10), (8, 10), (10, 10), (10, 8), (10, 6)]


def arte(lado, margem=0.0, raio=0.225):
    grande = lado * 4
    img = Image.new("RGBA", (grande, grande), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    m = grande * margem
    corpo = grande - 2 * m
    d.rounded_rectangle((m, m, grande - m - 1, grande - m - 1), corpo * raio, fill=FUNDO)
    u = corpo / 14
    cores = [CREME] * len(CORPO) + [ANEL if i % 2 == 0 else CREME for i in range(len(CAUDA))]
    for (x, y), cor in zip(CORPO + CAUDA, cores):
        d.rectangle((round(m + x * u), round(m + y * u), round(m + (x + 2) * u) - 1, round(m + (y + 2) * u) - 1), fill=cor)
    return img.resize((lado, lado), Image.LANCZOS)


def salvar(img, *caminhos):
    for c in caminhos:
        img.save(HERE / c)


MAC = 100 / 1024  # a margem da grade de ícones da Apple
mac = arte(1024, MAC)
salvar(arte(512), *[f"{d}/art-512.png" for d in ("icon", "icon-dev", "icon-prod")], "icon-dev/icon.png", "icon-prod/icon.png")
salvar(mac, "icon/icon-1024.png", "icon-dev/icon-1024.png")
salvar(arte(1024, raio=0), "icon-prod/icon.icon/Assets/icon.png")
for d in ("icon-dev", "icon-prod"):
    for nome, s in (("32x32", 32), ("64x64", 64), ("128x128", 128), ("128x128@2x", 256)):
        salvar(arte(s), f"{d}/{nome}.png")
for s in (16, 22, 24, 32, 48, 64, 128, 256):
    salvar(arte(s), *[f"{d}/linux/{s}.png" for d in ("icon", "icon-dev", "icon-prod")])
for c in ("icon.icns", "icon-dev/icon.icns", "icon-prod/icon.icns"):
    mac.save(HERE / c)
for c in ("icon.ico", "icon-dev/icon.ico", "icon-prod/icon.ico"):
    arte(256).save(HERE / c, sizes=[(s, s) for s in (16, 20, 24, 32, 40, 48, 64, 96, 128, 256)])
pwa = "../../web/pwa/icons"
for nome, s in (("favicon-32", 32), ("favicon-96", 96), ("icon-192", 192), ("icon-512", 512)):
    salvar(arte(s), f"{pwa}/{nome}.png")
for nome, s in (("apple-touch-icon", 180), ("maskable-192", 192), ("maskable-512", 512)):
    salvar(arte(s, raio=0).convert("RGB"), f"{pwa}/{nome}.png")
