//! The `/` command popover over the composer, as in Desktop (`suggestions/machine.ts`,
//! `composer/model.ts`'s `slashCommands`): the server's commands for the composer's directory,
//! then the app's own (those with a `/name`), filtered by the draft's first word, and the
//! server's skills in a section of their own.
//! Picking an app command runs it at once; a server command fills in `/name `; a skill puts its
//! pill in the draft. A `/` after a space, where no command can go, lists only skills.

mod catalog;
mod skills;
mod view;
mod wire;

use std::cell::RefCell;
use std::rc::Rc;

use quati_kit::client::Server;
use quati_kit::model::SkillInfo;
use quati_kit::servers::ServerKey;
use rune::{Chord, Mark, MarkRange, TextEdit, Tx, Waker};

use crate::suggestions::Suggest;

pub use skills::{pin_typed_skill, skill_trigger};
pub use view::commands_view;
pub use wire::commands;
use catalog::{Catalog, SlotState};
use skills::Matches;

#[derive(Clone, Debug, PartialEq)]
pub struct Command {
    pub name: String,
    pub description: String,
}

/// The app's `/` commands in the order Desktop registers them: the session's
/// (`use-session-commands.tsx:445-500`), Open file (`:515-522`), the terminal plugin after it
/// (`gui-plugins/src/terminal/renderer.tsx:90`), MCPs (`:655-664`), then the composer's
/// (`composer/commands.tsx:109-162`) and BTW (`gui-plugins/src/btw/renderer.tsx:47`).
const ORDER: [&str; 18] = ["new", "undo", "redo", "compact", "fork", "export", "cd", "open", "terminal", "mcp", "model", "fast", "speed", "connect", "reload", "agent", "btw", "feedback"];

/// One app or plugin `/` command offered alongside the server's commands.
#[derive(Clone, Debug, PartialEq)]
pub struct BuiltinSlashCommand {
    pub id: &'static str,
    pub name: String,
    pub title: String,
    pub description: String,
    /// The strokes of its shortcut here: one for a plain shortcut, more for a chord, none unbound.
    pub keys: Vec<Chord>,
    /// An app or plugin command whose `/name` takes words (`slash.arguments`): picking it types
    /// `/name ` instead of running immediately.
    pub args: bool,
    /// What its argument completes as in the composer (Desktop's `slashComplete`).
    pub complete: Option<quati_kernel::SlashComplete>,
}

/// One row of the popover: a server command, an app command (`builtin`, its id), or a skill.
#[derive(Clone, Debug)]
pub struct Item {
    /// The row's id: the server command's name, `builtin.<id>`, or `skill:<id>`, also its pill's id.
    pub id: String,
    pub name: String,
    /// What the query matches besides the name: an app command's title.
    pub title: String,
    pub description: String,
    /// Its shortcut's strokes here, the user's own or its default: an app command's, or a plugin's.
    pub keys: Vec<Chord>,
    pub builtin: Option<&'static str>,
    /// An app command whose `/name` takes words (`slash.arguments`): picking it types `/name `.
    pub args: bool,
    pub skill: bool,
    /// Precomputed `command-<id>`, `/<name>`, and localized keycaps (populated by `ensure_projection`).
    row_key: String,
    label: String,
    keycaps: Vec<String>,
}

