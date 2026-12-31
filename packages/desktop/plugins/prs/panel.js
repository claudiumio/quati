const ui = require("@quati/ui");
const client = require("./client");
const markup = require("./markup");

const meta = { size: 12, lineHeight: 18, color: "text-weak" };
const heading = { size: 17, lineHeight: 23, weight: "semibold", color: "text-strong", role: "heading" };
const flex = { grow: 1, minW: 0, shrink: true };
const row = { w: "full", align: "center", gap: 8 };
const interactive = {
    role: "button", focusable: true, radius: 6,
    hover: "surface-hover", press: "surface-press", hoverTransition: "instant",
};
// GitHub's own reading of a pull request: open is green, merged purple, closed red, a draft quiet.
const statuses = {
    open: ["pull-request", "status-success", "openState", "status-success-bg"],
    draft: ["pull-request-draft", "text-weak", "draft", "surface-1"],
    merged: ["pull-request-merged", "avatar-purple", "mergedState", "surface-1"],
    closed: ["pull-request-closed", "status-danger", "closedState", "status-danger-bg"],
};
const reviews = {
    APPROVED: "approved", REVIEW_REQUIRED: "required", CHANGES_REQUESTED: "changes",
    COMMENTED: "commented", DISMISSED: "dismissed", PENDING: "pending",
};
const labelText = {
    size: 13, weight: "regular", lineHeight: 20, color: "text-muted",
    truncate: true, shrink: true, minW: 0,
};
const groups = {
    failed: ["circle-x", "status-danger"], pending: ["clock", "status-warning"],
    passed: ["circle-check", "status-success"], skipped: ["circle-ban-sign", "text-weak"],
};
const tones = {
    APPROVED: "status-success", REVIEW_REQUIRED: "status-warning", CHANGES_REQUESTED: "status-danger",
};
const decisions = {
    APPROVED: ["circle-check", "status-success"], REVIEW_REQUIRED: ["clock", "text-weak"], CHANGES_REQUESTED: ["comment", "status-danger"],
};
// Why a pull request waits for the reader.
const needs = {
    review: ["eye", "accent"], failed: ["circle-x", "status-danger"], changes: ["comment", "status-danger"],
    reply: ["comment", "accent"], ready: ["circle-check", "status-success"],
};
// GitHub alert quotes, drawn with the app's callout tokens and a label in the reader's language.
const alerts = {
    note: ["info", "status-info", "status-info-bg", "alert.note"],
    tip: ["check", "status-success", "status-success-bg", "alert.tip"],
    important: ["shield", "accent", "accent-subtle", "alert.important"],
    warning: ["warning", "status-warning", "status-warning-bg", "alert.warning"],
    caution: ["circle-exclamation", "status-danger", "status-danger-bg", "alert.caution"],
};
// The letter tile behind an avatar that is still loading or could not be fetched, as the app's
// project tiles draw it.
const avatarColors = [
    "avatar-orange", "avatar-yellow", "avatar-cyan", "avatar-green",
    "avatar-red", "avatar-pink", "avatar-blue", "avatar-purple",
];
const avatarStyle = Object.freeze({
    w: 20, h: 20, radius: 10, fit: "cover", placeholder: "surface-2",
});
const avatarTileStyle = Object.freeze({ w: 20, h: 20, center: true, radius: 10, border: "avatar-ring", borderWidth: 0.5 });
// Comment pictures draw at their intrinsic size, capped to fit the panel.
const pictureLimit = { width: 360, height: 180 };

// The words a GitHub failure shows: the ones we name, and the rest as unavailable.
function errorKey(error) {
    return ["timeout", "install", "login", "repository"].includes(error) ? error : "unavailable";
}

// The state icon of a pull request, for the strip, the header and the session header button.
function statusIcon(pr) {
    const look = statuses[client.stateOf(pr)];
    return look ? look[0] : "pull-request";
}

