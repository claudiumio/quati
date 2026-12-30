#!/usr/bin/env python3
"""Os ícones do Quati, desenhados do zero a partir do logo, no lugar dos do quati.

A gramática vem do "q" com rabo em anéis:
  1. caixa: três cantos redondos e o de baixo à direita reto, onde o "q" desce;
  2. bojo: o que é redondo é círculo perfeito;
  3. rabo: a ponta solta de uma haste termina num anel separado;
  4. traço de 1,5 numa grade de 16, com as pontas cortadas retas.

uso: icones.py <rune>/themes/opencode/src/icons.rs   (reescreve os desenhos, com os mesmos nomes)
     icones.py --avulsos <packages/desktop>           (os que o quati escreve dentro do código)
"""
import pathlib
import re
import sys


def q(x0, y0, x1, y1, r=3.0):
    return f"M{x0+r} {y0}H{x1-r}A{r} {r} 0 0 1 {x1} {y0+r}V{y1}H{x0+r}A{r} {r} 0 0 1 {x0} {y1-r}V{y0+r}A{r} {r} 0 0 1 {x0+r} {y0}Z"


def c(x, y, r):
    return f"M{x-r} {y}A{r} {r} 0 1 1 {x+r} {y}A{r} {r} 0 1 1 {x-r} {y}Z"


def t(*d, w=1.5, extra=""):
    return f'<path d="{"".join(d)}" stroke="currentColor" stroke-width="{w}"{extra}/>'


def f(*d, o=None):
    return f'<path d="{"".join(d)}" fill="currentColor"' + (f' fill-opacity="{o}"' if o else "") + "/>"


def gira(g, b):
    return f'<g transform="rotate({g} 8 8)">{b}</g>'


