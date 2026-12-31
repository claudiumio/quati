//! A server list the `/` popover offers, cached per server and directory: its fetch, its bounded
//! LRU, and its invalidation. Commands and skills are one of these each.

use std::cell::Cell;
use std::collections::HashMap;
use std::future::Future;

use quati_kit::async_task::AsyncLatest;
use quati_kit::client::Server;
use quati_kit::servers::ServerKey;
use rune::Waker;
use rune::machine::{Attempt, Seq};

use super::wire::{SlotKey, SlotKeyRef};

/// Hard LRU cap on cached `(ServerKey, directory)` slots (preserving the active location).
const MAX_LOCATIONS: usize = 32;

/// A fetch's answer: where it was for, which attempt, and its items (`None` when it failed).
pub(super) type Reply<T> = (ServerKey, String, Attempt, Option<Vec<T>>);

/// Per-`(ServerKey, directory)` fetch state (`packages/client/src/solid/data.ts:1522-1540, 2541-2544`).
#[derive(Clone, Debug, PartialEq)]
pub(super) enum SlotState<T> {
    /// Not yet loaded for this `(server, directory)`.
    Idle,
    /// Invalidated by an update event or `Incoming::Reconnected` while keeping what was loaded
    /// until the refetch lands.
    Stale { items: Vec<T> },
    /// A fetch is in flight; keeps what was loaded while reloading.
    Loading { attempt: Attempt, items: Vec<T> },
    /// Freshly loaded for this `(server, directory)`.
    Loaded { items: Vec<T> },
    /// The last fetch failed; keeps what was loaded without caching an empty list and retries
    /// when `/` reopens or the slot is invalidated.
    Failed { items: Vec<T> },
}

impl<T> SlotState<T> {
    fn items(&self) -> Option<&Vec<T>> {
        match self {
            Self::Idle => None,
            Self::Stale { items } | Self::Loading { items, .. } | Self::Loaded { items } | Self::Failed { items } => Some(items),
        }
    }

    fn take_items(&mut self) -> Vec<T> {
        match std::mem::replace(self, Self::Idle) {
            Self::Idle => Vec::new(),
            Self::Stale { items } | Self::Loading { items, .. } | Self::Loaded { items } | Self::Failed { items } => items,
        }
    }

    fn is_loading(&self) -> bool { matches!(self, Self::Loading { .. }) }

    /// Whether the slot is due a fetch; a failed one only when `/` just opened.
    fn is_due(&self, retry_failed: bool) -> bool {
        match self {
            Self::Idle | Self::Stale { .. } => true,
            Self::Failed { .. } => retry_failed,
            Self::Loading { .. } | Self::Loaded { .. } => false,
        }
    }
}

enum SlotEvent<T> {
    Ensure { retry_failed: bool },
    Answered { attempt: Attempt, result: Option<Vec<T>> },
    Invalidated,
    Superseded,
}

fn step_slot<T>(seq: &mut Seq, state: &mut SlotState<T>, event: SlotEvent<T>) -> Option<Attempt> {
    match event {
        SlotEvent::Ensure { retry_failed } => {
            if !state.is_due(retry_failed) {
                return None;
            }
            let items = state.take_items();
            let attempt = seq.next();
            *state = SlotState::Loading { attempt, items };
            return Some(attempt);
        }
        SlotEvent::Answered { attempt, result } => {
            if !matches!(state, SlotState::Loading { attempt: a, .. } if *a == attempt) {
                return None;
            }
            let prev = state.take_items();
            *state = match result {
                Some(items) => SlotState::Loaded { items },
                None => SlotState::Failed { items: prev },
            };
        }
        SlotEvent::Invalidated => {
            let _ = seq.next();
            put_stale(state);
        }
        SlotEvent::Superseded => {
            if state.is_loading() { put_stale(state); }
        }
    }
    None
}

fn put_stale<T>(state: &mut SlotState<T>) {
    let items = state.take_items();
    if !items.is_empty() { *state = SlotState::Stale { items }; }
}

struct SlotEntry<T> {
    state: SlotState<T>,
    last_used: Cell<u64>,
}

/// What a maintenance sweep did.
pub(super) struct Pruned {
    pub(super) removed: bool,
    shrunk: bool,
}

impl Pruned {
    pub(super) fn any(&self) -> bool { self.removed || self.shrunk }
}

pub(super) struct Catalog<T: Send + 'static> {
    slots: HashMap<SlotKey, SlotEntry<T>>,
    clock: Cell<u64>,
    seq: Seq,
    fetch: AsyncLatest<Reply<T>>,
    /// Whether `fetch` may still be running or holding an untaken answer, so idle ticks skip its
    /// lock without losing a completion.
    fetching: Cell<bool>,
}

impl<T: Send + 'static> Default for Catalog<T> {
    fn default() -> Self {
        Self { slots: HashMap::new(), clock: Cell::default(), seq: Seq::default(), fetch: AsyncLatest::default(), fetching: Cell::new(false) }
    }
}