// A tab's label in the strip: the pull request's state, its number, and its title while it is
// the selected tab. The other tabs show just their number, which the strip measures.
function label(pr, number, title, active, t) {
    const look = number == null ? null : statuses[client.stateOf(pr)] || null;
    if (number == null) {
        return ui.row({ key: "pr-label-list", shrink: true, minW: 0, gap: 6, align: "center", help: title }, [
            ui.icon("pull-request", { size: 16, color: "text-muted" }), ui.text(title, labelText),
        ]);
    }
    const help = [`#${number}${title ? ` ${title}` : ""}`, look ? t(look[2]) : ""].filter(Boolean).join(" · ");
    const nodes = [
        ui.icon(look ? look[0] : "pull-request", { size: 16, color: look ? look[1] : "text-muted" }),
        ui.text(`#${number}`, { size: 13, lineHeight: 20, weight: "medium", tabular: true, noWrap: true, shrink: false, color: look ? look[1] : "text-muted" }),
    ];
    if (active && title) nodes.push(ui.text(title, { ...labelText, truncate: true, shrink: true, minW: 0 }));
    return ui.row({ key: `pr-label-${number}`, shrink: true, minW: 0, gap: 6, align: "center", help }, nodes);
}

function line() {
    return ui.box({ w: "full", h: 1, shrink: false, fill: "border-weak" });
}

function stat(value, color) {
    return ui.text(value, { ...meta, color, weight: "medium", tabular: true, noWrap: true });
}

function changes(item) {
    return ui.row({ gap: 7, shrink: false }, [
        stat(`+${item.additions}`, "status-success"), stat(`−${item.deletions}`, "status-danger"),
    ]);
}

function checksIcon(item, t) {
    const group = client.rollup(item.statusCheckRollup);
    const look = groups[group];
    if (!look) return null;
    return ui.icon(look[0], { size: 14, color: look[1], help: `${t("checks")} · ${t(group)}` });
}

// The pull request's number, tinted by the state it is in, so a list reads by status before it
// reads by title.
function numberChip(pr) {
    const look = statuses[client.stateOf(pr)] || null;
    return ui.box({ key: `num-${pr.number}`, shrink: false, radius: 5, fill: look ? look[3] : "surface-1", px: 5, py: 1 }, [
        ui.text(`#${pr.number}`, {
            size: 12, lineHeight: 18, weight: "semibold", mono: true, tabular: true, color: look ? look[1] : "text-weak",
        }),
    ]);
}

// The pull request's number and state in one seal, as its header reads.
function seal(pr, t) {
    const look = statuses[client.stateOf(pr)] || null;
    const text = { size: 13, lineHeight: 20, weight: "semibold", color: look ? look[1] : "text-weak", noWrap: true };
    const nodes = [ui.text(`#${pr.number}`, { ...text, tabular: true })];
    if (look) nodes.unshift(ui.icon(look[0], { size: 15, color: look[1] }));
    if (look) nodes.push(ui.text(t(look[2]), text));
    return ui.row({ key: "seal", shrink: false, align: "center", gap: 5, radius: 6, fill: look ? look[3] : "surface-1", px: 8, py: 3 }, nodes);
}

function branch(pr) {
    return ui.row({ ...flex, align: "center", gap: 5 }, [
        ui.icon("branch", { size: 13, color: "icon-weak" }),
        ui.text(pr.headRefName, { ...meta, mono: true, truncate: true, shrink: true, minW: 0, help: pr.headRefName }),
        ui.icon("arrow-right", { size: 12, color: "icon-weak" }),
        ui.text(pr.baseRefName, { ...meta, mono: true, truncate: true, shrink: false, maxW: 98, help: pr.baseRefName }),
    ]);
}

