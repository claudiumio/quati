// GitHub comment Markdown for the plugin's own reader: alerts (`> [!NOTE]`) become
// callouts the panel draws, bot HTML (badges, details, headings, tags) turns into Markdown,
// images leave the Markdown text for `ui.image` (the host's Markdown has no image loader),
// and `:emoji:` shortcodes become their Unicode emoji.
const emoji = require("./emoji");

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

const ALERTS = {
    NOTE: "note", TIP: "tip", IMPORTANT: "important", WARNING: "warning", CAUTION: "caution",
};
const ALERT_START = /^ {0,3}> ?\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](.*)$/i;
const QUOTE_LINE = /^ {0,3}> ?(.*)$/;
const OPEN_FENCE = /^ {0,3}(`{3,}|~{3,})/;
const LINKED_IMAGE = /\[\s*(!\[[^\]]*\]\([^)]*\))\s*\]\([^)]*\)/g;
const IMAGE = /!\[([^\]]*)\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)/g;

// The avatar GitHub draws for a login, or null when the author isn't a GitHub login.
function avatarURL(login) {
    const value = String(login || "").trim();
    if (!value) return null;
    const slug = value.replace(/\[bot\]$/i, "");
    return slug ? `https://github.com/${encodeURIComponent(slug)}.png?size=64` : null;
}

// A comment body as panel blocks: Markdown text, alerts (with their own parsed blocks), and
// rows of images to load with `ui.image`.
function blocks(source) {
    const clean = stripComments(String(source ?? "").replace(/\r\n?/g, "\n"));
    const lines = clean.split("\n");
    const out = [];
    let plain = [];
    let fence = null;
    const flush = () => {
        if (!plain.length) return;
        out.push(...markdownBlocks(plain.join("\n")));
        plain = [];
    };
    for (let index = 0; index < lines.length; index++) {
        const line = lines[index];
        if (fence) {
            plain.push(line);
            if (closesFence(line, fence)) fence = null;
            continue;
        }
        const open = OPEN_FENCE.exec(line);
        if (open) {
            plain.push(line);
            fence = fenceOf(open[1]);
            continue;
        }
        const alert = ALERT_START.exec(line);
        if (!alert) {
            plain.push(line);
            continue;
        }
        flush();
        const inner = [];
        const rest = alert[2].trim();
        if (rest) inner.push(rest);
        let next = index + 1;
        while (next < lines.length) {
            const quoted = QUOTE_LINE.exec(lines[next]);
            if (!quoted) break;
            inner.push(quoted[1]);
            next++;
        }
        out.push({
            kind: "alert", tone: ALERTS[alert[1].toUpperCase()],
            blocks: blocks(inner.join("\n")),
        });
        index = next - 1;
    }
    flush();
    return out;
}

function fenceOf(marker) {
    return { char: marker[0], size: marker.length };
}

function closesFence(line, fence) {
    const match = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
    return !!match && match[1][0] === fence.char && match[1].length >= fence.size;
}

