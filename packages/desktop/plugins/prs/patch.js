const ui = require("@quati/ui");

let version = 0;

// Index only the expanded file. The two gutters can then be read in any order
// when Rune requests rows after a jump, without walking the patch again.
function prepare(file, first = 0) {
    const lines = file.patch.split("\n");
    if (lines[lines.length - 1] === "") lines.pop();
    const before = new Uint32Array(lines.length);
    const after = new Uint32Array(lines.length);
    const hunks = [];
    let left = 0;
    let right = 0;
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (line[0] === "@") {
            const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
            if (!header) continue;
            left = Number(header[1]);
            right = Number(header[2]);
            hunks.push(i);
            continue;
        }
        if (line[0] === " " || line[0] === "-") before[i] = left++;
        if (line[0] === " " || line[0] === "+") after[i] = right++;
    }
    const start = Math.min(first, lines.length - 1);
    return { filename: file.filename, version: ++version, lines, before, after, hunks, first: start, cursor: start, target: start };
}

const font = { mono: true, size: 12, lineHeight: 19, dir: "ltr" };
const gutter = { ...font, w: 48, shrink: false, textAlign: "end", color: "text-weak", tabular: true };

function row(diff, i) {
    const line = diff.lines[i];
    const status = line[0] === "+" ? "status-success" : line[0] === "-" ? "status-danger"
        : line[0] === "@" ? "status-info" : null;
    return ui.row({ w: "full", minH: 20, gap: 8, px: 6, align: "start", fill: status ? `${status}-bg` : undefined }, [
        ui.text(String(diff.before[i] || ""), gutter),
        ui.text(String(diff.after[i] || ""), gutter),
        ui.text(line, { ...font, grow: 1, minW: 0, shrink: true, wrap: true, selectable: true, color: status || "text-strong" }),
    ]);
}

function render(panel, index) {
    const diff = panel.diff;
    const { lines, hunks } = diff;
    const requested = diff.target;
    function jump(direction) {
        const target = direction > 0 ? hunks.find((i) => i > diff.cursor) : hunks.findLast((i) => i < diff.cursor);
        if (target == null) return;
        diff.cursor = target;
        // Rune scrolls just enough to reveal the target. Include the edits below the header.
        diff.target = direction > 0 ? Math.min(target + 10, lines.length - 1) : target;
        panel.changed.Fire();
    }
    const bar = [ui.text(`${lines.length} ${panel.t("lines")}`, { size: 12, color: "text-weak", grow: 1 })];
    const inline = lines.length <= 12;
    if (!inline && hunks.length > 1) {
        bar.push(
            ui.iconButton({ key: "previous-hunk", icon: "arrow-left", label: panel.t("previousHunk"), help: panel.t("previousHunk"), onPress: () => jump(-1) }),
            ui.iconButton({ key: "next-hunk", icon: "arrow-right", label: panel.t("nextHunk"), help: panel.t("nextHunk"), onPress: () => jump(1) }),
        );
    }
    // Rune accepts at most one million virtual rows per list.
    const stride = Math.max(1, Math.ceil(lines.length / 1_000_000));
    return ui.col({ w: "full", radius: 6, fill: "surface-1" }, [
        ui.row({ w: "full", align: "center", px: 8, h: 32 }, bar),
        ui.virtualList({
            key: `patch-${index}`, version: diff.version, w: "full", scrollY: !inline, h: inline ? undefined : Math.min(480, lines.length * 20),
            count: Math.ceil(lines.length / stride), estimatedRowHeight: 20 * stride,
            scrollToIndex: inline || requested == null ? undefined : Math.floor(requested / stride),
            onVisibleRows(event) {
                diff.first = event.first * stride;
                if (diff.cursor < diff.first || diff.cursor >= event.last * stride) diff.cursor = diff.first;
                // Rune deduplicates scroll destinations until a render omits scrollToIndex.
                if (!inline && requested != null && diff.target === requested) {
                    diff.target = undefined;
                    panel.changed.Fire();
                }
            },
            renderRow(i) {
                if (stride === 1) return row(diff, i);
                const start = i * stride;
                return ui.col({ w: "full" }, lines.slice(start, start + stride).map((_, j) => row(diff, start + j)));
            },
        }),
    ]);
}

module.exports = { prepare, render };
