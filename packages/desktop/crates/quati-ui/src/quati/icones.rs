//! Quati: o ícone de cada comando e item de menu, pelo id. O que não está aqui fica sem ícone.

use rune::Icon;
use rune_theme_opencode::icons as ic;

static RELOGIO: Icon = Icon { name: "clock", view: 16.0, body: r#"<path d="M8 1.75A6.25 6.25 0 1 0 8 14.25A6.25 6.25 0 1 0 8 1.75ZM8 4.25V8H11" stroke="currentColor" stroke-width="1.5" fill="none"/>"# };
static ALFINETE: Icon = Icon { name: "pin", view: 16.0, body: r#"<path d="M5 1.75H11M6 1.75V6.5L3.75 9.25H12.25L10 6.5V1.75M8 9.25V12.25M8 13.25V14.75" stroke="currentColor" stroke-width="1.5" fill="none"/>"# };

/// Configurações. O `settings-gear` do tema é um círculo com um anel tracejado, que parece um sol.
pub static ENGRENAGEM: Icon = Icon { name: "settings-gear", view: 16.0, body: r#"<path d="M6.44 3.36L6.63 1.54L9.37 1.54L9.56 3.36L11.24 4.32L12.90 3.58L14.28 5.96L12.80 7.03L12.80 8.97L14.28 10.04L12.90 12.42L11.24 11.68L9.56 12.64L9.37 14.46L6.63 14.46L6.44 12.64L4.76 11.68L3.10 12.42L1.72 10.04L3.20 8.97L3.20 7.03L1.72 5.96L3.10 3.58L4.76 4.32ZM5.9 8A2.1 2.1 0 1 1 10.1 8A2.1 2.1 0 1 1 5.9 8Z" stroke="currentColor" stroke-width="1.5" fill="none"/>"# };

pub fn icone(id: &str) -> Option<&'static Icon> {
    Some(match id {
        "session.new" => &ic::NEW_SESSION,
        "automations.open" => &RELOGIO,
        "pin:pin" | "pin:unpin" => &ALFINETE,
        "pin-up" => &ic::ARROW_UP,
        "pin-down" => &ic::ARROW_DOWN_TO_LINE,
        "session.jumpToMessage" => &ic::COMMENT,
        "session.location.select" => &ic::OUTLINE_WORKTREE,
        "back" | "previous-tab" | "previous-unread" | "message.previous" => &ic::ARROW_LEFT,
        "forward" | "next-tab" | "next-unread" | "message.next" => &ic::ARROW_RIGHT,
        "auto-accept" => &ic::SHIELD,
        "sidebar" => &ic::SIDEBAR,
        "side" => &ic::LAYOUT_RIGHT,
        "settings" | "settings.openWindow" => &ENGRENAGEM,
        "open-project" | "session.cd" => &ic::FOLDER_ADD_LEFT,
        "select-project" | "open-folder" => &ic::FOLDER,
        "sessions" | "find" | "tab.closedSearch" => &ic::MAGNIFYING_GLASS,
        "quick.open" | "open" | "file.open" => &ic::OPEN_FILE,
        "open-background" => &ic::SQUARE_ARROW_TOP_RIGHT,
        "archived" | "session.archive" | "archive" => &ic::ARCHIVE,
        "session.unarchive" | "session.redo" | "reopen-tab" | "reopen-window" | "config.reload" => &ic::OUTLINE_ROTATE_CLOCKWISE,
        "session.compact" => &ic::COLLAPSE,
        "session.undo" => &ic::OUTLINE_UNDO,
        "session.fork" => &ic::FORK,
        "session.branch.choose" => &ic::BRANCH,
        "rename" | "session.title.generate" | "regenerate-title" => &ic::PENCIL_LINE,
        "session.delete" | "delete" => &ic::TRASH,
        "session.export" | "session.exportMarkdown" | "export-menu" | "logs.export" => &ic::ARROW_DOWN_TO_LINE,
        "session.copyID" | "project.copyID" | "copy-menu" => &ic::COPY,
        "agent" | "agent-back" => &ic::TASK,
        "variant" => &ic::BRAIN,
        "model" => &ic::MODELS,
        "model.speed.cycle" | "model.speed.fast" => &ic::CHEVRON_DOUBLE_RIGHT,
        "provider.connect" => &ic::PROVIDERS,
        "mcp.toggle" => &ic::MCP,
        "file.attach" => &ic::PHOTO,
        "context.addSelection" => &ic::OUTLINE_QUOTE,
        "prompt.mode.normal" | "focus" => &ic::PROMPT,
        "prompt.mode.shell" | "prompt.mode.toggle" => &ic::TERMINAL,
        "prompt.stop" => &ic::STOP,
        "background" => &ic::LAYOUT_BOTTOM,
        "close" | "close-tab" | "close-session-tab" => &ic::CLOSE_SMALL,
        "close-others" => &ic::CIRCLE_X,
        "close-right" => &ic::CHEVRON_DOUBLE_RIGHT,
        "home" => &ic::WORKSPACE,
        "feedback" => &ic::SPEECH_BUBBLE,
        "text-rendering.cycle" => &ic::OUTLINE_TEXT,
        "zoom-in" => &ic::OUTLINE_MAGNIFIER_PLUS,
        "zoom-out" => &ic::OUTLINE_MAGNIFIER_MINUS,
        "zoom-reset" => &ic::MAGNIFYING_GLASS,
        "read" => &ic::OUTLINE_EYE,
        "unread" => &ic::DOT_GRID,
        "mute-toggle" => &ic::NOTIFICATIONS,
        "audio-toggle" => &ic::OUTLINE_AUDIO,
        "perf.toggle" | "diag.inspect_capture" | "diag.open_capture" | "diag.save_capture" => &ic::WINDOW_ANALYTICS,
        _ if id.starts_with("model.preset.") => &ic::MODELS,
        _ => return None,
    })
}