impl PartialEq for Item {
    fn eq(&self, other: &Self) -> bool {
        (&self.id, &self.name, &self.title, &self.description, &self.keys, self.builtin, self.args, self.skill)
            == (&other.id, &other.name, &other.title, &other.description, &other.keys, other.builtin, other.args, other.skill)
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
enum PopoverState {
    #[default]
    Closed,
    Open,
}

impl PopoverState {
    fn observe(&mut self, open: bool) -> bool {
        let just_opened = *self == Self::Closed && open;
        *self = if open { Self::Open } else { Self::Closed };
        just_opened
    }
}

struct Projection {
    stamp: u64,
    locale: &'static str,
    overrides: u64,
    list: Rc<[Item]>,
    arena: quati_search::SearchArena,
    /// The last non-trivial query, whether it asked for skills only, and what it found.
    last_query: Option<(String, bool, Matches)>,
}

#[derive(Default)]
pub struct Slash {
    /// Offline/fixture commands and skills used when no live server is connected.
    fixture: Vec<Command>,
    fixture_skills: Vec<SkillInfo>,
    /// `/api/command` by server and directory, prefetched when the composer enters a directory.
    commands: Catalog<Command>,
    /// `/api/skill` by server and directory, read once `/` opens: its reply carries every
    /// skill's whole text, too heavy to prefetch for each directory.
    skills: Catalog<SkillInfo>,
    popover: PopoverState,
    projection: RefCell<Option<Projection>>,
}

/// The server command list for a consumer sharing the composer's prefetch.
pub enum CommandRead<'a> {
    Pending,
    Loaded(&'a [Command]),
    Failed,
}

impl Slash {
    pub fn command_read(&self, server: &ServerKey, dir: &str) -> CommandRead<'_> {
        match self.commands.state(server, dir) {
            Some(SlotState::Loaded { items }) => CommandRead::Loaded(items),
            Some(SlotState::Failed { .. }) => CommandRead::Failed,
            _ => CommandRead::Pending,
        }
    }

    pub fn set_waker(&mut self, waker: Waker) {
        self.commands.set_waker(waker.clone());
        self.skills.set_waker(waker);
    }

    /// True while a catalog fetch is in flight or waiting to be taken.
    pub fn has_pending_fetch(&self) -> bool { self.commands.is_fetching() || self.skills.is_fetching() }

    /// Loads offline/fixture commands and skills (used when no live server is connected).
    pub fn load_fixture(&mut self, commands: Vec<Command>, skills: Vec<SkillInfo>) {
        self.fixture = commands;
        self.fixture_skills = skills;
        *self.projection.get_mut() = None;
    }

    /// Marks `server`'s cached commands and skills stale when `Incoming::Reconnected` or a
    /// config change arrives (`packages/client/src/solid/data.ts:1522-1540, 2541-2544`).
    pub fn invalidate(&mut self, server: &ServerKey, dir: Option<&str>) {
        self.commands.invalidate(server, dir);
        self.skills.invalidate(server, dir);
    }

    /// Marks only the commands stale (`command.updated`).
    pub fn invalidate_commands(&mut self, server: &ServerKey, dir: Option<&str>) { self.commands.invalidate(server, dir); }

    /// Marks only the skills stale (`skill.updated`).
    pub fn invalidate_skills(&mut self, server: &ServerKey, dir: Option<&str>) { self.skills.invalidate(server, dir); }

    pub fn has_server(&self, server: &ServerKey) -> bool { self.commands.has_server(server) || self.skills.has_server(server) }

    /// Drops everything cached for `server` when its connection is removed or replaced.
    pub fn forget_server(&mut self, server: &ServerKey) {
        self.commands.forget_server(server);
        self.skills.forget_server(server);
        *self.projection.get_mut() = None;
    }

    /// Untracked pre-check whether maintenance pruning would drop dead server/directory slots or slack.
    pub fn has_prunable(&self, keep_server: &dyn Fn(&ServerKey) -> bool, keep_dir: &dyn Fn(&ServerKey, &str) -> bool) -> bool {
        self.commands.has_prunable(keep_server, keep_dir) || self.skills.has_prunable(keep_server, keep_dir)
    }

    /// Drops cached lists for removed servers and inactive directories while keeping active/loading slots.
    pub fn prune_maintenance(&mut self, keep_server: &dyn Fn(&ServerKey) -> bool, keep_dir: &dyn Fn(&ServerKey, &str) -> bool) -> bool {
        let (commands, skills) = (self.commands.prune(keep_server, keep_dir), self.skills.prune(keep_server, keep_dir));
        if commands.removed || skills.removed { *self.projection.get_mut() = None; }
        commands.any() || skills.any()
    }

    /// Approximate heap bytes retained by fixtures, cached catalogs, and the fuzzy projection.
    pub fn estimated_bytes(&self) -> usize {
        let mut total = wire::commands_bytes(&self.fixture, self.fixture.capacity())
            .saturating_add(wire::skills_bytes(&self.fixture_skills, self.fixture_skills.capacity()))
            .saturating_add(self.commands.estimated_bytes(wire::commands_bytes))
            .saturating_add(self.skills.estimated_bytes(wire::skills_bytes));
        if let Ok(guard) = self.projection.try_borrow()
            && let Some(proj) = guard.as_ref()
        {
            total = total.saturating_add(wire::projection_bytes(&proj.list, &proj.arena));
            if let Some((query, _, matches)) = &proj.last_query {
                total = total.saturating_add(query.capacity()).saturating_add(matches.ids.len().saturating_mul(size_of::<usize>()));
            }
        }
        total
    }

    fn active_commands(&self, live: bool, server: &ServerKey, dir: &str) -> &[Command] {
        if live { self.commands.items(server, dir) } else { &self.fixture }
    }

    /// The skills `/` offers in `dir`, as last read (empty until `/` first opens there).
    pub fn active_skills(&self, live: bool, server: &ServerKey, dir: &str) -> &[SkillInfo] {
        if live { self.skills.items(server, dir) } else { &self.fixture_skills }
    }
}

/// Object-safe host boundary for `/` slash commands: catalog lookup, fuzzy ranking, server command
/// fetching, execution, and popover rendering.
pub trait SlashHost {
    /// Read-only access to the slash command cache/fetcher (must not dirty `Tracked` cells).
    fn slash(&self) -> &Slash;
    /// Mutable access to the slash command cache/fetcher.
    fn slash_mut(&mut self) -> &mut Slash;

