//! V5-F01: the real binary refuses a project with a required feature it does not know, names it and
//! leaves the file as it was.

use std::{fs, process::Command};

const BIN: &str = env!("CARGO_BIN_EXE_lh-cli");

#[test]
fn a_project_with_an_unknown_required_feature_is_refused_by_name_and_keeps_its_bytes() {
    let dir = std::env::temp_dir().join(format!("lh-v5-f01-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&dir).unwrap();
    let path = dir.join("document.json");
    let run = |operation: &str| {
        Command::new(BIN)
            .arg(operation)
            .arg(&path)
            .output()
            .unwrap()
    };
    assert!(run("init").status.success());

    let text = fs::read_to_string(&path).unwrap();
    let newer = text.replacen(
        "\"manifest\":{",
        "\"manifest\":{\"required_features\":[\"export.settings.1\"],",
        1,
    );
    assert_ne!(newer, text);
    fs::write(&path, &newer).unwrap();

    for operation in ["inspect", "apply"] {
        let out = run(operation);
        let said = format!(
            "{}{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        );
        println!("{operation}: {:?} {said}", out.status.code());
        assert!(!out.status.success(), "{operation}: {said}");
        assert!(said.contains("export.settings.1"), "{operation}: {said}");
        assert_eq!(fs::read_to_string(&path).unwrap(), newer, "{operation}");
    }
    fs::remove_dir_all(dir).unwrap();
}