impl<T: Send + 'static> Catalog<T> {
    pub(super) fn set_waker(&mut self, waker: Waker) {
        self.fetch = AsyncLatest::new(waker);
        self.fetching.set(false);
    }

    pub(super) fn is_fetching(&self) -> bool { self.fetching.get() }

    pub(super) fn state(&self, server: &ServerKey, dir: &str) -> Option<&SlotState<T>> {
        self.slots.get(&(server, dir) as &dyn SlotKeyRef).map(|e| &e.state)
    }

    /// What was last loaded for `(server, dir)`, marking the slot used.
    pub(super) fn items(&self, server: &ServerKey, dir: &str) -> &[T] {
        let Some(entry) = self.slots.get(&(server, dir) as &dyn SlotKeyRef) else { return &[] };
        entry.last_used.set(self.tick());
        entry.state.items().map_or(&[], Vec::as_slice)
    }

    fn tick(&self) -> u64 {
        let n = self.clock.get().wrapping_add(1);
        self.clock.set(n);
        n
    }

    /// The answer that arrived, if any.
    pub(super) fn take(&self) -> Option<Reply<T>> {
        if !self.fetching.get() {
            return None;
        }
        if let Some(got) = self.fetch.take() {
            self.fetching.set(false);
            return Some(got);
        }
        if self.fetch.is_pending() {
            return None;
        }
        // Ask again after observing `!is_pending()` so a worker completing between the two is
        // never dropped in `SlotState::Loading`.
        self.fetching.set(false);
        self.fetch.take()
    }

    /// Applies an answer, returning where it landed when it brought a new list.
    pub(super) fn settle(&mut self, (server, dir, attempt, result): Reply<T>) -> Option<(ServerKey, String)> {
        let tick = self.tick();
        let entry = self.slots.get_mut(&(&server, dir.as_str()) as &dyn SlotKeyRef)?;
        let landed = result.is_some() && matches!(entry.state, SlotState::Loading { attempt: a, .. } if a == attempt);
        step_slot(&mut self.seq, &mut entry.state, SlotEvent::Answered { attempt, result });
        entry.last_used.set(tick);
        landed.then_some((server, dir))
    }

    pub(super) fn needs(&self, server: &ServerKey, dir: &str, retry_failed: bool) -> bool {
        let Some(entry) = self.slots.get(&(server, dir) as &dyn SlotKeyRef) else { return true };
        entry.last_used.set(self.tick());
        entry.state.is_due(retry_failed)
    }

    /// Asks the server for `(key, dir)` through `read`; whether making room dropped another slot.
    pub(super) fn fetch<F>(&mut self, key: &ServerKey, dir: &str, retry_failed: bool, server: Server, read: impl FnOnce(Server, String) -> F + Send + 'static) -> bool
    where
        F: Future<Output = Option<Vec<T>>> + Send + 'static,
    {
        let slot = SlotKey(key.clone(), dir.to_owned());
        for (k, entry) in &mut self.slots {
            if *k != slot { step_slot(&mut self.seq, &mut entry.state, SlotEvent::Superseded); }
        }
        let tick = self.tick();
        let entry = self.slots.entry(slot.clone()).or_insert_with(|| SlotEntry { state: SlotState::Idle, last_used: Cell::default() });
        entry.last_used.set(tick);
        let attempt = step_slot(&mut self.seq, &mut entry.state, SlotEvent::Ensure { retry_failed });
        let evicted = self.evict_lru(&slot);
        let Some(attempt) = attempt else { return evicted };
        self.fetching.set(true);
        let key = key.clone();
        self.fetch.request(dir.to_owned(), move |dir| async move {
            let result = read(server, dir.clone()).await;
            (key, dir, attempt, result)
        });
        evicted
    }

    pub(super) fn invalidate(&mut self, server: &ServerKey, dir: Option<&str>) {
        let dir = dir.filter(|d| !d.is_empty());
        for (k, entry) in &mut self.slots {
            if k.0 == *server && dir.is_none_or(|d| k.1 == d) {
                step_slot(&mut self.seq, &mut entry.state, SlotEvent::Invalidated);
            }
        }
    }

    pub(super) fn has_server(&self, server: &ServerKey) -> bool { self.slots.keys().any(|k| k.0 == *server) }

    pub(super) fn forget_server(&mut self, server: &ServerKey) {
        self.slots.retain(|k, _| k.0 != *server);
        let _ = self.shrink();
    }

    fn evict_lru(&mut self, keep: &SlotKey) -> bool {
        let mut evicted = false;
        while self.slots.len() > MAX_LOCATIONS {
            let Some(victim) = self.slots.iter()
                .filter(|(k, e)| *k != keep && !e.state.is_loading())
                .min_by_key(|(_, e)| e.last_used.get())
                .map(|(k, _)| k.clone())
            else { break };
            self.slots.remove(&victim);
            evicted = true;
        }
        evicted
    }

    fn has_slack(&self) -> bool {
        (self.slots.is_empty() && self.slots.capacity() > 0)
            || self.slots.capacity() > self.slots.len().max(8).saturating_mul(2)
    }

    fn shrink(&mut self) -> bool {
        let slack = self.has_slack();
        if slack { self.slots.shrink_to_fit(); }
        slack
    }

    pub(super) fn has_prunable(&self, keep_server: &dyn Fn(&ServerKey) -> bool, keep_dir: &dyn Fn(&ServerKey, &str) -> bool) -> bool {
        self.has_slack() || self.slots.iter().any(|(k, e)| !keep_server(&k.0) || (!e.state.is_loading() && !keep_dir(&k.0, &k.1)))
    }

    pub(super) fn prune(&mut self, keep_server: &dyn Fn(&ServerKey) -> bool, keep_dir: &dyn Fn(&ServerKey, &str) -> bool) -> Pruned {
        let before = self.slots.len();
        self.slots.retain(|k, e| keep_server(&k.0) && (e.state.is_loading() || keep_dir(&k.0, &k.1)));
        Pruned { removed: self.slots.len() != before, shrunk: self.shrink() }
    }

    pub(super) fn estimated_bytes(&self, items_bytes: fn(&[T], usize) -> usize) -> usize {
        self.slots.iter().fold(
            self.slots.capacity().saturating_mul(size_of::<SlotKey>() + size_of::<SlotEntry<T>>() + 1),
            |total, (k, e)| total.saturating_add(k.1.capacity()).saturating_add(e.state.items().map_or(0, |i| items_bytes(i, i.capacity()))),
        )
    }
}
