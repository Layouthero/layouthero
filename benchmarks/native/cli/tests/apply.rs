use std::fs;
use std::process::Command;

#[test]
fn apply_defaults_to_the_loaded_revision_and_rejects_bad_explicit_revisions() {
    let dir = std::env::temp_dir().join(format!("lh-cli-apply-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&dir).unwrap();
    let path = dir.join("document.json");
    let run = |operation: &str, extra: &[&str]| {
        Command::new(env!("CARGO_BIN_EXE_lh-cli"))
            .arg(operation)
            .arg(&path)
            .args(extra)
            .output()
            .unwrap()
    };

    let init = run("init", &[]);
    let apply = run("apply", &[]);
    let saved = fs::read(&path).unwrap();
    let invalid = run("apply", &["invalid"]);
    let stale = run("apply", &["1"]);
    let after_failures = fs::read(&path).unwrap();
    fs::remove_dir_all(dir).unwrap();

    assert!(init.status.success(), "{:?}", init);
    assert!(apply.status.success(), "{:?}", apply);
    assert_eq!(
        lh_core::parse_and_validate_json(std::str::from_utf8(&saved).unwrap())
            .unwrap()
            .manifest
            .revision,
        2
    );
    assert!(!invalid.status.success(), "{:?}", invalid);
    assert!(!stale.status.success(), "{:?}", stale);
    assert_eq!(saved, after_failures);
}
