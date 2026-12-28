use std::ops::Range;

pub(crate) fn numbers(text: &str) -> impl Iterator<Item = Range<usize>> + '_ {
    text.match_indices('#').filter_map(|(start, _)| {
        let before = &text[..start];
        let after = &text[start + 1..];
        if before.chars().next_back().is_some_and(|c| !c.is_whitespace() && !matches!(c, '(' | '[' | '{' | ':' | ',' | '“' | '"'))
            || !matches!(after.as_bytes().first(), Some(b'1'..=b'9'))
        {
            return None;
        }
        let n = after.bytes().take_while(u8::is_ascii_digit).count();
        if n > 10 || after[n..].starts_with(|c: char| c.is_alphanumeric() || c == '_') {
            return None;
        }
        if before.split_whitespace().next_back().is_some_and(|word| {
            word.eq_ignore_ascii_case("issue") || word.eq_ignore_ascii_case("issues")
        }) {
            return None;
        }
        Some(start..start + 1 + n)
    })
}

pub(crate) fn target(label: &str) -> String {
    format!("quati-pr:{}", &label[1..])
}

/// What resting on a `quati-pr:<number>` link says.
pub(crate) fn help(url: &str) -> Option<String> {
    let number = url.strip_prefix("quati-pr:")?;
    (matches!(number.as_bytes().first(), Some(b'1'..=b'9')) && number.len() <= 10 && number.bytes().all(|b| b.is_ascii_digit()))
        .then(|| format!("Pull request #{number}"))
}

#[cfg(test)]
mod tests {
    #[test]
    fn only_prose_references() {
        let text = "Revisão: PR #12, (#34) e #56. Issue #78, #123abc, a#42, #0, https://x/#90";
        let refs: Vec<_> = super::numbers(text).map(|range| &text[range]).collect();
        assert_eq!(refs, ["#12", "#34", "#56"]);
    }

    #[test]
    fn help_names_a_pull_request_link() {
        assert_eq!(super::help("quati-pr:12").as_deref(), Some("Pull request #12"));
        assert_eq!(super::help("quati-pr:12x"), None);
        assert_eq!(super::help("quati-pr:"), None);
        assert_eq!(super::help("https://github.com/o/r/pull/12"), None);
    }
}