function list(panel, rows, narrow) {
    const { t, state } = panel;
    const nodes = [];
    const linked = panel.linked ? panel.linked() : null;
    for (const pr of rows) {
        const current = client.current(pr, state.data?.branch, linked?.url);
        const look = statuses[client.stateOf(pr)] || statuses.open;
        const info = [
            ui.text(`@${pr.author?.login || "—"}`, { ...meta, truncate: true, maxW: narrow ? 112 : 166 }),
        ];
        if (client.stateOf(pr) === "draft") info.push(stat(t("draft"), "text-weak"));
        const checks = checksIcon(pr, t);
        if (checks) info.push(checks);
        if (current) info.push(stat(t("current"), "text-interactive"));
        if (!narrow) info.push(branch(pr));
        const need = client.need(pr);
        const why = need ? [ui.text(needText(need, t), { ...meta, weight: "medium", color: needs[need.kind][1], truncate: true })] : [];
        const details = [
            ui.row(row, [numberChip(pr), ...info]),
            ui.text(pr.title, { size: 14, lineHeight: 20, weight: "medium", color: "text-strong", wrap: true, maxLines: 3, help: pr.title }),
            ...why,
        ];
        if (narrow) details.push(ui.row(row, [branch(pr)]));
        if (nodes.length) nodes.push(line());
        nodes.push(ui.row({
            ...interactive, key: `pr-${pr.number}`, w: "full", px: 10, py: 12, gap: 10,
            fill: current ? "accent-subtle" : undefined, label: `${pr.title} #${pr.number} · ${t(look[2])}`,
            onPress: () => panel.openPR(pr),
        }, [
            ui.icon(look[0], { size: 17, color: look[1], mt: 2, help: t(look[2]) }),
            ui.col({ ...flex, gap: 4 }, details),
        ]));
    }
    if (!rows.length) nodes.push(message(t(panel.search.Text().trim() ? "noResults" : state.route.tab === "mine" ? "noneMine" : "empty"), "pull-request"));
    if (state.data?.items?.length === 100) nodes.push(ui.text(t("limit"), { ...meta, pad: 10, wrap: true }));
    return nodes;
}

// One line of the status card, as tall as every other.
function statusRow(props, nodes) {
    return ui.row({ ...row, px: 12, h: 38, ...props }, nodes);
}

// GitHub does not always say who asked for the changes.
function needText(need, t) {
    return need.kind === "changes" && !need.name ? t("changes") : t(`need.${need.kind}`, need);
}

// What the pull request still needs, its review and its checks, in that order.
function status(panel, pr) {
    const { t } = panel;
    const nodes = [];
    const need = client.need(pr);
    if (need) {
        const [icon, color] = needs[need.kind];
        const text = needText(need, t);
        const go = {
            files: () => panel.open({ ...panel.state.route, tab: "files", page: 1 }),
            comments: () => panel.open({ ...panel.state.route, tab: "comments", page: 1 }),
            github: () => panel.external(pr),
        }[need.go];
        const line = [
            ui.icon(icon, { size: 14, color }),
            ui.text(text, { ...flex, size: 13, weight: "medium", color, truncate: true, help: text }),
        ];
        if (go) line.push(ui.icon(need.go === "github" ? "arrow-up-right" : "chevron-right", { size: 14, color: "icon-weak" }));
        nodes.push(statusRow(go ? { ...interactive, key: "need", label: text, onPress: go } : { key: "need" }, line));
    }
    const decision = decisions[pr.reviewDecision];
    if (decision) {
        const who = client.reviewer(pr);
        nodes.push(statusRow({ key: "review" }, [
            ui.icon(decision[0], { size: 14, color: decision[1] }),
            ui.text(t("review"), { ...flex, size: 13, weight: "medium", truncate: true }),
            ui.text(who ? `${t(reviews[pr.reviewDecision])} · @${who}` : t(reviews[pr.reviewDecision]), { ...meta, color: decision[1], truncate: true, shrink: true, minW: 0 }),
        ]));
    }
    nodes.push(checks(panel, pr.statusCheckRollup || []));
    return ui.col({ w: "full", radius: 8, fill: "surface-1", border: "border-weak", borderWidth: 1 },
        nodes.flatMap((node, index) => (index ? [line(), node] : [node])));
}

