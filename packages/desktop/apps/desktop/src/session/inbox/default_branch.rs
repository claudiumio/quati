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

    fn needs(&self, server: &ServerKey, dir: &str) -> bool {
        !dir.is_empty() && !self.0.contains_key(&key(server, dir))
    }

    fn set(&mut self, server: &ServerKey, dir: &str, next: DefaultBranch) {
        self.0.insert(key(server, dir), next);
    }

    /// A cold server answers before its Git plugin loads, then announces the branch: ask again.
    pub(super) fn branch_updated(&mut self, server: &ServerKey, dir: &str) {
        let key = key(server, dir);
        if self.0.get(&key) == Some(&DefaultBranch::Known(None)) {
            self.0.remove(&key);
        }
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
                if info.is_none() && attempt < RETRIES {
                    return load(s, server, dir, attempt + 1);
                }
                let branch = info.and_then(|info| info.branch_default).filter(|b| !b.is_empty());
                s.sidebar_inbox.branches.defaults.set(&server, &dir, DefaultBranch::Known(branch));
            });
        }) as Apply
    });
}
