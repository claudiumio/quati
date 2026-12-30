import { expect, test } from "bun:test";
import markup from "./markup.js";

test("emoji shortcodes viram emoji fora de código e desconhecidos ficam como estão", () => {
    const source = [
        "Pronto :tada: :+1: :nao_existe:",
        "Use `:tada:` no texto.",
        "",
        "```js",
        "const s = \":tada:\";",
        "```",
    ].join("\n");
    const text = markup
        .blocks(source)
        .filter((block: any) => block.kind === "markdown")
        .map((block: any) => block.source)
        .join("\n");
    expect(text).toContain("Pronto 🎉 👍 :nao_existe:");
    expect(text).toContain("`:tada:`");
    expect(text).toContain("const s = \":tada:\";");
});

test("alertas do GitHub viram um bloco de alerta com o conteúdo interno interpretado", () => {
    const source = [
        "Antes.",
        "",
        "> [!WARNING]",
        "> **Cuidado** com :rocket:",
        ">",
        "> - item um",
        "",
        "Depois.",
    ].join("\n");
    const blocks = markup.blocks(source);
    expect(blocks.map((block: any) => block.kind)).toEqual(["markdown", "alert", "markdown"]);
    const alert = blocks[1];
    expect(alert.tone).toBe("warning");
    const inner = alert.blocks
        .filter((block: any) => block.kind === "markdown")
        .map((block: any) => block.source)
        .join("\n");
    expect(inner).toContain("**Cuidado** com 🚀");
    expect(inner).toContain("- item um");
    expect(blocks[0].source).toContain("Antes.");
    expect(blocks[2].source).toContain("Depois.");
});

test("HTML de bot vira markdown e imagens saem para a linha de imagens", () => {
    const source = [
        "<!-- comentário oculto -->",
        '<h2>Confiança<a href="https://example.com/badge"><picture><source srcset="x.svg"><img alt="Selo" src="https://example.com/badge.svg"></picture></a><br clear="all"></h2>',
        "",
        "<details><summary><h3>Resumo</h3></summary>",
        "",
        "<strong>Negrito</strong> e <a href=\"https://example.com?a=1&amp;b=2\">link</a> &amp; &#39;aspas&#39;",
        '<img alt="" src="https://example.com/icon.svg" width="16" height="16">',
        "</details>",
    ].join("\n");
    const blocks = markup.blocks(source);
    expect(blocks.map((block: any) => block.kind)).toEqual(["markdown", "images", "markdown"]);
    expect(blocks[0].source).toContain("## Confiança");
    expect(blocks[1].items).toEqual([{ src: "https://example.com/badge.svg", alt: "Selo" }]);
    expect(blocks[2].source).toContain("### Resumo");
    expect(blocks[2].source).toContain("**Negrito**");
    expect(blocks[2].source).toContain("[link](https://example.com?a=1&b=2)");
    expect(blocks[2].source).toContain("& 'aspas'");
    expect(blocks[2].source).not.toContain("icon.svg");
    expect(blocks[2].source).not.toContain("comentário oculto");
});

test("imagem markdown e link de imagem saem do texto; código preserva HTML e imagens", () => {
    const source = [
        'Veja ![foto](https://example.com/a.png) e [![Selo](https://example.com/b.svg)](https://example.com).',
        "",
        "```html",
        '<img alt="x" src="https://example.com/c.png"> :tada:',
        "```",
    ].join("\n");
    const blocks = markup.blocks(source);
    const images = blocks.filter((block: any) => block.kind === "images").flatMap((block: any) => block.items);
    expect(images).toEqual([
        { src: "https://example.com/a.png", alt: "foto" },
        { src: "https://example.com/b.svg", alt: "Selo" },
    ]);
    const text = blocks.filter((block: any) => block.kind === "markdown").map((block: any) => block.source).join("\n");
    expect(text).not.toContain("![");
    expect(text).toContain('<img alt="x" src="https://example.com/c.png"> :tada:');
});

test("código inline preserva imagens, HTML, entidades e comentários", () => {
    const source = [
        "Rode `![pixel](https://tracker.example/p.png)` para embutir.",
        "Exemplo: `<strong>x</strong>`, `&amp;` e `<!-- oculto -->`.",
        "<strong>use `:tada:` agora</strong>",
        "HTML: <code>![pixel](https://tracker.example/q.png)</code>.",
    ].join("\n");
    const blocks = markup.blocks(source);
    expect(blocks.filter((block: any) => block.kind === "images")).toEqual([]);
    const text = blocks
        .filter((block: any) => block.kind === "markdown")
        .map((block: any) => block.source)
        .join("\n");
    expect(text).toContain("`![pixel](https://tracker.example/p.png)`");
    expect(text).toContain("`<strong>x</strong>`");
    expect(text).toContain("`&amp;`");
    expect(text).toContain("`<!-- oculto -->`");
    expect(text).toContain("**use `:tada:` agora**");
    expect(text).toContain("`![pixel](https://tracker.example/q.png)`");
});

test("imagem com código no alt continua sendo extraída", () => {
    const blocks = markup.blocks("![saída de `bun test`](https://example.com/result.png)");
    expect(blocks).toEqual([
        {
            kind: "images",
            items: [{ src: "https://example.com/result.png", alt: "saída de `bun test`" }],
        },
    ]);
});

test("terminador de comentário HTML dentro de backticks ainda fecha o comentário", () => {
    const blocks = markup.blocks("<!-- `-->`\n\nTexto visível.");
    const text = blocks
        .filter((block: any) => block.kind === "markdown")
        .map((block: any) => block.source)
        .join("\n");
    expect(text).toContain("Texto visível.");
});

test("avatar GitHub sai do login e tira o sufixo de bot", () => {
    expect(markup.avatarURL("claudiumio")).toBe("https://github.com/claudiumio.png?size=64");
    expect(markup.avatarURL("quaticode[bot]")).toBe("https://github.com/quaticode.png?size=64");
    expect(markup.avatarURL("")).toBeNull();
    expect(markup.avatarURL(null)).toBeNull();
});