function checks(panel, items) {
    const { state, t } = panel;
    if (!items.length) return statusRow({ key: "checks" }, [
        ui.icon("circle-ban-sign", { size: 14, color: "icon-weak" }),
        ui.text(t("checks"), { ...flex, size: 13, weight: "medium", truncate: true }), ui.text(t("noChecks"), meta),
    ]);
    const expanded = state.expanded === "checks";
    const found = Object.keys(groups)
        .map((group) => [group, items.filter((item) => client.checkGroup(item) === group)])
        .filter(([, matches]) => matches.length);
    // Only the first group that did not pass is spelled out: a bare icon and number do not say
    // that a check was skipped.
    const spelled = found.find(([group]) => group !== "passed")?.[0];
    const counts = found.map(([group, matches]) => {
        const words = t(`count.${group}`, { count: matches.length });
        return ui.row({ align: "center", shrink: false, gap: 4, help: words }, [
            ui.icon(groups[group][0], { size: 14, color: groups[group][1] }),
            stat(group === spelled ? words : String(matches.length), "text-base"),
        ]);
    });
    const details = !expanded ? [] : found.flatMap(([group, matches]) => matches.map((check) =>
        ui.row({ ...row, py: 3, px: 12 }, [
            ui.icon(groups[group][0], { size: 14, color: groups[group][1] }),
            ui.text(check.name || check.context, { ...flex, size: 13, wrap: true }),
            ui.text(t(group), { ...meta, help: check.conclusion || check.state || check.status }),
        ])));
    return ui.col({ w: "full", pb: expanded ? 8 : 0 }, [
        statusRow({
            ...interactive, key: "checks", onPress: () => panel.toggle("checks"),
            label: `${t("checks")} · ${found.map(([group, matches]) => t(`count.${group}`, { count: matches.length })).join(", ")}`,
        }, [
            ui.icon(expanded ? "chevron-down" : "chevron-right", { size: 14, color: "icon-base" }),
            ui.text(t("checks"), { ...flex, size: 13, weight: "medium", truncate: true }), ...counts,
        ]),
        ...details,
    ]);
}

// How old a timestamp is, in GitHub's few words; the exact instant stays in the tooltip.
function ago(value, t) {
    const parsed = Date.parse(value || "");
    if (!Number.isFinite(parsed)) return "";
    const minutes = Math.max(0, Math.floor((Date.now() - parsed) / 60_000));
    if (minutes < 1) return t("time.now");
    if (minutes < 60) return t("time.minutes", { count: minutes });
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return t("time.hours", { count: hours });
    const days = Math.floor(hours / 24);
    if (days < 7) return t("time.days", { count: days });
    const weeks = Math.floor(days / 7);
    if (weeks < 5) return t("time.weeks", { count: weeks });
    const months = Math.floor(days / 30);
    if (months < 12) return t(months === 1 ? "time.month" : "time.months", { count: months });
    const years = Math.floor(days / 365);
    return t(years === 1 ? "time.year" : "time.years", { count: years });
}

function stamp(value, t) {
    const label = ago(value, t);
    if (!label) return null;
    return ui.text(label, { ...meta, tabular: true, shrink: false, noWrap: true, help: value });
}

function tag(icon, color, label) {
    return ui.row({ shrink: false, align: "center", gap: 4, help: label }, [
        ui.icon(icon, { size: 13, color }),
        ui.text(label, { ...meta, color, weight: "medium", noWrap: true }),
    ]);
}

function hashName(value) {
    let hash = 2166136261;
    for (const ch of value) {
        hash = Math.imul(hash ^ ch.codePointAt(0), 16777619) >>> 0;
    }
    return hash;
}

function letterTile(author) {
    const name = String(author || "?").replace(/\[bot\]$/i, "") || "?";
    const first = [...name][0]?.toUpperCase() || "?";
    const fill = avatarColors[hashName(name) % avatarColors.length];
    return ui.row({ ...avatarTileStyle, fill }, [
        ui.text(first, { size: 10, weight: "medium", lineHeight: 10, color: "avatar-text" }),
    ]);
}

// The author's GitHub avatar when it can be fetched, with a letter tile while loading or when
// the image fails.
function avatarNode(author, login, src) {
    const url = src || markup.avatarURL(login);
    const tile = letterTile(author || login);
    if (!url) return tile;
    const props = { src: url, label: author || login || "", help: author ? `@${author}` : undefined };
    return ui.image(avatarStyle, props, tile);
}

