# Aparência do .dmg, lida pelo dmgbuild em empacotar-mac.ts.
import os.path

import dmgbuild.core

# O Finder do macOS 15 não acha a imagem de fundo pelo marcador que o dmgbuild 1.6.5 grava. Sem ele, usa o alias e acha.
dmgbuild.core.Bookmark.for_file = lambda _: None

app = defines["app"]  # noqa: F821
aqui = defines["aqui"]  # noqa: F821

format = "ULMO"
files = [app]
symlinks = {"Applications": "/Applications"}
icon = os.path.join(app, "Contents/Resources/icon.icns")
background = os.path.join(aqui, "fundo.png")
window_rect = ((200, 160), (640, 400))
icon_size = 112
text_size = 13
icon_locations = {os.path.basename(app): (150, 195), "Applications": (490, 195)}
