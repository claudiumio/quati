use super::{HistoryStore, MAX_PER_HOST};

#[test]
fn root_query_and_fragment_urls_respect_the_per_host_cap() {
    let mut query = HistoryStore::open_in_memory().unwrap();
    query.visit("https://other.example/keep", "Keep", false);
    for i in 0..(MAX_PER_HOST + 5) {
        query.visit(&format!("https://example.com/?i={i}"), "Example", false);
    }
    assert_eq!(query.count(), MAX_PER_HOST + 1);

    let mut fragment = HistoryStore::open_in_memory().unwrap();
    for i in 0..(MAX_PER_HOST + 5) {
        fragment.visit(&format!("https://example.com/#i={i}"), "Example", false);
    }
    assert_eq!(fragment.count(), MAX_PER_HOST);
}