CAIXA = q(1.75, 2.25, 14.25, 13.75)
QUADRO = q(2.25, 2.25, 13.75, 13.75)
BALAO = q(2.25, 2.25, 13.75, 13.75, 5.5)
RODA = c(8, 8, 6.25)
PASTA = "M4.25 2.75H6.25L8 4.75H11.75A2.5 2.5 0 0 1 14.25 7.25V13.25H4.25A2.5 2.5 0 0 1 1.75 10.75V5.25A2.5 2.5 0 0 1 4.25 2.75Z"
ARQUIVO = "M5.25 1.75H9.25L13.25 5.75V14.25H5.75A3 3 0 0 1 2.75 11.25V4.25A2.5 2.5 0 0 1 5.25 1.75Z"
LUPA = c(6.75, 6.75, 4.5) + "M10.1 10.1L11.6 11.6M12.65 12.65L14.2 14.2"
SETA = "M8 14V12.4M8 10.9V3.25M3.75 7.25L8 3L12.25 7.25"
SETINHA = "M8 12.75V11.5M8 10.1V4.25M4.75 7.25L8 4L11.25 7.25"
DIAGONAL = "M5.75 3.75H12.25V10.25M12 4L6.9 9.1M5.85 10.15L4 12"
DIVISA = "M4.25 6.25L8 10L11.75 6.25"
CERTO = "M2.75 8.5L6.25 12L13.25 4.5"
XIS = "M4 4L12 12M12 4L4 12"
ENGRENAGEM = "M6.44 3.36L6.63 1.54L9.37 1.54L9.56 3.36L11.24 4.32L12.90 3.58L14.28 5.96L12.80 7.03L12.80 8.97L14.28 10.04L12.90 12.42L11.24 11.68L9.56 12.64L9.37 14.46L6.63 14.46L6.44 12.64L4.76 11.68L3.10 12.42L1.72 10.04L3.20 8.97L3.20 7.03L1.72 5.96L3.10 3.58L4.76 4.32Z"
CADERNO = "M4.5 5.75L7 8.25L4.5 10.75M8.5 10.75H11.5"
GLOBO = RODA + "M1.75 8H14.25M8 1.75C10 3.5 10.75 5.6 10.75 8S10 12.5 8 14.25C6 12.5 5.25 10.4 5.25 8S6 3.5 8 1.75Z"
ALERTA = "M8 2.25L14.5 13.5H1.5Z"
LAPIS = "M12 1.75L14.25 4L8.5 9.75H6.25V7.5Z"
ESCREVER = "M8 2.75H5.25A3 3 0 0 0 2.25 5.75V10.75A3 3 0 0 0 5.25 13.75H13.25V8.5"
VOLTA = "M6 3L2.75 6.25L6 9.5M2.75 6.25H10A3.5 3.5 0 0 1 10 13.25H9M7.5 13.25H6"
LIXO = "M2.25 4.25H13.75M6 4.25V2.25H10V4.25M3.75 4.25V11.25A2.5 2.5 0 0 0 6.25 13.75H12.25V4.25M6.75 7V11M9.25 7V11"
BOTOES = "M1.75 4.75H6.75" + c(9, 4.75, 2.25) + "M11.25 4.75H14.25M1.75 11.25H4.75" + c(7, 11.25, 2.25) + "M9.25 11.25H11M12.5 11.25H14.25"
FORA = "M9.5 2.25H13.75V6.5M13.5 2.5L8 8M6.75 2.75H5.25A3 3 0 0 0 2.25 5.75V10.75A3 3 0 0 0 5.25 13.75H13.25V9.25"
CABO = "M8 9.75V8.25M8 6.75V2.25M4.75 5.5L8 2.25L11.25 5.5"
BANDEJA = "M2.25 9.75V10.75A3 3 0 0 0 5.25 13.75H13.75V9.75"
PONTO = lambda x, y, l=1.75: f"M{x-l/2} {y-l/2}H{x+l/2}V{y+l/2}H{x-l/2}Z"
PERGUNTA = "M5.9 6.4A2.1 2.1 0 1 1 9.1 8.1C8.3 8.6 8 8.9 8 9.6"
TRABALHO = "M3.25 1.75V9.5A3 3 0 0 0 6.25 12.5H8.75M3.25 5.25H8.75" + c(11.5, 5.25, 2) + c(11.5, 12.25, 2)
RAMO = c(4.25, 3.75, 2) + c(4.25, 12.25, 2) + c(11.75, 3.75, 2) + "M4.25 5.75V10.25M11.75 5.75A3.25 3.25 0 0 1 8.5 9H4.25"
OLHO = "M1.5 8C3 5.2 5.2 3.75 8 3.75S13 5.2 14.5 8C13 10.8 10.8 12.25 8 12.25S3 10.8 1.5 8Z"
RABO = "M3.3 12.7A6.25 6.25 0 0 1 1.95 10.5M1.75 8.75A6.25 6.25 0 0 1 3 4.25M4.1 3.1A6.25 6.25 0 0 1 8.4 1.8M10 2.1A6.25 6.25 0 0 1 14.2 7.4M14.25 9A6.25 6.25 0 0 1 9 14.2"
CORACAO = c(8, 8, 2.25)
ONDA = "M2.25 6.5V9.5M5.1 4V12M8 2V6.75M8 8.25V14M10.9 4.75V11.25M13.75 6.75V9.25"
OITO = "M5.4 1.75H10.6L14.25 5.4V10.6L10.6 14.25H5.4L1.75 10.6V5.4Z"
CHIP = q(3.75, 3.75, 12.25, 12.25, 2.5) + "M6 1.25V3.5M10 1.25V3.5M6 12.5V14.75M10 12.5V14.75M1.25 6H3.5M1.25 10H3.5M12.5 6H14.75M12.5 10H14.75"
FAISCA = "M8 1.75C8.6 5.6 10.4 7.4 14.25 8C10.4 8.6 8.6 10.4 8 14.25C7.4 10.4 5.6 8.6 1.75 8C5.6 7.4 7.4 5.6 8 1.75Z"
LIVRO = "M8 4.25C6.5 3 4.5 2.75 1.75 2.75V12.25C4.5 12.25 6.5 12.5 8 13.75C9.5 12.5 11.5 12.25 14.25 12.25V2.75C11.5 2.75 9.5 3 8 4.25ZM8 4.25V9.5M8 11V12.5"
CURSOR = "M7.25 7.25L14 9.5L11 11L9.5 14Z"
PAGINA = "M14.25 6V5.25A3 3 0 0 0 11.25 2.25H4.75A3 3 0 0 0 1.75 5.25V10.75A3 3 0 0 0 4.75 13.75H6.5"