    /// Read-only access to the composer suggestion state (used to read the active `/` query and
    /// highlight).
    fn slash_suggest(&self) -> &Suggest;

    /// Active composer editor (read).
    fn slash_composer(&self) -> &TextEdit;
    /// Active composer editor (write), cleared or filled with `/name ` when a command is picked.
    fn slash_composer_mut(&mut self) -> &mut TextEdit;

    /// Active server key that cached slash commands belong to.
    fn slash_server_key(&self) -> ServerKey {
        ServerKey::sidecar()
    }
    /// Directory of the active session or draft for `/api/command` queries.
    fn slash_directory(&self) -> String;
    /// Whether the host is backed by a live server (rather than an offline fixture).
    fn slash_is_live(&self) -> bool {
        self.slash_live_server().is_some()
    }
    /// Whether the active view has a live composer ready to prefetch `/api/command` for its folder.
    fn slash_prefetch_ready(&self) -> bool {
        false
    }
    /// Live Quati server connection, when connected.
    fn slash_live_server(&self) -> Option<Server> {
        None
    }

    /// Monotonic version stamp covering built-in/plugin slash commands, keybinds, locale, and
    /// active composer session/directory context. Returning `0` disables stamp-gated reuse.
    fn builtin_slash_stamp(&self) -> u64 {
        0
    }
    /// Built-in app and plugin `/` commands currently offered by the host.
    fn builtin_slash_commands(&self) -> Vec<BuiltinSlashCommand> {
        Vec::new()
    }
    /// Executes a no-argument built-in or plugin command by `id`.
    fn run_builtin_command(&mut self, id: &str, tx: &mut Tx) {
        let _ = (id, tx);
    }
    /// Executes an argument-taking command by `id` with trimmed `args`.
    fn run_slash_command(&mut self, id: &str, args: &str, tx: &mut Tx) {
        let _ = (id, args, tx);
    }
    /// Refreshes suggestion list highlights after server slash commands land.
    fn refresh_slash_suggestions(&mut self, tx: &mut Tx) {
        let _ = tx;
    }
}

/// `parseSlashCommand`: the name after a leading `/` and the trimmed rest.
pub fn parse_slash(text: &str) -> Option<(&str, &str)> {
    let rest = text.strip_prefix('/')?;
    let end = rest.find(char::is_whitespace).unwrap_or(rest.len());
    Some((&rest[..end], rest[end..].trim()))
}

/// The query the open commands list filters by: the word after a draft's `/`, or what the
/// commands menu's search field holds.
pub fn slash_query(host: &dyn SlashHost) -> Option<String> {
    host.slash_suggest().state.commands().map(|l| l.query.clone())
}

/// Every `/` command, as Desktop lists them (`composer/model.ts:261-291`): the server's, then
/// the app's in Desktop's order ([`ORDER`]), each with its description only (none for
/// `/new` and `/terminal`) and its keys. The skills come after the last command.
pub fn slash_list(host: &dyn SlashHost) -> Vec<Item> {
    let server_key = host.slash_server_key();
    let dir = host.slash_directory();
    let server = host.slash().active_commands(host.slash_is_live(), &server_key, &dir).iter().map(|c| Item {
        id: c.name.clone(),
        name: c.name.clone(),
        title: c.name.clone(),
        description: rune::text::collapse_whitespace(&c.description).into_owned(),
        keys: Vec::new(),
        builtin: None,
        args: false,
        skill: false,
        row_key: String::new(),
        label: String::new(),
        keycaps: Vec::new(),
    });
    let mut own: Vec<Item> = host
        .builtin_slash_commands()
        .into_iter()
        .map(|c| Item {
            id: format!("builtin.{}", c.id),
            name: c.name,
            title: c.title,
            description: rune::text::collapse_whitespace_owned(c.description),
            keys: c.keys,
            builtin: Some(c.id),
            args: c.args,
            skill: false,
            row_key: String::new(),
            label: String::new(),
            keycaps: Vec::new(),
        })
        .collect();
    own.sort_by_key(|c| ORDER.iter().position(|n| *n == c.name).unwrap_or(ORDER.len()));
    server.chain(own).chain(skills::items(host.slash().active_skills(host.slash_is_live(), &server_key, &dir))).collect()
}

fn ensure_projection(host: &dyn SlashHost) {
    let stamp = host.builtin_slash_stamp();
    let locale = quati_i18n::locale().id();
    let overrides = quati_ui::keymap::overrides::version();
    if stamp != 0
        && host.slash().projection.borrow().as_ref().is_some_and(|p| p.stamp == stamp && p.locale == locale && p.overrides == overrides)
    {
        return;
    }
    let mut list = slash_list(host);
    let mut cache = host.slash().projection.borrow_mut();
    if stamp == 0 && cache.as_ref().is_some_and(|p| p.locale == locale && p.list.as_ref() == list.as_slice()) {
        return;
    }
    // Each key on its own row (`2 * i` the name, `2 * i + 1` the title), so a fuzzy match never
    // runs from one into the other (`co` isn't in "mcp" then "Toggle MCPs"), and a command
    // ranks by its better key, as fuzzysort's `keys` do.
    let mut arena = quati_search::SearchArena::default();
    for row in &mut list {
        row.row_key = format!("command-{}", row.id);
        row.label = format!("/{}", row.name);
        row.keycaps = quati_ui::keymap::sequence::caps(&row.keys);
        arena.push(&row.name);
        arena.push(&row.title);
    }
    *cache = Some(Projection { stamp, locale, overrides, list: Rc::from(list), arena, last_query: None });
}

/// Returns the shared projection and the rows `query` finds in it, best first: commands then
/// skills, or only skills for a `/` inside the text.
fn resolve_matches(host: &dyn SlashHost, query: &str) -> Option<(Rc<[Item]>, Matches)> {
    ensure_projection(host);
    let only_skills = host.slash_suggest().state.skills_only();
    let mut cache = host.slash().projection.borrow_mut();
    let proj = cache.as_mut()?;
    if let Some((q, only, matches)) = &proj.last_query
        && q == query
        && *only == only_skills
    {
        return Some((Rc::clone(&proj.list), matches.clone()));
    }
    let matches = skills::find(query, only_skills, &proj.list, &proj.arena);
    proj.last_query = Some((query.to_owned(), only_skills, matches.clone()));
    Some((Rc::clone(&proj.list), matches))
}

/// Cached full `/` command list shared via `Rc<[Item]>`, reusing `Slash::projection` while
/// `SlashHost::builtin_slash_stamp` and server commands stay unchanged.
pub fn slash_list_shared(host: &dyn SlashHost) -> Rc<[Item]> {
    ensure_projection(host);
    host.slash()
        .projection
        .borrow()
        .as_ref()
        .map_or_else(|| Rc::<[Item]>::from([]), |p| Rc::clone(&p.list))
}

/// The commands the query finds by name or title, best first, as Desktop's `commandList`
/// filters them (`editor/interaction.ts:336-340`: fuzzysort over `trigger` and `title`); all
/// of them, in order, for no query.
pub fn slash_items(host: &dyn SlashHost) -> Vec<Item> {
    let Some(query) = host.slash_suggest().state.commands().map(|l| l.query.as_str()) else {
        return Vec::new();
    };
    let Some((list, matches)) = resolve_matches(host, query) else { return Vec::new() };
    matches.ids.iter().map(|&i| list[i].clone()).collect()
}

/// Matching `/` command row IDs for the active query without cloning full `Item` metadata.
pub fn slash_item_ids(host: &dyn SlashHost) -> Vec<String> {
    let Some(query) = host.slash_suggest().state.commands().map(|l| l.query.as_str()) else {
        return Vec::new();
    };
    let Some((list, matches)) = resolve_matches(host, query) else { return Vec::new() };
    matches.ids.iter().map(|&i| list[i].id.clone()).collect()
}

pub fn slash_active(host: &dyn SlashHost) -> Option<String> {
    host.slash_suggest().state.commands().and_then(|l| l.active.id()).map(str::to_owned)
}

/// A picked command (`onSuggestionSelect`, then `draft.setText`): an app command that takes
/// no words clears the draft, unless it came from the commands menu, and runs; any other
/// fills in `/name `, before the draft's words when the menu picked it. A skill's pill takes
/// the place of the `/query`.
pub fn pick_command(host: &mut dyn SlashHost, id: &str, menu: bool, tx: &mut Tx) {
    let Some(item) = slash_list_shared(host).iter().find(|c| c.id == id).cloned() else { return };
    if item.skill {
        skills::insert_pill(host.slash_composer_mut(), &item, menu);
        return;
    }
    if let Some(command) = item.builtin.filter(|_| !item.args) {
        if !menu {
            let composer = host.slash_composer_mut();
            let len = composer.text.len();
            composer.set_selection(0, len);
            composer.insert("");
        }
        host.run_builtin_command(command, tx);
        return;
    }
    let composer = host.slash_composer_mut();
    let len = composer.text.len();
    let trimmed_start = composer.text.trim_start();
    let trim_start = len - trimmed_start.len();
    let trimmed = trimmed_start.trim_end();
    let trim_end = trim_start + trimmed.len();
    let prefix = format!("/{} ", item.name);
    let (text, shifted_marks) = if menu && trim_start < trim_end {
        let marks: Vec<MarkRange> = composer
            .pills()
            .filter(|(r, _)| r.start >= trim_start && r.end <= trim_end)
            .map(|(r, id)| {
                let start = prefix.len() + (r.start - trim_start);
                let end = prefix.len() + (r.end - trim_start);
                MarkRange::new(start..end, Mark::Pill(id.to_owned()))
            })
            .collect();
        (format!("{prefix}{trimmed}"), marks)
    } else {
        (prefix, Vec::new())
    };
    composer.undo_group(|c| {
        c.set_selection(0, len);
        c.insert(&text);
        if !shifted_marks.is_empty() {
            c.set_marks(shifted_marks);
        }
    });
}

/// A sent `/name` naming an app command and no server one runs it, and the draft clears; a
/// command that takes words runs with the rest (`parseClientSlashCommand`).
pub fn run_slash(host: &mut dyn SlashHost, text: &str, tx: &mut Tx) -> bool {
    let Some((name, words)) = parse_slash(text.trim()) else { return false };
    let server_key = host.slash_server_key();
    let dir = host.slash_directory();
    if host.slash().active_commands(host.slash_is_live(), &server_key, &dir).iter().any(|c| c.name == name) {
        return false;
    }
    let Some(item) = slash_list_shared(host).iter().find(|c| c.builtin.is_some() && c.name == name).cloned() else {
        return false;
    };
    if item.args {
        let Some(command) = item.builtin else { return false };
        let composer = host.slash_composer_mut();
        let len = composer.text.len();
        composer.set_selection(0, len);
        composer.insert("");
        host.run_slash_command(command, words, tx);
        return true;
    }
    if !words.is_empty() {
        return false;
    }
    pick_command(host, &item.id, false, tx);
    true
}

/// Takes in fetched catalogs, prefetches `/api/command` whenever the composer enters a directory
/// or `/` opens, so both the popover and pasted/submitted `/commands` dispatch accurately
/// (`packages/client/src/solid/data.ts:1522-1540, 2541-2544`), and reads `/api/skill` once `/` opens.
pub fn poll_commands(host: &mut dyn SlashHost, tx: &mut Tx) -> bool {
    let open = host.slash_suggest().state.commands().is_some();
    // Taken without writing, so an idle tick never dirties the host's slot.
    let (commands, skills) = (host.slash().commands.take(), host.slash().skills.take());
    let mut changed = false;
    if commands.is_some() || skills.is_some() {
        let at = (host.slash_server_key(), host.slash_directory());
        let slash = host.slash_mut();
        let settled = [commands.and_then(|r| slash.commands.settle(r)), skills.and_then(|r| slash.skills.settle(r))];
        if settled.iter().any(Option::is_some) { *slash.projection.get_mut() = None; }
        changed = settled.iter().flatten().any(|landed| *landed == at);
        if changed && open {
            tx.instant();
            host.refresh_slash_suggestions(tx);
        }
    }
    let just_opened = if open != (host.slash().popover == PopoverState::Open) {
        host.slash_mut().popover.observe(open)
    } else {
        false
    };
    if !host.slash_is_live() || (!open && !host.slash_prefetch_ready()) {
        return changed;
    }
    let (key, dir) = (host.slash_server_key(), host.slash_directory());
    let want_commands = host.slash().commands.needs(&key, &dir, just_opened);
    let want_skills = open && host.slash().skills.needs(&key, &dir, just_opened);
    if !want_commands && !want_skills { return changed; }
    let Some(server) = host.slash_live_server() else { return changed };
    let slash = host.slash_mut();
    let mut evicted = false;
    if want_commands {
        evicted |= slash.commands.fetch(&key, &dir, just_opened, server.clone(), wire::fetch_commands);
    }
    if want_skills {
        evicted |= slash.skills.fetch(&key, &dir, just_opened, server, wire::fetch_skills);
    }
    if evicted { *slash.projection.get_mut() = None; }
    changed
}

/// A `/name args` draft naming a known command: the name and the arguments.
pub fn slash_command(host: &dyn SlashHost, text: &str) -> Option<(String, String)> {
    let (name, args) = parse_slash(text)?;
    let server_key = host.slash_server_key();
    let dir = host.slash_directory();
    host.slash()
        .active_commands(host.slash_is_live(), &server_key, &dir)
        .iter()
        .any(|c| c.name == name)
        .then(|| (name.to_owned(), args.to_owned()))
}