// HTML comments outside fences and inline code, across lines, are metadata GitHub hides.
function stripComments(text) {
    const lines = text.split("\n");
    let fence = null;
    let comment = false;
    const out = [];
    for (const line of lines) {
        if (fence) {
            out.push(line);
            if (closesFence(line, fence)) fence = null;
            continue;
        }
        const open = OPEN_FENCE.exec(line);
        if (open) {
            fence = fenceOf(open[1]);
            out.push(line);
            continue;
        }
        let kept = "";
        let index = 0;
        while (index < line.length) {
            if (comment) {
                const end = line.indexOf("-->", index);
                if (end === -1) break;
                index = end + 3;
                comment = false;
                continue;
            }
            const commentStart = line.indexOf("<!--", index);
            const tick = line.indexOf("`", index);
            if (tick !== -1 && (commentStart === -1 || tick < commentStart)) {
                const codeEnd = inlineCodeEnd(line, tick);
                if (codeEnd !== -1) {
                    kept += line.slice(index, codeEnd);
                    index = codeEnd;
                    continue;
                }
                const run = /^`+/.exec(line.slice(tick))[0];
                kept += line.slice(index, tick + run.length);
                index = tick + run.length;
                continue;
            }
            if (commentStart === -1) {
                kept += line.slice(index);
                break;
            }
            kept += line.slice(index, commentStart);
            index = commentStart + 4;
            comment = true;
        }
        out.push(kept);
    }
    return out.join("\n");
}

function inlineCodeEnd(text, tick) {
    const run = /^`+/.exec(text.slice(tick))[0];
    let search = tick + run.length;
    while (search < text.length) {
        const next = text.indexOf("`", search);
        if (next === -1) return -1;
        const nextRun = /^`+/.exec(text.slice(next))[0];
        if (nextRun.length === run.length) return next + run.length;
        search = next + nextRun.length;
    }
    return -1;
}

// Splits a line into inline code spans and the Markdown text around them.
function splitInlineCode(text) {
    const parts = [];
    let start = 0;
    let index = 0;
    while (index < text.length) {
        const tick = text.indexOf("`", index);
        if (tick === -1) break;
        const end = inlineCodeEnd(text, tick);
        if (end === -1) {
            const run = /^`+/.exec(text.slice(tick))[0];
            index = tick + run.length;
            continue;
        }
        if (tick > start) parts.push({ code: false, text: text.slice(start, tick) });
        parts.push({ code: true, text: text.slice(tick, end) });
        index = end;
        start = end;
    }
    if (start < text.length) parts.push({ code: false, text: text.slice(start) });
    return parts;
}

function maskInlineCode(text) {
    const spans = [];
    let prefix = "\uE000";
    while (text.includes(prefix)) prefix += "\uE000";
    const masked = splitInlineCode(text).map((part) => {
        if (!part.code) return part.text;
        const token = `${prefix}${spans.length}\uE001`;
        spans.push([token, part.text]);
        return token;
    }).join("");
    return {
        text: masked,
        restore(value) {
            let out = value;
            for (const [token, code] of spans) out = out.split(token).join(code);
            return out;
        },
    };
}

// One Markdown block (no alerts inside it) turned into Markdown and image rows, keeping
// fenced code verbatim.
function markdownBlocks(text) {
    const lines = text.split("\n");
    const out = [];
    let md = [];
    let pending = [];
    let fence = null;
    const flushMarkdown = () => {
        if (!md.length) return;
        const joined = md.join("\n");
        if (joined.trim()) out.push({ kind: "markdown", source: joined });
        md = [];
    };
    const flushPending = () => {
        if (!pending.length) return;
        out.push({ kind: "images", items: pending });
        pending = [];
    };
    for (const raw of lines) {
        if (fence) {
            md.push(raw);
            if (closesFence(raw, fence)) fence = null;
            continue;
        }
        const open = OPEN_FENCE.exec(raw);
        if (open) {
            if (pending.length) flushPending();
            md.push(raw);
            fence = fenceOf(open[1]);
            continue;
        }
        const masked = maskInlineCode(raw);
        const line = shortcodes(masked.restore(htmlToMarkdown(masked.text)));
        const taken = takeImages(line);
        if (!taken.items.length) {
            if (pending.length && line.trim()) flushPending();
            md.push(line);
            continue;
        }
        const kept = taken.text.trim();
        if (kept) md.push(taken.text);
        flushMarkdown();
        pending.push(...taken.items);
        if (kept) flushPending();
    }
    flushMarkdown();
    flushPending();
    return out;
}

// Images leave the text: the host's Markdown cannot load them, the panel draws them.
function takeImages(text) {
    const masked = maskInlineCode(text);
    const items = [];
    const rest = masked.text
        .replace(LINKED_IMAGE, "$1")
        .replace(IMAGE, (_match, alt, src) => {
            if (/^(?:javascript|vbscript):/i.test(src)) return "";
            items.push({
                src: masked.restore(src),
                alt: masked.restore(decodeEntities(alt)).trim(),
            });
            return "";
        });
    return { text: masked.restore(rest), items };
}

function htmlToMarkdown(text) {
    if (!text.includes("<")) return text;
    let out = text;
    out = out.replace(/<pre\b[^>]*>\s*<code\b[^>]*>([\s\S]*?)<\/code>\s*<\/pre>/gi, (_m, code) => `\n\n\`\`\`\n${code}\n\`\`\`\n\n`);
    out = out.replace(/<picture\b[^>]*>([\s\S]*?)<\/picture>/gi, (whole, inner) => {
        const img = /<img\b[^>]*>/i.exec(inner);
        return img ? imageMarkdown(img[0]) : whole;
    });
    out = out.replace(/<img\b[^>]*>/gi, (tag) => imageMarkdown(tag));
    out = out.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (whole, attrs, inner) => {
        const href = attr(attrs, "href");
        if (!href) return inner;
        const image = inner.trim();
        if (/^!\[[^\]]*\]\([^)]*\)$/.test(image)) return image;
        return `[${inner}](${href})`;
    });
    out = out.replace(/<h([1-6])\b[^>]*>/gi, (_m, level) => `\n\n${"#".repeat(Number(level))} `);
    out = out.replace(/<\/h[1-6]\s*>/gi, "\n\n");
    out = out.replace(/<br\b[^>]*\/?>/gi, "\n");
    out = out.replace(/<hr\b[^>]*\/?>/gi, "\n\n---\n\n");
    out = out.replace(/<\/?details\b[^>]*>/gi, "\n\n");
    out = out.replace(/<\/?summary\b[^>]*>/gi, "\n\n");
    out = out.replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi, (_m, _tag, inner) => `**${inner.trim()}**`);
    out = out.replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi, (_m, _tag, inner) => `*${inner.trim()}*`);
    out = out.replace(/<(del|s|strike)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi, (_m, _tag, inner) => `~~${inner.trim()}~~`);
    out = out.replace(/<code\b[^>]*>([\s\S]*?)<\/code\s*>/gi, (_m, inner) => `\`${inner}\``);
    out = out.replace(/<li\b[^>]*>/gi, "\n- ").replace(/<\/li\s*>/gi, "\n");
    out = out.replace(/<\/?(?:ul|ol)\b[^>]*>/gi, "\n");
    out = out.replace(/<\/?(?:p|div|dl|dd|dt|blockquote|table|thead|tbody|tfoot|tr|section|article|center)\b[^>]*>/gi, "\n");
    out = out.replace(/<\/?(?:td|th)\b[^>]*>/gi, " ");
    out = out.replace(/<(?!\/?(?:https?|mailto|ftp|tel):)[/]?[a-zA-Z][a-zA-Z0-9-]*(?:\s[^<>]*)?\/?>/g, "");
    return decodeEntities(out);
}