D = {
    "align-right": t("M2 8H3.5M5 8H10.25M7 4.25L10.75 8L7 11.75M13.75 2.75V13.25"),
    "arrow-up": t(SETA), "arrow-left": gira(270, t(SETA)), "arrow-right": gira(90, t(SETA)),
    "archive": t("M1.75 2.75H14.25V5.75H1.75ZM2.75 5.75V10.25A3 3 0 0 0 5.75 13.25H13.25V5.75M6.25 8.75H9.75"),
    "prompt": t(BALAO, "M5.5 8H10.5"),
    "brain": t(RABO, CORACAO),
    "fork": t("M8 14V12.5M8 11V8.5L3 3.5M8 8.5L13 3.5M2.75 7V3.25H6.5M9.5 3.25H13.25V7"),
    "workspace-isolated": t(QUADRO) + f(q(5.5, 5.5, 10.5, 10.5, 1.5)),
    "bullet-list": t("M8.25 4.25H14.25M8.25 11.75H14.25", q(1.75, 2.25, 5.75, 6.25, 1.25), q(1.75, 9.75, 5.75, 13.75, 1.25)),
    "chevron-down": t(DIVISA), "chevron-left": gira(90, t(DIVISA)), "chevron-right": gira(270, t(DIVISA)),
    "chevron-grabber-vertical": t("M4.75 6L8 2.75L11.25 6M4.75 10L8 13.25L11.25 10"),
    "chevron-double-right": t("M3.75 4.25L7.5 8L3.75 11.75M8.5 4.25L12.25 8L8.5 11.75"),
    "circle-x": f('M8 1.25A6.75 6.75 0 1 0 8 14.75A6.75 6.75 0 1 0 8 1.25ZM5.9 4.85L8 6.95L10.1 4.85L11.15 5.9L9.05 8L11.15 10.1L10.1 11.15L8 9.05L5.9 11.15L4.85 10.1L6.95 8L4.85 5.9Z').replace("/>", ' fill-rule="evenodd"/>'),
    "close": t(XIS),
    "checklist": t("M1.75 4.5L3.5 6.25L6.5 2.75M1.75 11.5L3.5 13.25L6.5 9.75M8.75 4.5H14.25M8.75 11.5H11M12.5 11.5H14.25"),
    "terminal": t(CAIXA, CADERNO),
    "terminal-active": f(CAIXA, o=.16) + t(CAIXA, CADERNO),
    "review": t("M8 2.5V9M4.75 5.75H11.25M4.75 12.75H11.25"),
    "review-active": f(QUADRO, o=.16) + t(QUADRO, "M8 4.25V8.75M5.75 6.5H10.25M5.75 11H10.25"),
    "expand": t("M5 4.75L8 1.75L11 4.75M5 11.25L8 14.25L11 11.25M1.75 8H14.25"),
    "collapse": t("M5 1.75L8 4.75L11 1.75M5 14.25L8 11.25L11 14.25M1.75 8H14.25"),
    "code": t("M5 4L1.5 8L5 12M11 4L14.5 8L11 12M9.6 2.5L8.75 5.9M8.35 7.4L6.75 13.5"),
    "code-lines": t("M1.75 3.75H8.5M10.5 3.75H14.25M1.75 8H4.5M6.5 8H14.25M1.75 12.25H7.5M9.5 12.25H12"),
    "circle-ban-sign": t(RODA, "M3.6 12.4L12.4 3.6"),
    "edit-small-2": t(ESCREVER, LAPIS),
    "eye": t(OLHO) + f(c(8, 8, 2)),
    "enter": t("M13.25 2.75V6.25A3 3 0 0 1 10.25 9.25H3M6.25 5.75L2.75 9.25L6.25 12.75"),
    "folder": t(PASTA),
    "file-tree-active": f(PASTA, o=.16) + t(PASTA),
    "magnifying-glass": t(LUPA),
    "plus": t("M8 2.75V13.25M2.75 8H13.25"),
    "new-session": t(BALAO, "M8 5.25V10.75M5.25 8H10.75"),
    "new-session-active": f(BALAO, o=.16) + t(BALAO, "M8 5.25V10.75M5.25 8H10.75"),
    "pencil-line": t("M10.75 2.25L13.75 5.25L5.75 13.25H2.75V10.25ZM9 13.25H11M12.5 13.25H14.25"),
    "mcp": t("M5.25 1.75V5M10.75 1.75V5M2.75 5.25H13.25V6.5A5.25 5.25 0 0 1 2.75 6.5ZM8 11.75V12.75M8 14.1V15.25"),
    "glasses": t(c(4, 9.25, 2.5), c(12, 9.25, 2.5), "M6.5 9A1.5 1.5 0 0 1 9.5 9M1.5 9V5.25M14.5 9V5.25"),
    "magnifying-glass-menu": t("M1.75 3.75H5M1.75 8H4M1.75 12.25H5", c(9.5, 7.25, 3.25), "M11.9 9.65L12.9 10.65M13.8 11.55L14.75 12.5"),
    "task": t("M8 1.75V14.25M5.25 3.25H5A2.75 2.75 0 0 0 2.25 6V10A2.75 2.75 0 0 0 5 12.75H5.25M10.75 3.25H11A2.75 2.75 0 0 1 13.75 6V12.75H10.75"),
    "stop": f(q(3.5, 3.5, 12.5, 12.5, 2.75)),
    "status": t(CAIXA, "M1.75 8H14.25M4.5 5.25H7M4.5 10.75H7"),
    "status-active": f(CAIXA, o=.16) + t(CAIXA, "M1.75 8H14.25M4.5 5.25H7M4.5 10.75H7"),
    "sidebar": t(CAIXA, "M6 2.25V13.75"),
    "sidebar-active": f("M4.75 2.25H6V13.75H4.75A3 3 0 0 1 1.75 10.75V5.25A3 3 0 0 1 4.75 2.25Z", o=.28) + t(CAIXA, "M6 2.25V13.75"),
    "layout-left": t(CAIXA, "M6 2.25V13.75"),
    "layout-left-partial": f("M4.75 2.25H6V13.75H4.75A3 3 0 0 1 1.75 10.75V5.25A3 3 0 0 1 4.75 2.25Z", o=.28) + t(CAIXA, "M6 2.25V13.75"),
    "layout-left-full": f("M4.75 2.25H6V13.75H4.75A3 3 0 0 1 1.75 10.75V5.25A3 3 0 0 1 4.75 2.25Z") + t(CAIXA, "M6 2.25V13.75"),
    "layout-right": t(CAIXA, "M10 2.25V13.75"),
    "layout-right-partial": f("M10 2.25H11.25A3 3 0 0 1 14.25 5.25V13.75H10Z", o=.28) + t(CAIXA, "M10 2.25V13.75"),
    "layout-right-full": f("M10 2.25H11.25A3 3 0 0 1 14.25 5.25V13.75H10Z") + t(CAIXA, "M10 2.25V13.75"),
    "layout-bottom": t(CAIXA, "M1.75 9.5H14.25"),
    "layout-bottom-partial": f("M1.75 9.5H14.25V13.75H4.75A3 3 0 0 1 1.75 10.75Z", o=.28) + t(CAIXA, "M1.75 9.5H14.25"),
    "layout-bottom-full": f("M1.75 9.5H14.25V13.75H4.75A3 3 0 0 1 1.75 10.75Z") + t(CAIXA, "M1.75 9.5H14.25"),
    "open-file": t(FORA),
    "comment": t(BALAO, "M5.5 6.75H10.5M5.5 9.5H8"),
    "folder-add-left": t("M9 13.25H4.25A2.5 2.5 0 0 1 1.75 10.75V5.25A2.5 2.5 0 0 1 4.25 2.75H6.25L8 4.75H11.75A2.5 2.5 0 0 1 14.25 7.25V8M12.5 9.25V15M9.75 12.1H15.25"),
    "dot-grid": f(PONTO(3, 8, 2.25), PONTO(8, 8, 2.25), PONTO(13, 8, 2.25)),
    "circle-check": t(RODA, "M5 8.25L7.25 10.5L11.25 5.75"),
    "copy": t(q(5.75, 5.75, 14.25, 14.25, 2.5), "M10.25 3.5V1.75H4.25A2.5 2.5 0 0 0 1.75 4.25V7.75A2.5 2.5 0 0 0 3.5 10.15"),
    "check": t(CERTO),
    "photo": t(CAIXA, "M2.25 11.75L5.75 8.25L10.75 13.25M9 11.25L10.75 9.5L14 12.75") + f(c(10.75, 5.75, 1.25)),
    "share": t(CABO, BANDEJA), "outline-share": t(CABO, BANDEJA),
    "shield": t("M8 1.75L13.25 3.5V8C13.25 11 11.25 13.1 8 14.25C4.75 13.1 2.75 11 2.75 8V3.5ZM5.5 7.75L7.25 9.5L10.5 6"),
    "download": t("M8 1.75V3.25M8 4.75V9.5M4.75 6.5L8 9.75L11.25 6.5", BANDEJA),
    "menu": t("M1.75 3.75H14.25M1.75 8H14.25M1.75 12.25H7.5M9 12.25H11"),
    "server": t(q(1.75, 1.75, 14.25, 7, 2.25), q(1.75, 9, 14.25, 14.25, 2.25), "M4.5 4.4H7M4.5 11.6H7") + f(PONTO(11.25, 4.4, 1.5), PONTO(11.25, 11.6, 1.5)),
    "branch": t(RAMO),
    "edit": t(ESCREVER, LAPIS),
    "help": t(RODA, PERGUNTA) + f(PONTO(8, 11.6, 1.6)),
    "settings-gear": t(ENGRENAGEM, c(8, 8, 2.1)),
    "cloud-upload": t("M4.75 12.25A3.25 3.25 0 0 1 4.4 5.8A4 4 0 0 1 12 6.75A2.8 2.8 0 0 1 11.75 12.25M8 14.5V13.25M8 11.75V7.75M5.75 9.75L8 7.5L10.25 9.75"),
    "trash": t(LIXO),
    "sliders": t(BOTOES),
    "keyboard": t(q(1.25, 3.75, 14.75, 12.5, 2.5), "M5.25 9.75H10.75") + f(PONTO(4.5, 6.9, 1.5), PONTO(8, 6.9, 1.5), PONTO(11.5, 6.9, 1.5)),
    "selector": t("M5 6.25L8 3.25L11 6.25M5 9.75L8 12.75L11 9.75"),
    "arrow-down-to-line": gira(180, t(SETA)),
    "warning": t(ALERTA, "M8 6.25V9.25") + f(PONTO(8, 11.25, 1.5)),
    "reset": t(VOLTA),
    "link": t("M6.5 9.5A2.75 2.75 0 0 0 10.4 9.5L13 6.9A2.75 2.75 0 0 0 9.1 3L8.4 3.7M9.5 6.5A2.75 2.75 0 0 0 5.6 6.5L3 9.1A2.75 2.75 0 0 0 6.9 13L7.6 12.3"),
    "providers": t("M8 1.75L14.25 5L8 8.25L1.75 5ZM1.75 8.25L8 11.5L14.25 8.25M1.75 11.5L8 14.75L14.25 11.5"),
    "models": t(FAISCA),
    "appearance": t(RODA) + f("M8 1.75A6.25 6.25 0 0 1 8 14.25Z"),
    "notifications": t("M2.75 11.25H13.25C12.4 10.25 12 9.25 12 6.75A4 4 0 0 0 4 6.75C4 9.25 3.6 10.25 2.75 11.25ZM6.25 13.75H9.75"),
    "extensions": t(q(1.75, 1.75, 6.75, 6.75, 1.5), q(1.75, 9.25, 6.75, 14.25, 1.5), q(9.25, 9.25, 14.25, 14.25, 1.5), c(11.75, 4.25, 2.5)),
    "cube": t("M8 1.5L13.75 4.75V11.25L8 14.5L2.25 11.25V4.75ZM2.25 4.75L8 8L13.75 4.75M8 8V9.75M8 11.25V14.5"),
    "post-skill": t(LIVRO),
    "outline-list-changelog": t("M3.5 1.75V4M3.5 7.5V8.5M3.5 12V14.25M8 5.75H14.25M8 10.25H11.5", c(3.5, 5.75, 1.75), c(3.5, 10.25, 1.75)),
    "outline-pair": t("M8.25 11.75H1.25M9 5.5V4.75M3 11.75V5.25A2.5 2.5 0 0 1 5.5 2.75H11.5A2 2 0 0 1 13.5 4.25", q(9.75, 6.25, 14.75, 13.75, 1.5)),
    "lock": t("M5.25 7V4.75A2.75 2.75 0 0 1 10.75 4.75V7", q(2.75, 7, 13.25, 14.25, 2.5), "M8 9.5V11.75"),
    "globe": t(GLOBO),
    "select-element": t(PAGINA, CURSOR),
    "flask": t("M5 1.75H11M6.25 1.75V6L2.75 11.25A2 2 0 0 0 4.4 14.25H13.5L9.75 6V1.75M4.5 10H11.25"),
    "grid-plus": t(q(1.75, 1.75, 6.75, 6.75, 1.5), q(9.25, 1.75, 14.25, 6.75, 1.5), q(1.75, 9.25, 6.75, 14.25, 1.5), "M11.75 9V14.5M9 11.75H14.5"),
    "info": t(RODA, "M8 7.25V11.5") + f(PONTO(8, 5, 1.6)),
    "circle-exclamation": t(RODA, "M8 4.25V8.75") + f(PONTO(8, 11, 1.6)),
    "outline-magnifier-minus": t(LUPA, "M4.75 6.75H8.75"),
    "outline-magnifier-plus": t(LUPA, "M4.75 6.75H8.75M6.75 4.75V8.75"),
    "minus": t("M2.75 8H13.25"),
    "monitor": t(q(1.75, 2.25, 14.25, 11, 2.5), "M4.75 13.75H9.5M11 13.75H12"),
    "workspace-new": t("M6 2.25H5.25A3 3 0 0 0 2.25 5.25V6M10 2.25H10.75A3 3 0 0 1 13.75 5.25V6M2.25 10V10.75A3 3 0 0 0 5.25 13.75H6M10 13.75H13.75V10M8 5.25V10.75M5.25 8H10.75"),
    "workspace": t(QUADRO) + f(q(5.5, 5.5, 10.5, 10.5, 1.5)),
    "outline-worktree": t(TRABALHO),
    "outline-dots": f(PONTO(3, 8, 2), PONTO(8, 8, 2), PONTO(13, 8, 2)),
    "outline-expand": t("M9.25 2.75H13.25V6.75M6.75 13.25H5.75A3 3 0 0 1 2.75 10.25V9.25"),
    "filetree": t("M2.75 1.75V9A3 3 0 0 0 5.75 12H7.5M2.75 4.5H7.5", q(8.5, 2.25, 14.25, 6.75, 1.5), q(8.5, 9.5, 14.25, 14, 1.5)),
    "split": t(CAIXA) + f("M4 4.75H7.1V11.25H4Z", o=.45) + f("M8.9 4.75H12V11.25H8.9Z"),
    "unified": t(CAIXA) + f("M4 4.75H12V7.1H4Z", o=.45) + f("M4 8.9H12V11.25H4Z"),
    "window-analytics": t(CAIXA, "M5 11V8.5M8 11V5M11 11V7"),
    "outline-code-brackets": t("M5 4L1.5 8L5 12M11 4L14.5 8L11 12M9.6 2.5L8.75 5.9M8.35 7.4L6.75 13.5"),
    "outline-quote": t("M6.5 3.5C4 4.25 2.5 6 2.5 8.75V12.25H6.75V8H2.75M13.5 3.5C11 4.25 9.5 6 9.5 8.75V12.25H13.75V8H9.75"),
    "outline-arrow-up-right": t(DIAGONAL),
    "outline-rotate-clockwise": t("M13.25 2.25V5.75H9.75M13 5.5A5.75 5.75 0 1 0 13.5 9.5M13 11A5.75 5.75 0 0 1 11.6 12.6"),
    "outline-globe-plus": t("M7.5 14.25A6.25 6.25 0 1 1 14.25 7.5M1.75 8H8.5M7 13.75C5.75 12 5.25 10.25 5.25 8S6 3.5 8 1.75C9.75 3.25 10.6 5 10.75 7M12 9.25V14.75M9.25 12H14.75"),
    "outline-cookie": t("M8.5 1.8A6.25 6.25 0 1 0 14.2 7.5C12.5 7.75 11.5 7 11.5 5.25C9.5 5.25 8.25 4 8.5 1.8Z") + f(PONTO(5.5, 7, 1.6), PONTO(8.5, 9, 1.6), PONTO(6.25, 11, 1.6)),
    "arrow-up-right": t("M6.25 4.75H11.25V9.75M11 5L7.4 8.6M6.4 9.6L5 11"),
    "outline-square-arrow": t(FORA),
    "outline-arrow-to-corner-top-right": t("M2.75 2.25H10.75A3 3 0 0 1 13.75 5.25V13.25M5.75 5.75H10.25V10.25M10 6L6.4 9.6M5.4 10.6L2.5 13.5"),
    "outline-maximize": t("M6 2.75H5.25A2.5 2.5 0 0 0 2.75 5.25V6M10 2.75H10.75A2.5 2.5 0 0 1 13.25 5.25V6M2.75 10V10.75A2.5 2.5 0 0 0 5.25 13.25H6M10 13.25H13.25V10"),
    "outline-hexagonal-warning": t(OITO, "M8 4.5V8.75") + f(PONTO(8, 11, 1.6)),
    "outline-eye-slash": t("M1.5 6C3 8.4 5.2 9.75 8 9.75S13 8.4 14.5 6M8 9.75V12.75M3.9 8.5L2.5 11M12.1 8.5L13.5 11"),
    "refresh": t("M13.25 2.25V5.75H9.75M13 5.5A5.75 5.75 0 0 0 2.5 6.5M2.75 13.75V10.25H6.25M3 10.5A5.75 5.75 0 0 0 13.5 9.5"),
    "fill-triangle-down": f("M4.25 6H11.75L8 10.75Z"),
    "waveform": t(ONDA, w=1.9),
    "outline-steer": t(RODA) + f("M8 1.75A6.25 6.25 0 0 1 8 14.25Z"),
    "outline-wave-audio": t(ONDA),
    "outline-text": t("M2.75 5V2.75H13.25V5M8 2.75V10M8 11.5V13.5"),
    "outline-photo": t(CAIXA, "M2.25 11.75L5.75 8.25L10.75 13.25M9 11.25L10.75 9.5L14 12.75") + f(c(10.75, 5.75, 1.25)),
    "file-document": t(ARQUIVO, "M9 2V6H13"),
    "outline-audio": t("M2.75 6.5V9.5M6.25 3.75V12.25M9.75 5.25V10.75M13.25 2.5V7M13.25 8.5V13.5"),
    "outline-video": t("M4 2.5L13.5 8L4 13.5Z"),
    "outline-brain": t(RABO, CORACAO),
    "close-small": t("M4.5 4.5L11.5 11.5M11.5 4.5L4.5 11.5"),
    "check-small": t("M4 8.5L6.75 11.25L12 5.25"),
    "code-slash": t("M5 4L1.5 8L5 12M11 4L14.5 8L11 12M9.6 2.5L8.75 5.9M8.35 7.4L6.75 13.5"),
    "arrow-undo-down": t("M13.25 2.75V6.25A3 3 0 0 1 10.25 9.25H3M6.25 5.75L2.75 9.25L6.25 12.75"),
    "window-cursor": t(PAGINA, CURSOR),
    "graduation-cap": t(LIVRO),
    "branch-out": t(TRABALHO),
    "plus-small": t("M8 3.75V12.25M3.75 8H12.25"),
    "dash": t("M3.75 8H12.25"),
    "file-tree": t(PASTA),
    "bubble-5": t(BALAO),
    "speech-bubble": t(BALAO),
    "text-wrap": t("M1.75 3.25H14.25M1.75 8H11.5A2.5 2.5 0 0 1 11.5 13H9M10.5 10.5L8 13L10.5 15.5M1.75 13H4.5"),
}
# As marcas de outras empresas ficam como são.
MARCAS = {"github", "discord"}


