//! 端到端：真正启动编译出的 `roco` 可执行文件。

use std::process::Command;

fn roco(args: &[&str]) -> (bool, String, String) {
    let output = Command::new(env!("CARGO_BIN_EXE_roco"))
        .args(args)
        .output()
        .expect("spawn roco");
    (
        output.status.success(),
        String::from_utf8_lossy(&output.stdout).trim().to_string(),
        String::from_utf8_lossy(&output.stderr).trim().to_string(),
    )
}

#[test]
fn cli_hex_decode() {
    let (ok, stdout, _) = roco(&[
        "bonuses",
        "--hex",
        "0a023800120238081a023809220238002a0238003202380a",
        "--compact",
    ]);
    assert!(ok);
    assert_eq!(
        stdout,
        r#"[{"name":"物攻","value":8},{"name":"魔攻","value":9},{"name":"速度","value":10}]"#
    );
}

#[test]
fn cli_layout_sizes_ok() {
    let (ok, stdout, _) = roco(&["layout", "--sizes", "4,2,3", "--compact"]);
    assert!(ok);
    let doc: serde_json::Value = serde_json::from_str(&stdout).unwrap();
    assert_eq!(doc["report"]["ok"], serde_json::json!(true));
    assert_eq!(doc["clusters"].as_array().unwrap().len(), 3);
}

#[test]
fn cli_invalid_usage_exits_nonzero() {
    let (ok, _, stderr) = roco(&["bonuses"]);
    assert!(!ok);
    assert!(stderr.contains("roco:"));
}

#[test]
fn validate_data_boundaries() {
    let catalog = concat!(
        "@",
        env!("CARGO_MANIFEST_DIR"),
        "/../../src/data/catalog.gen.json"
    );
    let capture = r#"{"meta":{"type":"hatch-backup","playerName":"a","exportedAt":"a","gameId":1},"collections":{"petBackpack":{"items":[]}}}"#;
    let backup = r#"{"type":"roco-toolbox-backup","accounts":[{"accountName":"a","pets":[]}]}"#;
    for (kind, input) in [
        ("catalog", catalog),
        ("capture", capture),
        ("backup", backup),
    ] {
        let (ok, out, err) = roco(&["validate", kind, "--input", input]);
        assert!(ok, "{kind}: {err}");
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&out).unwrap()["kind"],
            kind
        );
        assert!(!roco(&["validate", kind, "--input", "{}"]).0);
    }
    assert!(
        !roco(&[
            "validate",
            "capture",
            "--input",
            &capture.replace("[]", "[null]")
        ])
        .0
    );
    assert!(
        !roco(&[
            "validate",
            "capture",
            "--input",
            &capture.replace("hatch-backup", "other")
        ])
        .0
    );
    assert!(
        !roco(&[
            "validate",
            "backup",
            "--input",
            &backup.replace("accountName", "wrong")
        ])
        .0
    );
    assert!(!roco(&["validate","catalog","--input",r#"{"source":"","fetchedAt":"","dataVersion":"","eggGroupNames":{},"natures":[],"species":[{}],"targetNatures":[]}"#]).0);
}
