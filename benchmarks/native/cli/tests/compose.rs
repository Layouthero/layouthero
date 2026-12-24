//! Real binary tests: `lh-cli compose` (ED35 / D61). The subcommand runs the same
//! `compose_for_cli` the UI shares, on a fake mixed Latin + Hebrew fixture.

use std::process::Command;

const BIN: &str = env!("CARGO_BIN_EXE_lh-cli");
const FIXTURE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/fixtures/compose-mixed.txt");

fn run(args: &[&str]) -> std::process::Output {
    Command::new(BIN).args(args).output().unwrap()
}

#[test]
fn compose_emits_composition_and_bidi_levels_for_mixed_text() {
    let out = run(&["--json", "compose", FIXTURE]);
    assert!(
        out.status.success(),
        "compose failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    let body: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(body["ok"], true);
    let compose = &body["compose"];
    assert_eq!(compose["logical"], "abc \u{05E9}\u{05DC}\u{05D5}\u{05DD}");
    assert!(compose["contours"].as_u64().unwrap() > 0);
    assert_eq!(compose["fallback_ids"][0], "noto-sans-hebrew-3.001");
    assert_eq!(compose["missing"].as_array().unwrap().len(), 0);
    assert_eq!(compose["bidi"]["base_level"], 0);
    assert_eq!(
        compose["bidi"]["levels"],
        serde_json::json!([0, 0, 0, 0, 1, 1, 1, 1])
    );
}

#[test]
fn compose_direction_flag_changes_the_base_level() {
    let out = run(&["--json", "compose", FIXTURE, "--direction", "rtl"]);
    assert!(out.status.success());
    let body: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(body["compose"]["bidi"]["base_level"], 1);
}

#[test]
fn compose_human_output_and_usage_list_the_command() {
    let out = run(&["compose", FIXTURE]);
    assert!(out.status.success());
    let text = String::from_utf8_lossy(&out.stdout);
    assert!(text.contains("composed"), "{text}");
    assert!(text.contains("missing glyphs: 0"), "{text}");
    let help = run(&["--help"]);
    assert!(
        String::from_utf8_lossy(&help.stderr).contains("compose <text-file>"),
        "usage must document compose"
    );
}

#[test]
fn compose_rejects_bad_input_with_a_json_error_and_leaves_other_commands_alone() {
    let out = run(&["--json", "compose", FIXTURE, "--direction", "up"]);
    assert!(!out.status.success());
    let err: serde_json::Value = serde_json::from_slice(&out.stderr).unwrap();
    assert_eq!(err["error"]["code"], "INVALID_INPUT");
    let gone =
        std::env::temp_dir().join(format!("lh-compose-missing-{}.txt", uuid::Uuid::new_v4()));
    let missing = run(&["--json", "compose", gone.to_str().unwrap()]);
    let err: serde_json::Value = serde_json::from_slice(&missing.stderr).unwrap();
    assert_eq!(err["error"]["code"], "NOT_FOUND");
    let none = run(&["--json", "compose"]);
    assert!(!none.status.success());
    let unknown = run(&["--json", "frobnicate"]);
    let err: serde_json::Value = serde_json::from_slice(&unknown.stderr).unwrap();
    assert_eq!(err["error"]["code"], "INVALID_INPUT");
}
