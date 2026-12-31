//! The skills in the `/` list: their rows, where they rank among the commands, and their pills.

use quati_kit::async_task::AsyncLatest;
use quati_kit::client::Server;
use quati_kit::integration::location_query;
use quati_kit::model::SkillInfo;
use quati_kit::servers::ServerKey;
use rune::{TextEdit, Waker};

use super::{Item, SlashHost, parse_slash};

/// The skills of the directory `/` last opened in (or the fixture's), read again at each opening.
#[derive(Default)]
pub(super) struct Skills {
    pub(super) list: Vec<SkillInfo>,
    at: Option<(ServerKey, String)>,
    fetch: AsyncLatest<((ServerKey, String), Option<Vec<SkillInfo>>)>,
    pub(super) loading: bool,
}

impl Skills {
    pub(super) fn set_waker(&mut self, waker: Waker) {
        self.fetch = AsyncLatest::new(waker);
        self.loading = false;
    }

    pub(super) fn active(&self, live: bool, server: &ServerKey, dir: &str) -> &[SkillInfo] {
        if live && !self.at.as_ref().is_some_and(|(s, d)| s == server && d == dir) { &[] } else { &self.list }
    }

    pub(super) fn read(&mut self, server: Server, key: ServerKey, dir: String) {
        self.loading = true;
        self.fetch.request((key, dir), move |at| async move {
            let path = format!("/api/skill{}", location_query((!at.1.is_empty()).then_some(at.1.as_str())));
            let list = server.get_ready_json_with(&path, SkillInfo::parse_skills_bytes).await.ok();
            (at, list)
        });
    }
}

/// Takes in a read that answered; a failed one keeps what was there.
pub(super) fn land(host: &mut dyn SlashHost) -> bool {
    if !host.slash().skills.loading {
        return false;
    }
    let Some((at, list)) = host.slash().skills.fetch.take() else { return false };
    let slash = host.slash_mut();
    slash.skills.loading = false;
    let Some(list) = list else { return false };
    (slash.skills.list, slash.skills.at) = (list, Some(at));
    *slash.projection.get_mut() = None;
    true
}

pub(super) fn item(s: &SkillInfo) -> Item {
    Item {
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
    }
}

/// `found` with the skills after the commands, or before them when only a skill starts with the
/// query (`/how` is the `how` skill, not a command titled "Show…"). Inside the text (`only`) a
/// skill must hold the query as typed, so Return in `/tmp` never picks a loose match.
pub(super) fn rank(query: &str, only: bool, list: &[Item], mut found: Vec<usize>) -> Vec<usize> {
    let query = query.to_lowercase();
    let name = |i: usize| list[i].name.to_lowercase();
    if only {
        return (0..list.len()).filter(|&i| list[i].skill && name(i).contains(&query)).collect();
    }
    let starts = |skill: bool| found.iter().any(|&i| list[i].skill == skill && name(i).starts_with(&query));
    let skills_first = starts(true) && !starts(false);
    found.sort_by_key(|&i| list[i].skill != skills_first);
    found
}

/// The `/` before the caret and the word after it, inside a draft: after whitespace, never at the
/// start, where `/` is a command. A second `/` makes it a path.
pub fn skill_trigger(composer: &TextEdit) -> Option<(usize, &str)> {
    let caret = composer.text.floor_char_boundary(composer.range().1.min(composer.text.len()));
    let before = &composer.text[..caret];
    let word = before.rsplit(char::is_whitespace).next()?;
    let at = caret - word.len();
    let query = word.strip_prefix('/').filter(|q| at > 0 && !q.contains('/'))?;
    (!composer.pills().any(|(r, _)| r.start <= at && at < r.end)).then_some((at, query))
}

/// The skill's pill and a space in place of the `/query`, or before the draft's words when the
/// menu picked it.
pub(super) fn insert_pill(composer: &mut TextEdit, item: &Item, menu: bool) {
    let caret = composer.range().1;
    let range = match skill_trigger(composer) {
        _ if menu => 0..0,
        Some((at, query)) => at..at + 1 + query.len(),
        None if composer.text.starts_with('/') && !composer.text.contains(char::is_whitespace) => 0..composer.text.len(),
        None => caret..caret,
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

/// Gives a draft's leading `/name` its pill when it was typed, not picked, and names a skill and
/// no command.
pub fn pin_typed_skill(host: &mut dyn SlashHost) {
    let composer = host.slash_composer();
    let start = composer.text.len() - composer.text.trim_start().len();
    let Some((name, _)) = parse_slash(&composer.text[start..]) else { return };
    if composer.pills().any(|(r, _)| r.start == start) {
        return;
    }
    let list = super::slash_list_shared(host);
    // The skills are last, so a command of the same name is found first.
    let Some(item) = list.iter().find(|c| c.name == name).filter(|c| c.skill) else { return };
    let range = start..start + 1 + name.len();
    host.slash_composer_mut().replace_with_pill(range, item.id.clone(), &item.label);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(name: &str, skill: bool) -> Item {
        let info = SkillInfo { id: name.into(), name: name.into(), description: String::new(), path: String::new() };
        Item { skill, label: format!("/{name}"), ..item(&info) }
    }

    fn draft(text: &str, caret: usize) -> TextEdit {
        let mut edit = TextEdit::new(text);
        edit.set_selection(caret, caret);
        edit
    }

    #[test]
    fn a_pick_replaces_only_the_query() {
        for (text, caret, menu, want) in [
            ("/ho", 3, false, "/how "),
            ("read a/b then /ho", 17, false, "read a/b then /how "),
            ("keep these words", 16, true, "/how keep these words"),
            // The caret left the query before the pick: nothing typed is lost.
            ("keep /ho", 2, false, "ke/how ep /ho"),
        ] {
            let mut edit = draft(text, caret);
            insert_pill(&mut edit, &row("how", true), menu);
            assert_eq!(edit.text, want);
        }
    }

    #[test]
    fn a_slash_inside_the_text_is_a_skill_unless_its_a_path() {
        for (text, want) in [("fix it /ho", Some((7, "ho"))), ("fix it\n/", Some((7, ""))), ("open /tmp/x", None), ("either/or", None), ("/ho", None)] {
            assert_eq!(skill_trigger(&draft(text, text.len())), want, "{text}");
        }
    }

    #[test]
    fn skills_follow_the_commands_unless_only_a_skill_starts_with_the_query() {
        let list = [row("review", false), row("show", false), row("how", true), row("review-pr", true)];
        assert_eq!(rank("rev", false, &list, vec![3, 0]), [0, 3]);
        assert_eq!(rank("how", false, &list, vec![1, 2]), [2, 1]);
        assert_eq!(rank("how", true, &list, vec![]), [2]);
        assert_eq!(rank("", true, &list, vec![]), [2, 3]);
    }
}