// A comment image, at its own size once the window's cache has it (capped to the panel),
// with the alt text while it loads or when it cannot be fetched.
function picture(panel, item) {
    const label = item.alt || "image";
    const images = panel.images;
    const state = images?.Load ? images.State(images.Load(item.src)) : null;
    const width = state?.intrinsicWidth ?? state?.width;
    const height = state?.intrinsicHeight ?? state?.height;
    if (state?.status === "loaded" && width > 0 && height > 0) {
        const scale = Math.min(1, pictureLimit.width / width, pictureLimit.height / height);
        const w = Math.max(1, Math.round(width * scale));
        const h = Math.max(1, Math.round(height * scale));
        const fallback = ui.text(item.alt || item.src, { ...meta, color: "text-interactive", wrap: true });
        return ui.image({ radius: 4, fit: "contain", w, h, preview: true, shrink: false }, { src: item.src, label, help: item.alt || item.src }, fallback);
    }
    if (state?.status === "loading") return ui.box({ w: 85, h: 24, radius: 4, fill: "surface-2" });
    return ui.text(item.alt || item.src, { ...meta, color: "text-interactive", wrap: true });
}

// A comment body with GitHub's alerts, bot HTML, images and shortcodes handled.
function proseBlocks(panel, list, size) {
    const nodes = [];
    for (const block of list) {
        if (block.kind === "markdown") {
            nodes.push(ui.markdown({ source: block.source, size, lineHeight: size + 7, w: "full" }));
            continue;
        }
        if (block.kind === "images") {
            nodes.push(ui.row({ ...row, gap: 8, wrap: true }, block.items.map((item) => picture(panel, item))));
            continue;
        }
        const [icon, tone, fill, key] = alerts[block.tone] || alerts.note;
        nodes.push(ui.col({ w: "full", gap: 6, radius: 7, fill, px: 10, py: 8 }, [
            ui.row({ ...row, gap: 6 }, [
                ui.icon(icon, { size: 14, color: tone }),
                ui.text(panel.t(key), { ...meta, color: tone, weight: "semibold" }),
            ]),
            ...proseBlocks(panel, block.blocks, size),
        ]));
    }
    return nodes;
}

function prose(panel, source, size = 13) {
    return proseBlocks(panel, markup.blocks(source), size);
}

function note(panel, author, detail, body, options) {
    const { t, at, state, color, tags, login, avatar } = options || {};
    const head = [
        avatarNode(author, login, avatar),
        ui.text(`@${author || "—"}`, { weight: "medium", color: "text-strong", truncate: true, shrink: true, minW: 0, help: author || "" }),
    ];
    if (state) head.push(ui.text(state, { ...meta, color: color || "text-weak", weight: "medium" }));
    if (tags?.length) head.push(...tags.map(([icon, tone, label]) => tag(icon, tone, label)));
    head.push(ui.row({ grow: 1 }, []));
    const when = at ? stamp(at, t) : null;
    if (when) head.push(when);
    const nodes = [ui.row({ ...row, align: "center", gap: 8 }, head)];
    if (detail) nodes.push(ui.text(detail, { ...meta, wrap: true }));
    if (body) nodes.push(...prose(panel, body, 13));
    return ui.col({ w: "full", gap: 6 }, nodes);
}

// A review's verdict with its own colour, and its body when the reviewer wrote one.
function reviewNote(panel, item, t) {
    const state = reviews[item.state] ? t(reviews[item.state]) : item.state;
    return note(panel, item.author, null, item.body, { t, at: item.at, state, color: tones[item.state], login: item.login });
}

// A commit between the conversation's comments, as GitHub's timeline draws it: the author and
// co-author avatars, the title with how long ago it landed, and the short hash at the end.
function commitNote(panel, item, t) {
    const authors = item.authors?.length ? item.authors : [{ login: item.login || "", name: item.author || "" }];
    const when = stamp(item.at, t);
    const head = [
        ui.icon("commit", { size: 14, color: "icon-weak" }),
        ...authors.slice(0, 4).map((author) => avatarNode(author.name || author.login, author.login)),
        ui.text(item.title || "", { size: 13, lineHeight: 20, color: "text-strong", truncate: true, shrink: true, minW: 0, help: item.title || "" }),
    ];
    if (when) {
        head.push(ui.text("·", { ...meta, shrink: false, noWrap: true }));
        head.push(when);
    }
    head.push(ui.row({ grow: 1 }, []));
    head.push(ui.text(String(item.oid || "").slice(0, 7), { ...meta, mono: true, tabular: true, shrink: false, help: item.oid || "" }));
    return ui.row({ ...row, align: "center", gap: 6 }, head);
}