ESTRELA = "M8 1.5L9.95 5.7L14.5 6.25L11.15 9.4L12.05 14L8 11.7L3.95 14L4.85 9.4L1.5 6.25L6.05 5.7Z"
# Os ícones que vivem fora do catálogo, pelo nome que têm lá e o desenho que recebem aqui.
AVULSOS = {
    "clock": t(c(8, 8, 6.25), "M8 4.25V8H11"),
    "terminal-tab": D["terminal"], "line-comment-plus": D["plus"], "comment": D["comment"], "outline-photo": D["outline-photo"],
    "arrow-down": t("M8 2.5V13M3.5 8.5L8 13L12.5 8.5"), "dialog-close": D["close"], "toast-close": D["close"], "outline-xmark": D["close-small"],
    "outline-undo": D["arrow-undo-down"], "outline-quote": D["outline-quote"], "arrow-up-right": D["arrow-up-right"],
    "panel-filetree": D["filetree"], "panel-filter-search": D["magnifying-glass"],
    "panel-tree-chevron-down": D["chevron-down"], "select-chevron": D["chevron-down"],
    "line-comment-check": D["check"], "subagent-completed": D["check"], "subagent-failed": D["close-small"],
    "star": t(ESTRELA, extra=' stroke-linejoin="round"'), "star-filled": f(ESTRELA),
    "pin": t("M5 1.75H11M6 1.75V6.5L3.75 9.25H12.25L10 6.5V1.75M8 9.25V12.25M8 13.25V14.75"),
    "eye": D["eye"], "eye-off": D["outline-eye-slash"], "draft-pencil": D["pencil-line"],
    "sessions-stack": t(q(1.75, 5.75, 14.25, 13.25), "M3.5 3H12.5"),
    "layout-right": D["layout-right"], "layout-right-full": D["layout-right-full"],
    "chevron-grabber-vertical": D["chevron-grabber-vertical"], "files-placeholder-tree": D["folder"], "files-wrap-lines": D["text-wrap"],
    "review-unified": D["unified"], "review-split": D["split"], "titlebar-download": D["download"],
}


