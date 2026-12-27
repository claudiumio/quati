//! Why the local service last failed to start, for Home's card. It outlives the attempt that
//! failed, so the reason stays on screen while the next attempts run.

#![forbid(unsafe_code)]

use std::sync::{Mutex, PoisonError};

use quati_servers::sidecar::Event;

static LAST: Mutex<Option<String>> = Mutex::new(None);

pub(super) fn record(event: &Event) {
    let next = match event {
        Event::ConnectFailed { error, .. } => Some(readable(error)),
        Event::ConnectSucceeded { .. } | Event::ProbeSucceeded { .. } => None,
        _ => return,
    };
    *LAST.lock().unwrap_or_else(PoisonError::into_inner) = next;
}

/// The CLI prints its error with a stack trace; only the message helps the person.
fn readable(error: &str) -> String {
    let lines: Vec<&str> = error.lines().filter(|line| !line.trim_start().starts_with("at ")).collect();
    lines.join("\n").trim().to_owned()
}

pub fn failure() -> Option<String> {
    if !super::managed() {
        return None;
    }
    LAST.lock().unwrap_or_else(PoisonError::into_inner).clone()
}

#[cfg(test)]
mod tests {
    #[test]
    fn keeps_the_message_and_drops_the_stack() {
        let error = "Server process exited with code 1\nError: port 31429 is already in use\n    at bind (/$bunfs/root/quati:1:2)\n";
        assert_eq!(super::readable(error), "Server process exited with code 1\nError: port 31429 is already in use");
    }
}
