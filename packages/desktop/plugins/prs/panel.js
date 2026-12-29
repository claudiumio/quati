const ui = require("@quati/ui");
const client = require("./client");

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

// The words a GitHub failure shows: the ones we name, and the rest as unavailable.
function errorKey(error) {
    return ["timeout", "install", "login", "repository"].includes(error) ? error : "unavailable";
}

// The state icon of a pull request, for the strip, the header and the session header button.
function statusIcon(pr) {
    const look = statuses[client.stateOf(pr)];
    return look ? look[0] : "pull-request";
}

// A tab's label in the strip: GitHub's state icon, then the same words the tab is titled with,
// so the strip measures what it draws.
function label(pr, number, title) {
    const look = number == null ? null : statuses[client.stateOf(pr)] || null;
    return ui.row(
        { key: number == null ? "pr-label-list" : `pr-label-${number}`, shrink: true, minW: 0, gap: 6, align: "center", help: title },
        [
            ui.icon(look ? look[0] : "pull-request", { size: 16, color: look ? look[1] : "text-muted" }),
            ui.text(title, { ...labelText, tabular: number != null }),
        ]
    );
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
    for (const pr of rows) {
        const current = client.current(pr, state.data?.branch);
        const look = statuses[client.stateOf(pr)] || statuses.open;
        const info = [
            ui.text(`@${pr.author?.login || "—"}`, { ...meta, truncate: true, maxW: narrow ? 112 : 166 }),
        ];
        if (client.stateOf(pr) === "draft") info.push(stat(t("draft"), "text-weak"));
        const checks = checksIcon(pr, t);
        if (checks) info.push(checks);
        if (current) info.push(stat(t("current"), "text-interactive"));
        if (!narrow) info.push(branch(pr));
        const details = [
            ui.row(row, [numberChip(pr), ...info]),
            ui.text(pr.title, { size: 14, lineHeight: 20, weight: "medium", color: "text-strong", wrap: true, maxLines: 3, help: pr.title }),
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
    if (!rows.length) nodes.push(message(t(state.data?.items?.length ? "noResults" : "empty"), "pull-request"));
    if (state.data?.items?.length === 100) nodes.push(ui.text(t("limit"), { ...meta, pad: 10, wrap: true }));
    return nodes;
}

function checks(panel, items) {
    const { state, t } = panel;
    const expanded = state.expanded === "checks";
    const counts = [];
    const labels = [];
    const details = [];
    for (const group of Object.keys(groups)) {
        const matches = items.filter((item) => client.checkGroup(item) === group);
        if (!matches.length) continue;
        const [icon, color] = groups[group];
        const tip = `${t(group)}: ${matches.length}`;
        labels.push(tip);
        counts.push(ui.row({ align: "center", gap: 4, help: tip }, [
            ui.icon(icon, { size: 14, color }), stat(String(matches.length), "text-base"),
        ]));
        if (!expanded) continue;
        for (const check of matches) {
            details.push(ui.row({ ...row, py: 3, px: 10 }, [
                ui.icon(icon, { size: 14, color }),
                ui.text(check.name || check.context, { ...flex, size: 13, wrap: true }),
                ui.text(t(group), { ...meta, help: check.conclusion || check.state || check.status }),
            ]));
        }
    }
    return ui.col({ w: "full", gap: 4, radius: 7, fill: "surface-1", pb: expanded ? 8 : 0 }, [
        ui.row({
            ...row, ...interactive, key: "checks", px: 10, h: 38, label: `${t("checks")} · ${labels.join(", ")}`,
            onPress: () => panel.toggle("checks"),
        }, [
            ui.icon(expanded ? "chevron-down" : "chevron-right", { size: 14, color: "icon-base" }),
            ui.text(t("checks"), { ...flex, weight: "medium", truncate: true }), ...counts,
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

function note(author, detail, body, options) {
    const { t, at, state, color, tags } = options || {};
    const head = [
        ui.icon("comment", { size: 15, color: "icon-weak" }),
        ui.text(`@${author || "—"}`, { weight: "medium", color: "text-strong", truncate: true, shrink: true, minW: 0, help: author || "" }),
    ];
    if (state) head.push(ui.text(state, { ...meta, color: color || "text-weak", weight: "medium" }));
    if (tags?.length) head.push(...tags.map(([icon, tone, label]) => tag(icon, tone, label)));
    head.push(ui.row({ grow: 1 }, []));
    const when = at ? stamp(at, t) : null;
    if (when) head.push(when);
    const nodes = [ui.row({ ...row, align: "center", gap: 8 }, head)];
    if (detail) nodes.push(ui.text(detail, { ...meta, wrap: true }));
    if (body) nodes.push(ui.markdown({ source: body, size: 13, lineHeight: 20, w: "full" }));
    return ui.col({ w: "full", gap: 6 }, nodes);
}

// A review's verdict with its own colour, and its body when the reviewer wrote one.
function reviewNote(item, t) {
    const state = reviews[item.state] ? t(reviews[item.state]) : item.state;
    return note(item.author, null, item.body, { t, at: item.at, state, color: tones[item.state] });
}

// A commit between the conversation's comments, as GitHub's timeline draws it.
function commitNote(item, t) {
    const when = stamp(item.at, t);
    const head = [
        ui.icon("commit", { size: 15, color: "icon-weak" }),
        ui.text(`@${item.author || "—"}`, { weight: "medium", color: "text-strong", truncate: true, shrink: true, minW: 0, help: item.author || "" }),
        ui.text(String(item.oid || "").slice(0, 7), { ...meta, mono: true, tabular: true, shrink: false, help: item.oid || "" }),
        ui.row({ grow: 1 }, []),
    ];
    if (when) head.push(when);
    return ui.col({ w: "full", gap: 4 }, [
        ui.row({ ...row, align: "center", gap: 8 }, head),
        ui.text(item.title || "", { size: 13, lineHeight: 20, weight: "medium", color: "text-strong", wrap: true }),
    ]);
}

function section(label) {
    return ui.text(label, { ...heading, size: 14, lineHeight: 20 });
}

function summary(panel, pr) {
    const { t } = panel;
    const nodes = [ui.row(row, [
        ui.icon("file-document", { size: 15, color: "icon-weak" }),
        ui.text(`${t("files")} · ${pr.changedFiles}`, { ...flex, weight: "medium" }), changes(pr),
    ])];
    if (pr.reviewDecision) nodes.push(ui.text(t(reviews[pr.reviewDecision] || "required"), { ...meta, weight: "medium" }));
    if (pr.statusCheckRollup?.length) nodes.push(checks(panel, pr.statusCheckRollup));
    if (pr.body) nodes.push(line(), section(t("description")), ui.markdown({ source: pr.body, size: 14, lineHeight: 21, w: "full" }));
    const events = client.timeline(pr);
    nodes.push(line(), section(`${t("discussion")} · ${events.length}`));
    events.forEach((item, index) => {
        if (index) nodes.push(line());
        if (item.kind === "commit") nodes.push(commitNote(item, t));
        else if (item.kind === "review") nodes.push(reviewNote(item, t));
        else nodes.push(note(item.author, null, item.body, { t, at: item.at }));
    });
    return nodes;
}

function page(panel, data) {
    const { state, open, t } = panel;
    const route = state.route;
    const comments = route.tab === "comments";
    const nodes = [];
    if (!data.length) nodes.push(message(t(comments && route.page === 1 ? "noComments" : "emptyPage"), comments ? "comment" : "file-document"));
    data.forEach((item, index) => {
        if (index) nodes.push(line());
        if (comments) {
            const lineNo = item.line ?? item.original_line;
            const detail = `${item.path}${lineNo != null ? ":" + lineNo : ""}`;
            const tags = [];
            if (item.resolved === true) tags.push(["circle-check", "status-success", t("resolved")]);
            else if (item.resolved === false) tags.push(["comment", "text-weak", t("unresolved")]);
            if (item.outdated) tags.push(["clock", "text-weak", t("outdated")]);
            nodes.push(note(item.author, detail, item.body, { t, at: item.created_at, tags }));
            return;
        }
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
    const pr = ready && route.tab === "summary" ? state.data : route.pr || null;
    const narrow = width < 420;
    const inset = narrow ? 12 : 18;
    const rows = ready && !pr ? client.filter(state.data?.items ?? [], state.data?.branch, panel.search.Text()) : [];
    const linkable = pr && pr.url ? pr : null;
    const bar = [];
    if (pr) {
        bar.push(numberChip(pr));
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
                key: "link", icon: isLinked ? "check" : "plus", label: t(isLinked ? "unlink" : "link"), pressed: isLinked,
                onPress: () => (isLinked ? panel.unlink() : panel.link(linkable)),
            })
            : ui.button({
                key: "link", text: t(isLinked ? "unlink" : "link"), icon: isLinked ? "check" : "plus",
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
        if (ready) {
            const look = statuses[client.stateOf(pr)] || null;
            const info = [];
            if (look) info.push(ui.icon(look[0], { size: 15, color: look[1] }), stat(t(look[2]), look[1]));
            info.push(ui.text(`@${pr.author?.login || "—"}`, { ...meta, maxW: 145, truncate: true }));
            if (panel.linkedTo(pr)) info.push(stat(t("linkedShort"), "text-interactive"));
            if (!narrow && pr.headRefName) info.push(branch(pr));
            header.push(ui.row(row, info));
            if (narrow && pr.headRefName) header.push(ui.row(row, [branch(pr)]));
        }
    }
    const tabs = pr ? ["summary", "files", "comments"] : ["open", "merged", "closed"];
    header.push(ui.tabs({
        key: pr ? "detail" : "filters", variant: "underline", size: narrow ? "small" : "normal", value: route.tab,
        items: tabs.map((id) => ({ id, label: t(id) })),
        onChange: (event) => open({ ...route, tab: event.value, page: 1 }),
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
        : route.tab === "summary" ? summary(panel, pr)
        : page(panel, state.data);
    const prose = pr && route.tab !== "files";
    return ui.col({ w: "full", h: "full" }, [
        ui.col({ w: "full", gap: 10, px: inset, pt: 14, pb: pr ? 0 : 8 }, header),
        ui.col({
            key: `${panel.id}-${route.tab}-${pr?.number || 0}-${route.page || 1}`, w: "full", grow: 1, minH: 0, scrollY: true,
            px: prose ? inset : inset - 8, pt: prose ? 16 : 4, pb: 20, gap: prose ? 14 : 0,
        }, content),
    ]);
}

module.exports = { render, label, statusIcon, errorKey };