function section(label) {
    return ui.text(label, { ...heading, size: 14, lineHeight: 20 });
}

function summary(panel, pr) {
    const { t } = panel;
    const nodes = [status(panel, pr)];
    if (pr.body) {
        const body = prose(panel, pr.body, 14);
        // shortcut: judged by its length, since a plugin cannot measure what it draws. A short
        // body made of tall images stays whole.
        const long = pr.body.length > 700 || pr.body.split("\n").length > 14;
        const folded = long && !panel.state.described;
        nodes.push(section(t("description")));
        nodes.push(folded ? ui.col({ key: "description", w: "full", gap: 14, maxH: 168, clip: true }, body) : ui.col({ key: "description", w: "full", gap: 14 }, body));
        if (long) nodes.push(ui.button({
            key: "describe", text: t(folded ? "descriptionMore" : "descriptionLess"), variant: "ghost", size: "small",
            onPress: () => panel.toggle("description"),
        }));
    }
    const events = prepared(panel, pr, client.timeline);
    nodes.push(line(), section(`${t("discussion")} · ${events.length}`));
    nodes.push(...notes(panel, events, (item) => {
        if (item.kind === "commit") return commitNote(panel, item, t);
        if (item.kind === "review") return reviewNote(panel, item, t);
        return note(panel, item.author, null, item.body, { t, at: item.at, login: item.login });
    }));
    return nodes;
}

// The notes of an answer with what tells whether each one changed, worked out once per answer. A
// note that came the same in the last answer is not read again.
function prepared(panel, data, read) {
    const { kept } = panel;
    if (kept.data !== data) {
        const known = new Map(kept.events?.map((event) => [event.content, event]));
        kept.data = data;
        kept.events = read(data).map((item) => {
            const content = JSON.stringify(item);
            return known.get(content) ?? { item, key: `${item.kind || "inline"}-${item.id}`, content, images: imagesOf(item) };
        });
    }
    return kept.events;
}

// Every image a note draws: its authors' avatars and the ones in its body.
function imagesOf(item) {
    const avatars = item.avatar ? [item.avatar] : (item.authors || [item]).map((author) => markup.avatarURL(author.login ?? author.author));
    const inside = (blocks) => blocks.flatMap((block) => block.kind === "images" ? block.items.map((image) => image.src)
        : block.kind === "alert" ? inside(block.blocks) : []);
    return [...avatars, ...inside(markup.blocks(item.body))].filter(Boolean);
}

// Notes one under the other. A note already drawn is reused until something it shows changes, so
// a refresh costs what is new and not the whole conversation. Images are asked for here too: a
// reused note does not ask, and the page would not hear of one that lands later.
function notes(panel, events, draw) {
    const states = new Map();
    const stateOf = (src) => {
        if (!states.has(src)) {
            const { status, width, height } = panel.images.State(panel.images.Load(src));
            states.set(src, `${status}:${width}:${height}`);
        }
        return states.get(src);
    };
    const look = panel.look();
    return ui.each(events, "key", ({ item, content, images }) =>
        [look, ago(item.at || item.created_at, panel.t), ...images.map(stateOf), content].join("\n"),
    ({ item }) => draw(item)).flatMap((node, index) => (index ? [line(), node] : [node]));
}

