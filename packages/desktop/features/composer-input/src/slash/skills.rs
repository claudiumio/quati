//! The skills in the `/` list: their rows, where they rank among the commands, the `/` inside a
//! draft that offers only them, and the pill a pick puts in the draft.

use std::ops::Range;
use std::rc::Rc;

use quati_kit::model::SkillInfo;
use rune::TextEdit;

use super::{Item, SlashHost, parse_slash};

/// Rows a query found, as indices into the projection.
#[derive(Clone)]
pub(super) struct Matches {
    pub(super) ids: Rc<[usize]>,
    /// How many of `ids` are skills, together at one end of the list.
    pub(super) skills: usize,
    /// The skills come before the commands.
    pub(super) skills_first: bool,
}

impl Matches {
    /// Where the skills are among the rows.
    pub(super) fn section(&self) -> Range<usize> {
        if self.skills_first { 0..self.skills } else { self.ids.len() - self.skills..self.ids.len() }
    }
}

pub(super) fn items(skills: &[SkillInfo]) -> impl Iterator<Item = Item> + '_ {
    skills.iter().map(|s| Item {
        id: format!("skill:{}", s.id),
        name: s.id.clone(),
        title: s.name.clone(),
        description: rune::text::collapse_whitespace(&s.description).into_owned(),
        keys: Vec::new(),
        builtin: None,
        args: false,
        skill: true,
        row_key: String::new(),
        label: String::new(),
        keycaps: Vec::new(),
    })
}

/// The rows `query` finds, best first: the commands and then the skills. Skills lead only when
/// one starts with the query and no command does, so `/how` and Return picks the `how` skill
/// rather than a command titled "Show…".
///
/// Inside the text (`only_skills`) a skill must hold the query as typed: a path such as `/tmp`
/// is likelier there, and a loose match would take its Return.
pub(super) fn find(query: &str, only_skills: bool, list: &[Item], arena: &quati_search::SearchArena) -> Matches {
    let ranked: Vec<usize> = if query.is_empty() {
        (0..list.len()).collect()
    } else {
        let mut seen = vec![false; list.len()];
        arena
            .query(query, list.len() * 2)
            .into_iter()
            .map(|r| r / 2)
            .filter(|&i| !std::mem::replace(&mut seen[i], true))
            .collect()
    };
    let needle = query.to_lowercase();
    let (mut skills, mut commands): (Vec<usize>, Vec<usize>) = ranked.into_iter().partition(|&i| list[i].skill);
    if only_skills {
        commands.clear();
        skills.retain(|&i| list[i].name.to_lowercase().contains(&needle));
    }
    let starts = |ids: &[usize]| ids.iter().any(|&i| list[i].name.to_lowercase().starts_with(&needle));
    let skills_first = !commands.is_empty() && !starts(&commands) && starts(&skills);
    let count = skills.len();
    let ids = if skills_first { skills.into_iter().chain(commands).collect() } else { commands.into_iter().chain(skills).collect() };
    Matches { ids, skills: count, skills_first }
}

/// The `/` before the caret and the word after it, inside a draft: after a space or a line break,
/// never at the start, where `/` is a command. A second `/` makes it a path.
pub fn skill_trigger(before: &str) -> Option<(usize, &str)> {
    let at = before.rfind(char::is_whitespace).map(|i| i + before[i..].chars().next().map_or(0, char::len_utf8))?;
    let word = before[at..].strip_prefix('/')?;
    (!word.contains('/')).then_some((at, word))
}

/// The skill's pill in place of the `/query`, with a space after it; before the draft's words
/// when the menu picked it.
pub(super) fn insert_pill(composer: &mut TextEdit, item: &Item, menu: bool) {
    let len = composer.text.len();
    let caret = composer.text.floor_char_boundary(composer.range().1.min(len));
    let range = if menu {
        0..0
    } else if let Some((at, _)) = skill_trigger(&composer.text[..caret]) {
        at..caret
    } else if composer.text.starts_with('/') && !composer.text.contains(char::is_whitespace) {
        0..len
    } else {
        caret..caret
    };
    composer.undo_group(|c| {
        c.replace_with_pill(range, item.id.clone(), &item.label);
        c.insert(" ");
        if menu {
            let end = c.text.len();
            c.set_selection(end, end);
        }
    });
}

/// A draft that starts with a skill's `/name` typed or pasted rather than picked gets its pill, so
/// sending it runs the skill as picking it does. A command of that name wins.
pub fn pin_typed_skill(host: &mut dyn SlashHost) {
    let found = {
        let text = &host.slash_composer().text;
        let start = text.len() - text.trim_start().len();
        let Some((name, _)) = parse_slash(&text[start..]) else { return };
        if name.is_empty() || host.slash_composer().pills().any(|(r, _)| r.start <= start && start < r.end) {
            return;
        }
        let list = super::slash_list_shared(host);
        if list.iter().any(|c| !c.skill && c.name == name) {
            return;
        }
        let Some(item) = list.iter().find(|c| c.skill && c.name == name).cloned() else { return };
        (start..start + 1 + name.len(), item)
    };
    let (range, item) = found;
    let composer = host.slash_composer_mut();
    composer.replace_with_pill(range, item.id, &item.label);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn skill(id: &str) -> Item {
        let info = SkillInfo { id: id.into(), name: id.into(), description: String::new(), path: String::new() };
        let mut item = items(&[info]).next().expect("one row");
        item.label = format!("/{id}");
        item
    }

    fn command(name: &str, title: &str) -> Item {
        Item { id: name.into(), name: name.into(), title: title.into(), skill: false, ..skill(name) }
    }

    fn found(query: &str, only_skills: bool, list: &[Item]) -> Vec<String> {
        let mut arena = quati_search::SearchArena::default();
        for row in list {
            arena.push(&row.name);
            arena.push(&row.title);
        }
        find(query, only_skills, list, &arena).ids.iter().map(|&i| list[i].id.clone()).collect()
    }

    fn picked(text: &str, caret: usize, menu: bool) -> String {
        let mut edit = TextEdit::new(text);
        edit.set_selection(caret, caret);
        insert_pill(&mut edit, &skill("how"), menu);
        edit.text.clone()
    }

    #[test]
    fn a_pick_replaces_only_the_query() {
        assert_eq!(picked("/ho", 3, false), "/how ");
        assert_eq!(picked("read a/b then /ho", 17, false), "read a/b then /how ");
        assert_eq!(picked("keep these words", 16, true), "/how keep these words");
        // The caret left the query before the pick: nothing typed is lost.
        assert_eq!(picked("keep /ho", 2, false), "ke/how ep /ho");
    }

    #[test]
    fn a_slash_inside_the_text_is_a_skill_unless_its_a_path() {
        assert_eq!(skill_trigger("fix it /ho"), Some((7, "ho")));
        assert_eq!(skill_trigger("fix it\n/"), Some((7, "")));
        assert_eq!(skill_trigger("open /tmp/x"), None);
        assert_eq!(skill_trigger("either/or"), None);
        assert_eq!(skill_trigger("/ho"), None);
    }

    #[test]
    fn skills_follow_the_commands_unless_only_a_skill_starts_with_the_query() {
        let list = [command("review", "Review"), command("export", "Show export"), skill("how"), skill("review-pr")];
        assert_eq!(found("", false, &list), ["review", "export", "skill:how", "skill:review-pr"]);
        assert_eq!(found("rev", false, &list), ["review", "skill:review-pr"]);
        assert_eq!(found("how", false, &list), ["skill:how", "export"]);
        assert_eq!(found("how", true, &list), ["skill:how"]);
        assert!(found("tmp", true, &list).is_empty());
    }
}
