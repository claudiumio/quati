use super::Redactor;

#[test]
fn bearer_and_basic_redact_after_any_horizontal_whitespace() {
    let redactor = Redactor::new("/home/alice");
    assert_eq!(redactor.redact_str("Bearer  abcdef123456"), "Bearer  <REDACTED>");
    assert_eq!(redactor.redact_str("Basic\tabcdef123456"), "Basic\t<REDACTED>");
    assert_eq!(redactor.redact_str("Bearer abcdef123456"), "Bearer <REDACTED>");
    assert_eq!(redactor.redact_str("Bearer 1234567"), "Bearer 1234567");
}

#[test]
fn bearer_assignments_still_go_through_key_value_redaction() {
    let redactor = Redactor::new("/home/alice");
    assert_eq!(redactor.redact_str("bearer=abcdef123456"), "bearer=<REDACTED>");
}