function page(panel, data) {
    const { state, open, t } = panel;
    const route = state.route;
    const comments = route.tab === "comments";
    const nodes = [];
    if (!data.length) nodes.push(message(t(comments && route.page === 1 ? "noComments" : "emptyPage"), comments ? "comment" : "file-document"));
    if (comments) nodes.push(...notes(panel, prepared(panel, data, (list) => list), (item) => {
        const lineNo = item.line ?? item.original_line;
        const detail = `${item.path}${lineNo != null ? ":" + lineNo : ""}`;
        const tags = [];
        if (item.resolved === true) tags.push(["circle-check", "status-success", t("resolved")]);
        else if (item.resolved === false) tags.push(["comment", "text-weak", t("unresolved")]);
        if (item.outdated) tags.push(["clock", "text-weak", t("outdated")]);
        return note(panel, item.author, detail, item.body, { t, at: item.created_at, tags, login: item.author, avatar: item.avatar });
    }));
    else data.forEach((item, index) => {
        if (index) nodes.push(line());
        const expanded = state.expanded === index;
        const split = item.filename.lastIndexOf("/") + 1;
        const path = [ui.text(item.filename.slice(split), { size: 13, weight: "medium", lineHeight: 19, wrap: true })];
        if (split) path.push(ui.text(item.filename.slice(0, split), { ...meta, truncate: true, help: item.filename }));
        nodes.push(ui.row({
            ...row, ...interactive, key: `file-${index}`, px: 8, py: 9, label: item.filename,
            fill: expanded ? "surface-selected" : undefined, onPress: () => panel.toggle(index),
        }, [
            ui.icon(expanded ? "chevron-down" : "chevron-right", { size: 14, color: "icon-weak" }),
            ui.icon(`file:${item.filename}`, { size: 16 }), ui.col(flex, path), changes(item),
        ]));
        if (!expanded) return;
        if (!item.patch) {
            nodes.push(message(t("noPatch"), "file-document", {
                text: t("external"), run: () => panel.external({ url: `${route.pr.url}/files` }),
            }));
            return;
        }
        nodes.push(require("./patch").render(panel, index));
    });
    const nav = [];
    if (route.page > 1) nav.push(ui.button({ key: "prev", text: t("previous"), onPress: () => open({ ...route, page: route.page - 1 }) }));
    if (data.length === 20) nav.push(ui.button({ key: "next", text: t("next"), onPress: () => open({ ...route, page: route.page + 1 }) }));
    if (nav.length) nodes.push(ui.row({ ...row, py: 12, justify: "center" }, nav));
    return nodes;
}

function message(label, icon, retry) {
    const nodes = [
        ui.icon(icon, { size: 22, color: retry ? "status-danger" : "icon-weak" }),
        ui.text(label, { color: "text-weak", size: 13, lineHeight: 20, wrap: true, textAlign: "center", role: retry ? "alert" : "status" }),
    ];
    if (retry) nodes.push(ui.button({ key: "retry", text: retry.text, onPress: retry.run }));
    return ui.col({ w: "full", py: 36, px: 16, gap: 10, align: "center" }, nodes);
}