def avulsos(raiz):
    for arq in sorted(pathlib.Path(raiz).glob("*/**/src/**/*.rs")):
        antes = arq.read_text()

        def troca(m):
            if m.group(2) not in AVULSOS:
                return m.group(0)
            corpo, k = AVULSOS[m.group(2)], float(m.group(4)) / 16
            if k != 1:
                corpo = f'<g transform="scale({k})">{corpo}</g>'
            return f'{m.group(1)}{m.group(2)}{m.group(3)}{m.group(4)}{m.group(5)}r#"{corpo}"#'

        depois = re.sub(r'(Icon \{\s*name: ")([^"]+)(",\s*view: )([\d.]+)(,\s*body: )(?:r#".*?"#|"[^"]*")', troca, antes, flags=re.S)
        if depois != antes:
            arq.write_text(depois)
            print(arq)


def main(arq):
    s = open(arq).read()
    alias = set()

    def troca(m):
        nome, resto = m.group(2), m.group(3)
        if resto.startswith(".."):
            alias.add(nome)
            # o alvo do apelido já mudou; um desenho próprio para ele vence
            return m.group(0) if nome not in D else f'{m.group(1)}"{nome}", view: 16.0, body: r#"{D[nome]}"# }};'
        base = nome[:-5] if nome.endswith("-bold") else nome
        if base in MARCAS:
            return m.group(0)
        corpo = D[base]
        if nome != base:
            corpo = corpo.replace('stroke-width="1.5"', 'stroke-width="2"')
        return f'{m.group(1)}"{nome}", view: 16.0, body: r#"{corpo}"# }};'

    s = re.sub(r'(pub static \w+: Icon = Icon \{ name: )"([^"]*)", (.*?) \};', troca, s, flags=re.S)
    s = s.replace("//! Generated by tools/icons.py from @quati/ui's icon catalog. Do not edit.", "//! Desenhos do Quati, gerados por quati/icones/icones.py. Não edite.")
    open(arq, "w").write(s)


if __name__ == "__main__":
    avulsos(sys.argv[2]) if sys.argv[1] == "--avulsos" else main(sys.argv[1])