function imageMarkdown(tag) {
    const src = attr(tag, "src");
    if (!src) return "";
    const alt = attr(tag, "alt");
    const width = Number(attr(tag, "width"));
    const height = Number(attr(tag, "height"));
    if (!alt && ((width > 0 && width <= 24) || (height > 0 && height <= 24))) return "";
    const safe = src.replace(/\(/g, "%28").replace(/\)/g, "%29");
    return `![${alt.replace(/\]/g, "\\]")}](${safe})`;
}

function attr(tag, name) {
    const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
    return match ? decodeEntities(match[1] ?? match[2] ?? match[3] ?? "").trim() : "";
}

function decodeEntities(text) {
    const codepoint = (value) => (Number.isInteger(value) && value >= 0 && value <= 0x10ffff ? String.fromCodePoint(value) : "");
    return text
        .replace(/&(?:amp|#38);/gi, "&")
        .replace(/&(?:quot|#34);/gi, '"')
        .replace(/&(?:apos|#39|x27);/gi, "'")
        .replace(/&nbsp;/gi, " ")
        .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => codepoint(Number.parseInt(hex, 16)))
        .replace(/&#(\d+);/g, (_m, value) => codepoint(Number(value)));
}

// `:tada:` outside inline code becomes 🎉; unknown shortcodes stay as written.
function shortcodes(text) {
    if (!text.includes(":")) return text;
    let out = "";
    let index = 0;
    while (index < text.length) {
        const tick = text.indexOf("`", index);
        if (tick === -1) {
            out += replaceShortcodes(text.slice(index));
            break;
        }
        out += replaceShortcodes(text.slice(index, tick));
        const run = /^`+/.exec(text.slice(tick))[0];
        const close = text.indexOf(run, tick + run.length);
        if (close === -1) {
            out += text.slice(tick);
            break;
        }
        out += text.slice(tick, close + run.length);
        index = close + run.length;
    }
    return out;
}

function replaceShortcodes(text) {
    return text.replace(/:([a-z0-9_+-]+):/g, (match, name) => (hasOwn(emoji, name) ? emoji[name] : match));
}

module.exports = { blocks, avatarURL };
