//! Each checkout's default branch (`branch.default` of `/api/vcs`): where the server starts a new
//! worktree when no branch is picked, so the draft names it instead of the checked-out branch.
use std::time::Duration;

use quati_kit::project::{VCS_TIMEOUT, VcsHeadInfo};
use quati_kit::servers::ServerKey;
use rustc_hash::FxHashMap;

use crate::App;
use crate::jobs::Apply;

/// Reads after the first one that failed or came before the server's Git plugin loaded.
const RETRIES: u32 = 3;

#[derive(Debug, PartialEq, Eq)]
enum DefaultBranch {
    Loading,
    /// Every read failed or came before the Git plugin loaded: ask again once a plugin or branch
    /// update, or a reconnect, says there may be an answer.
    Unanswered,
    /// `None`: the server knows none, and starts from the checkout's HEAD.
    Known(Option<String>),
}

#[derive(Default)]
pub struct DefaultBranches(FxHashMap<(ServerKey, String), DefaultBranch>);

fn key(server: &ServerKey, dir: &str) -> (ServerKey, String) {
    (server.clone(), quati_servers::home::same_directory_key(dir))
}

impl DefaultBranches {
    pub fn get(&self, server: &ServerKey, dir: &str) -> Option<&str> {
        match self.0.get(&key(server, dir)) {
            Some(DefaultBranch::Known(branch)) => branch.as_deref(),
            _ => None,
        }
    }

    pub fn loading(&self, server: &ServerKey, dir: &str) -> bool {
        self.0.get(&key(server, dir)) == Some(&DefaultBranch::Loading)
    }

    pub fn unanswered(&self, server: &ServerKey, dir: &str) -> bool {
        self.0.get(&key(server, dir)) == Some(&DefaultBranch::Unanswered)
    }

    fn needs(&self, server: &ServerKey, dir: &str) -> bool {
        !dir.is_empty() && !self.0.contains_key(&key(server, dir))
    }

    fn set(&mut self, server: &ServerKey, dir: &str, next: DefaultBranch) {
        self.0.insert(key(server, dir), next);
    }

    /// The server has news of `dir`: a lookup that found no branch is asked again.
    pub(super) fn updated(&mut self, server: &ServerKey, dir: &str) {
        let key = key(server, dir);
        if matches!(self.0.get(&key), Some(DefaultBranch::Unanswered | DefaultBranch::Known(None))) {
            self.0.remove(&key);
        }
    }

    pub(super) fn has_prunable(&self, keep: &dyn Fn(&ServerKey, &str) -> bool) -> bool {
        self.0.iter().any(|((srv, dir), branch)| *branch != DefaultBranch::Loading && !keep(srv, dir))
    }

    pub(super) fn prune(&mut self, keep: &dyn Fn(&ServerKey, &str) -> bool) -> bool {
        let before = self.0.len();
        self.0.retain(|(srv, dir), branch| *branch == DefaultBranch::Loading || keep(srv, dir));
        self.0.len() != before
    }

    #[cfg(feature = "perf-monitor")]
    pub(super) fn estimated_bytes(&self) -> usize {
        let table = self.0.capacity().saturating_mul(size_of::<((ServerKey, String), DefaultBranch)>() + 1);
        self.0.iter().fold(table, |total, ((_, dir), branch)| {
            let name = if let DefaultBranch::Known(Some(name)) = branch { name.capacity() } else { 0 };
            total.saturating_add(dir.capacity()).saturating_add(name)
        })
    }

    pub(super) fn forget(&mut self, server: &ServerKey) {
        self.0.retain(|(srv, _), _| srv != server);
    }
}

/// Loads the default branch of the checkout the open draft's new worktree comes from, once.
pub(super) fn poll(s: &mut App) {
    if !matches!(*rune::Tracked::untracked(&s.route), crate::Route::Draft(_)) || !s.live() || !s.draft_creates() {
        return;
    }
    let (server, dir) = (crate::servers::runtime::active(s).clone(), s.draft_branch_dir().to_owned());
    if !rune::Tracked::untracked(&s.sidebar_inbox.branches).defaults.needs(&server, &dir) {
        return;
    }
    s.sidebar_inbox.branches.defaults.set(&server, &dir, DefaultBranch::Loading);
    load(s, server, dir, 0);
}

fn load(s: &App, server: ServerKey, dir: String, attempt: u32) {
    let delay = if attempt == 0 { Duration::ZERO } else { Duration::from_secs(1 << (attempt - 1)) };
    s.job_after_async(delay, move |srv| async move {
        let path = format!("/api/vcs?location%5Bdirectory%5D={}", crate::switcher::encode(&dir));
        // The draft's folder is Git, so no provider means its plugin hasn't loaded yet.
        let info = srv
            .get_json_within_with(&path, VCS_TIMEOUT, VcsHeadInfo::parse_json_bytes)
            .await
            .ok()
            .filter(|info| info.provider.is_some());
        Box::new(move |s: &mut App, _: &mut rune::Tx| {
            let key = server.clone();
            crate::servers::runtime::with_server(s, &key, |s| {
                let next = match info {
                    Some(info) => DefaultBranch::Known(info.branch_default.filter(|b| !b.is_empty())),
                    None if attempt < RETRIES => return load(s, server, dir, attempt + 1),
                    None => DefaultBranch::Unanswered,
                };
                s.sidebar_inbox.branches.defaults.set(&server, &dir, next);
            });
        }) as Apply
    });
}

/// `plugin.updated` for `dir`: its Git plugin may have loaded. A detached checkout announces no
/// branch then, so this is its only cue. Writes nothing unless a lookup went unanswered.
pub fn plugin_updated(s: &mut App, dir: &str) {
    let server = crate::servers::runtime::active(s).clone();
    if rune::Tracked::untracked(&s.sidebar_inbox.branches).defaults.unanswered(&server, dir) {
        s.sidebar_inbox.branches.defaults.updated(&server, dir);
    }
}