function render(panel, canChat, width, branchPr) {
    const { state, open, t } = panel;
    const route = state.route;
    const ready = state.kind === "ready";
    const pr = route.pr || null;
    const narrow = width < 420;
    const inset = narrow ? 12 : 18;
    const items = ready && !pr ? state.data?.items ?? [] : [];
    const mine = items.filter(client.need);
    const linked = panel.linked ? panel.linked() : null;
    const rows = client.filter(route.tab === "mine" ? mine : items, state.data?.branch, panel.search.Text(), linked?.url);
    const linkable = pr && pr.url ? pr : null;
    const bar = [];
    if (pr) {
        bar.push(seal(pr, t));
    } else {
        bar.push(ui.text(t("panelTitle"), heading));
        if (ready) bar.push(stat(String(rows.length), "text-weak"));
    }
    bar.push(ui.row({ grow: 1 }, []));
    if (!pr && ready && !narrow) {
        const repo = state.data?.items?.[0]?.url.split("/").slice(3, 5).join("/");
        const context = [repo, state.data?.branch].filter(Boolean).join("  /  ");
        if (context) bar.push(ui.text(context, { ...meta, shrink: true, truncate: true, help: context }));
    }
    if (!route.pr && branchPr) {
        bar.push(ui.button({
            key: "follow", text: `#${branchPr.number}`, icon: statusIcon(branchPr), variant: "ghost-muted", size: "small",
            help: t("branchPR"), onPress: () => panel.openPR(branchPr),
        }));
    }
    if (linkable) {
        const isLinked = panel.linkedTo(linkable);
        bar.push(narrow
            ? ui.iconButton({
                key: "link", icon: isLinked ? "check" : "link", label: t(isLinked ? "unlink" : "link"), pressed: isLinked,
                onPress: () => (isLinked ? panel.unlink() : panel.link(linkable)),
            })
            : ui.button({
                key: "link", text: t(isLinked ? "linkedShort" : "link"), icon: isLinked ? "check" : "link",
                help: t(isLinked ? "unlink" : "link"),
                variant: isLinked ? "ghost-muted" : "ghost", size: "small",
                onPress: () => (isLinked ? panel.unlink() : panel.link(linkable)),
            }));
    }
    if (linkable && canChat) bar.push(ui.button({ key: "chat", text: t("chat"), icon: "comment", size: "small", onPress: () => panel.chat(linkable) }));
    if (linkable) bar.push(ui.iconButton({ key: "github", icon: "arrow-up-right", label: t("external"), onPress: () => panel.external(linkable) }));
    bar.push(ui.iconButton({ key: "refresh", icon: "refresh", label: t("refresh"), disabled: state.kind === "loading", onPress: () => open(route) }));
    const header = [ui.row({ ...row, gap: narrow ? 4 : 8 }, bar)];
    if (pr) {
        // The title shows while GitHub answers; its details once the answer is in.
        header.push(ui.text(pr.title || `#${pr.number}`, { ...heading, wrap: true, maxLines: 3, help: pr.title || `#${pr.number}` }));
        if (pr.headRefName) {
            const totals = pr.changedFiles == null ? [] : [changes(pr)];
            const author = ui.text(`@${pr.author?.login || "—"}`, { ...meta, maxW: 145, truncate: true });
            if (narrow) header.push(ui.row(row, [author, ui.row({ grow: 1 }, []), ...totals]), ui.row(row, [branch(pr)]));
            else header.push(ui.row(row, [author, branch(pr), ...totals]));
        }
    }
    const waiting = route.tab === "mine" || route.tab === "open";
    const counts = pr ? { files: pr.changedFiles, comments: pr.attention?.threads.length }
        : waiting ? { mine: mine.length, open: items.length } : {};
    const tabs = pr ? ["summary", "files", "comments"] : ["mine", "open", "merged", "closed"];
    header.push(ui.tabs({
        key: pr ? "detail" : "filters", variant: "underline", size: narrow ? "small" : "normal", value: route.tab,
        items: tabs.map((id) => ({ id, label: t(id), badge: counts[id] ? String(counts[id]) : undefined })),
        onChange: (event) => open({ ...route, tab: event.value, page: 1, landing: false }),
    }));
    if (!route.pr) header.push(ui.col({ w: "full", radius: 7, fill: "surface-1", border: "border-weak", borderWidth: 1 }, [
        ui.field({ key: "search", editor: panel.search, variant: "filter", placeholder: t("search"), label: t("search"), w: "full" }),
    ]));
    const content = state.kind === "loading" ? [message(t("loading"), "clock")]
        : state.kind === "error" ? [message(
            t(errorKey(state.error)),
            "circle-exclamation", { text: t("retry"), run: () => open(route) },
        )]
        : !pr ? list(panel, rows, narrow)
        : route.tab === "summary" ? summary(panel, state.data)
        : page(panel, state.data);
    const prose = pr && route.tab !== "files";
    // Tells whether the top of the page is on screen, only when that changes: `onScroll` would draw
    // the whole page again on every step.
    if (prose && ready) content.unshift(ui.virtualList({
        key: "top", w: "full", scrollY: false, count: 1, estimatedRowHeight: 1, renderRow: () => ui.box({ h: 1 }),
        onVisibleRows: (event) => panel.reachTop(event.last > event.first),
    }));
    return ui.col({ w: "full", h: "full" }, [
        ui.col({ w: "full", gap: 10, px: inset, pt: 14, pb: pr ? 0 : 8 }, header),
        ui.col({
            key: `${panel.id}-${route.tab}-${pr?.number || 0}-${route.page || 1}`, w: "full", grow: 1, minH: 0, scrollY: true,
            px: prose ? inset : inset - 8, pt: prose ? (ready ? 1 : 16) : 4, pb: 20, gap: prose ? 14 : 0,
        }, content),
    ]);
}

module.exports = { render, label, statusIcon, errorKey };
