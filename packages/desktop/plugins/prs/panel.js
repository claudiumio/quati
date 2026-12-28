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
const statuses = {
    open: ["pull-request", "status-success", "openState", "status-success-bg"],
    draft: ["pull-request", "text-weak", "draft", "surface-1"],
    merged: ["branch", "status-info", "mergedState", "status-info-bg"],
    closed: ["circle-x", "status-danger", "closedState", "status-danger-bg"],
};
const reviews = {
    APPROVED: "approved", REVIEW_REQUIRED: "required", CHANGES_REQUESTED: "changes",
    COMMENTED: "commented", DISMISSED: "dismissed", PENDING: "pending",
};
const groups = {
    failed: ["circle-x", "status-danger"], pending: ["clock", "status-warning"],
    passed: ["circle-check", "status-success"], skipped: ["circle-ban-sign", "text-weak"],
};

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

// The pull request's number, tinted by the state it is in, so a list reads by status before it
// reads by title.
function numberChip(pr, tab) {
    const status = statuses[pr.isDraft && tab === "open" ? "draft" : tab];
    return ui.box({ key: `num-${pr.number}`, shrink: false, radius: 5, fill: status[3], px: 5, py: 1 }, [
        ui.text(`#${pr.number}`, {
            size: 12, lineHeight: 18, weight: "semibold", mono: true, tabular: true, color: status[1],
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
    const from = state.route.tab;
    const nodes = [];
    for (const pr of rows) {
        const current = from === "open" && client.current(pr, state.data?.branch);
        const status = statuses[pr.isDraft && from === "open" ? "draft" : from];
        const info = [
            ui.text(`@${pr.author?.login || "—"}`, { ...meta, truncate: true, maxW: narrow ? 112 : 166 }),
        ];
        if (pr.isDraft && from === "open") info.push(stat(t("draft"), "text-weak"));
        if (current) info.push(stat(t("current"), "text-interactive"));
        if (!narrow) info.push(branch(pr));
        const details = [
            ui.row(row, [numberChip(pr, from), ...info]),
            ui.text(pr.title, { size: 14, lineHeight: 20, weight: "medium", color: "text-strong", wrap: true, maxLines: 3, help: pr.title }),
        ];
        if (narrow) details.push(ui.row(row, [branch(pr)]));
        if (nodes.length) nodes.push(line());
        nodes.push(ui.row({
            ...interactive, key: `pr-${pr.number}`, w: "full", px: 10, py: 12, gap: 10,
            fill: current ? "accent-subtle" : undefined, label: `${pr.title} #${pr.number} · ${t(status[2])}`,
            onPress: () => panel.open({ tab: "summary", pr, from }),
        }, [
            ui.icon(status[0], { size: 17, color: status[1], mt: 2, help: t(status[2]) }),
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
        const label = `${t(group)}: ${matches.length}`;
        labels.push(label);
        counts.push(ui.row({ align: "center", gap: 4, help: label }, [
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

function note(author, detail, body) {
    const nodes = [ui.row(row, [
        ui.icon("comment", { size: 15, color: "icon-weak" }),
        ui.text(`@${author || "—"}`, { weight: "medium", color: "text-strong", wrap: true }),
    ])];
    if (detail) nodes.push(ui.text(detail, { ...meta, wrap: true }));
    if (body) nodes.push(ui.markdown({ source: body, size: 13, lineHeight: 20, w: "full" }));
    return ui.col({ w: "full", gap: 6 }, nodes);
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
    const notes = [...pr.comments, ...pr.reviews].sort((a, b) => {
        const left = a.createdAt || a.submittedAt || "";
        const right = b.createdAt || b.submittedAt || "";
        return left < right ? -1 : left > right ? 1 : 0;
    });
    nodes.push(line(), section(`${t("discussion")} · ${notes.length}`));
    notes.forEach((item, index) => {
        if (index) nodes.push(line());
        nodes.push(note(item.author?.login, reviews[item.state] ? t(reviews[item.state]) : item.state, item.body));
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
            nodes.push(note(item.author, `${item.path}${item.line ? ":" + item.line : ""}`, item.body));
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
        if (!item.patch || client.truncated(item.patch)) {
            nodes.push(message(t(item.patch ? "largePatch" : "noPatch"), "file-document", {
                text: t("external"), run: () => panel.external({ url: `${route.pr.url}/files` }),
            }));
            return;
        }
        nodes.push(ui.code({ key: `patch-${index}`, content: item.patch, language: "diff", wrap: true, w: "full", maxLines: 30 }));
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
    const pr = ready && route.tab === "summary" ? state.data : route.pr?.title ? route.pr : null;
    const narrow = width < 420;
    const inset = narrow ? 12 : 18;
    const rows = ready && !pr ? client.filter(state.data?.items ?? [], state.data?.branch, panel.search.Text()) : [];
    const bar = [];
    if (route.pr) {
        bar.push(ui.iconButton({ key: "back", icon: "arrow-left", label: t("back"), onPress: () => open({ tab: route.from }) }));
        bar.push(pr ? numberChip(pr, pr.isDraft ? "draft" : pr.state?.toLowerCase() || route.from)
            : stat(`#${route.pr.number}`, "text-weak"));
    } else {
        bar.push(ui.text("Pull requests", heading));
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
            key: "follow", text: `#${branchPr.number}`, icon: "pull-request", variant: "ghost-muted", size: "small",
            help: t("branchPR"), onPress: () => open({ tab: "summary", pr: branchPr, from: route.tab }),
        }));
    }
    if (pr) {
        const isLinked = panel.linkedTo(pr);
        bar.push(narrow
            ? ui.iconButton({
                key: "link", icon: isLinked ? "check" : "plus", label: t(isLinked ? "unlink" : "link"), pressed: isLinked,
                onPress: () => (isLinked ? panel.unlink() : panel.link(pr)),
            })
            : ui.button({
                key: "link", text: t(isLinked ? "unlink" : "link"), icon: isLinked ? "check" : "plus",
                variant: isLinked ? "ghost-muted" : "ghost", size: "small",
                onPress: () => (isLinked ? panel.unlink() : panel.link(pr)),
            }));
    }
    if (pr && canChat) bar.push(ui.button({ key: "chat", text: t("chat"), icon: "comment", size: "small", onPress: () => panel.chat(pr) }));
    if (pr) bar.push(ui.iconButton({ key: "github", icon: "arrow-up-right", label: t("external"), onPress: () => panel.external(pr) }));
    bar.push(ui.iconButton({ key: "refresh", icon: "refresh", label: t("refresh"), disabled: state.kind === "loading", onPress: () => open(route) }));
    const header = [ui.row({ ...row, gap: narrow ? 4 : 8 }, bar)];
    if (pr) {
        const status = statuses[pr.isDraft ? "draft" : pr.state?.toLowerCase() || route.from];
        header.push(ui.text(pr.title, { ...heading, wrap: true, maxLines: 3, help: pr.title }));
        const info = [
            ui.icon(status[0], { size: 15, color: status[1] }), stat(t(status[2]), status[1]),
            ui.text(`@${pr.author?.login || "—"}`, { ...meta, maxW: 145, truncate: true }),
        ];
        if (panel.linkedTo(pr)) info.push(stat(t("linkedShort"), "text-interactive"));
        if (!narrow) info.push(branch(pr));
        header.push(ui.row(row, info));
        if (narrow) header.push(ui.row(row, [branch(pr)]));
    }
    const tabs = pr ? ["summary", "files", "comments"] : ["open", "merged", "closed"];
    if (!route.pr || pr) header.push(ui.tabs({
        key: pr ? "detail" : "filters", variant: "underline", size: narrow ? "small" : "normal", value: route.tab,
        items: tabs.map((id) => ({ id, label: t(id) })),
        onChange: (event) => open({ ...route, tab: event.value, page: 1 }),
    }));
    if (!route.pr) header.push(ui.col({ w: "full", radius: 7, fill: "surface-1", border: "border-weak", borderWidth: 1 }, [
        ui.field({ key: "search", editor: panel.search, variant: "filter", placeholder: t("search"), label: t("search"), w: "full" }),
    ]));
    const content = state.kind === "loading" ? [message(t("loading"), "clock")]
        : state.kind === "error" ? [message(
            t(["timeout", "install", "login", "repository"].includes(state.error) ? state.error : "unavailable"),
            "circle-exclamation", { text: t("retry"), run: () => open(route) },
        )]
        : !pr ? list(panel, rows, narrow)
        : route.tab === "summary" ? summary(panel, pr)
        : page(panel, state.data);
    const prose = pr && route.tab !== "files";
    return ui.col({ w: "full", h: "full" }, [
        ui.col({ w: "full", gap: 10, px: inset, pt: 14, pb: pr ? 0 : 8 }, header),
        ui.col({
            key: `${route.tab}-${pr?.number || 0}-${route.page || 1}`, w: "full", grow: 1, minH: 0, scrollY: true,
            px: prose ? inset : inset - 8, pt: prose ? 16 : 4, pb: 20, gap: prose ? 14 : 0,
        }, content),
    ]);
}

module.exports = { render };
