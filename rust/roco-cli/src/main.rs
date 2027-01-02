//! `roco` 命令行：把 Rust 领域内核作为可独立运行的校验 / 解码工具。
//!
//! ```text
//! roco layout --sizes 4,2
//! roco layout --input layout.json
//! roco bonuses --hex 0a023800120238081a023809220238002a0238003202380a
//! roco bonuses --item @item.json
//! roco bonuses --sanitize '[{"name":"生命","value":9}]'
//! roco gender --species '{"genderRatio":{"male":8,"female":2}}'
//! roco display-name --species @species.json --fallback 未知精灵
//! ```

mod validate;
use std::path::Path;
use std::process::ExitCode;

use roco_domain::{
    arrange_clusters, build_cluster_offsets, can_produce_gender, check_layout, gender_factor_of,
    gender_share_of, individual_bonuses_from_raw_hex, individual_bonuses_of_item, is_skewed_gender,
    sanitize_individual_bonuses, species_display_name, Gender, NestPosition, Species,
    RUST_KERNEL_VERSION,
};
use serde::Deserialize;
use serde_json::{json, Value};

const USAGE: &str = "\
roco —— 小布助手 Rust 领域内核 CLI

用法:
  roco layout --sizes 4,2                  按窝数密排并编组，输出布局与校验报告
  roco validate <catalog|capture|backup> --input <json|@file>  校验图鉴、抓包导出或助手备份
  roco layout --input <json|@file>         校验已有布局；文档可含 sizes / clusters / intendedPairs
  roco bonuses --hex <hex>                 从 rawFields.bytes[\"14\"] 解个体加成
  roco bonuses --item <json|@file>         解析一条精灵条目（优先 individualBonuses，回退 raw）
  roco bonuses --sanitize <json|@file>     清洗 individualBonuses 数组
  roco gender --species <json|@file>       输出物种的公/母比例、折算系数与路线可用性
  roco display-name --species <json|@file> --fallback <名字>
  roco version | --help

layout / bonuses / gender 加 --compact 可输出单行 JSON。";

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LayoutDoc {
    #[serde(default)]
    sizes: Option<Vec<usize>>,
    #[serde(default)]
    clusters: Option<Vec<Vec<NestPosition>>>,
    #[serde(default)]
    intended_pairs: Vec<(NestPosition, NestPosition)>,
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match run(&args) {
        Ok(output) => {
            println!("{output}");
            ExitCode::SUCCESS
        }
        Err(message) => {
            eprintln!("roco: {message}");
            ExitCode::from(2)
        }
    }
}

fn run(args: &[String]) -> Result<String, String> {
    let Some(command) = args.first().map(String::as_str) else {
        return Ok(USAGE.to_string());
    };
    let rest = &args[1..];
    match command {
        "help" | "--help" | "-h" => Ok(USAGE.to_string()),
        "version" | "--version" | "-V" => Ok(format!(
            "roco {} (roco-domain {RUST_KERNEL_VERSION})",
            RUST_KERNEL_VERSION
        )),
        "validate" => validate::run(rest),
        "layout" => cmd_layout(rest),
        "bonuses" => cmd_bonuses(rest),
        "gender" => cmd_gender(rest),
        "display-name" => cmd_display_name(rest),
        other => Err(format!("未知子命令 `{other}`；试 `roco --help`")),
    }
}

fn take_value(args: &[String], index: &mut usize, flag: &str) -> Result<String, String> {
    *index += 1;
    args.get(*index)
        .cloned()
        .ok_or_else(|| format!("{flag} 需要一个值"))
}

/// 读取 JSON 参数：`@文件` 从文件读；否则先按内联 JSON 解析，失败再按文件路径读。
fn load_json(input: &str) -> Result<Value, String> {
    if let Some(path) = input.strip_prefix('@') {
        let text = std::fs::read_to_string(path).map_err(|e| format!("读取 {path} 失败：{e}"))?;
        return serde_json::from_str(&text).map_err(|e| format!("{path} 不是合法 JSON：{e}"));
    }
    match serde_json::from_str::<Value>(input) {
        Ok(value) => Ok(value),
        Err(inline_error) => {
            if Path::new(input).is_file() {
                let text = std::fs::read_to_string(input)
                    .map_err(|e| format!("读取 {input} 失败：{e}"))?;
                serde_json::from_str(&text).map_err(|e| format!("{input} 不是合法 JSON：{e}"))
            } else {
                Err(format!(
                    "参数既不是合法 JSON（{inline_error}），也不是文件路径"
                ))
            }
        }
    }
}

fn print_json<T: serde::Serialize>(value: &T, pretty: bool) -> Result<String, String> {
    if pretty {
        serde_json::to_string_pretty(value)
    } else {
        serde_json::to_string(value)
    }
    .map_err(|e| format!("序列化 JSON 失败：{e}"))
}

fn cmd_layout(args: &[String]) -> Result<String, String> {
    let mut sizes_flag: Option<String> = None;
    let mut input_flag: Option<String> = None;
    let mut pretty = true;
    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--sizes" => sizes_flag = Some(take_value(args, &mut i, "--sizes")?),
            "--input" => input_flag = Some(take_value(args, &mut i, "--input")?),
            "--pretty" => pretty = true,
            "--compact" => pretty = false,
            other => return Err(format!("layout 不认识的参数 `{other}`")),
        }
        i += 1;
    }
    let doc: LayoutDoc = match input_flag {
        Some(input) => {
            let value = load_json(&input)?;
            serde_json::from_value(value).map_err(|e| format!("布局文档格式错误：{e}"))?
        }
        None => LayoutDoc::default(),
    };
    let sizes: Option<Vec<usize>> = match sizes_flag {
        Some(raw) => {
            let mut parsed = Vec::new();
            for piece in raw.split(',') {
                let piece = piece.trim();
                if piece.is_empty() {
                    return Err(format!("--sizes 含空项：`{raw}`"));
                }
                parsed.push(
                    piece
                        .parse::<usize>()
                        .map_err(|_| format!("--sizes 项 `{piece}` 不是非负整数"))?,
                );
            }
            Some(parsed)
        }
        None => doc.sizes.clone(),
    };
    let clusters = match sizes {
        Some(sizes) => {
            let raw: Vec<Vec<NestPosition>> = sizes
                .iter()
                .map(|size| build_cluster_offsets(*size))
                .collect();
            arrange_clusters(&raw)
        }
        None => doc.clusters.unwrap_or_default(),
    };
    let report = check_layout(&clusters, &doc.intended_pairs);
    print_json(&json!({"clusters": clusters, "report": report}), pretty)
}

fn cmd_bonuses(args: &[String]) -> Result<String, String> {
    let mut hex_flag: Option<String> = None;
    let mut item_flag: Option<String> = None;
    let mut sanitize_flag: Option<String> = None;
    let mut pretty = true;
    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--hex" => hex_flag = Some(take_value(args, &mut i, "--hex")?),
            "--item" => item_flag = Some(take_value(args, &mut i, "--item")?),
            "--sanitize" => sanitize_flag = Some(take_value(args, &mut i, "--sanitize")?),
            "--compact" => pretty = false,
            other => return Err(format!("bonuses 不认识的参数 `{other}`")),
        }
        i += 1;
    }
    let provided = [
        hex_flag.is_some(),
        item_flag.is_some(),
        sanitize_flag.is_some(),
    ]
    .iter()
    .filter(|set| **set)
    .count();
    if provided != 1 {
        return Err("bonuses 需要且只能提供一个：--hex / --item / --sanitize".to_string());
    }
    if let Some(hex) = hex_flag {
        let list = individual_bonuses_from_raw_hex(Some(&hex));
        return print_json(&list, pretty);
    }
    if let Some(item) = item_flag {
        let value = load_json(&item)?;
        let parsed = individual_bonuses_of_item(&value);
        return print_json(&parsed, pretty);
    }
    let value = load_json(&sanitize_flag.unwrap_or_default())?;
    let sanitized = sanitize_individual_bonuses(&value);
    print_json(&sanitized, pretty)
}

fn cmd_gender(args: &[String]) -> Result<String, String> {
    let mut species_flag: Option<String> = None;
    let mut pretty = true;
    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--species" => species_flag = Some(take_value(args, &mut i, "--species")?),
            "--compact" => pretty = false,
            "--pretty" => pretty = true,
            other => return Err(format!("gender 不认识的参数 `{other}`")),
        }
        i += 1;
    }
    let raw = species_flag.ok_or_else(|| "缺少 --species".to_string())?;
    let value = load_json(&raw)?;
    let species: Species =
        serde_json::from_value(value).map_err(|e| format!("物种 JSON 格式错误：{e}"))?;
    let side = |gender: Gender| {
        json!({
            "share": gender_share_of(Some(&species), gender),
            "factor": gender_factor_of(Some(&species), gender),
            "canProduce": can_produce_gender(Some(&species), gender),
        })
    };
    let output = json!({
        "skewed": is_skewed_gender(Some(&species)),
        "male": side(Gender::Male),
        "female": side(Gender::Female),
    });
    print_json(&output, pretty)
}

fn cmd_display_name(args: &[String]) -> Result<String, String> {
    let mut species_flag: Option<String> = None;
    let mut fallback = String::new();
    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--species" => species_flag = Some(take_value(args, &mut i, "--species")?),
            "--fallback" => fallback = take_value(args, &mut i, "--fallback")?,
            other => return Err(format!("display-name 不认识的参数 `{other}`")),
        }
        i += 1;
    }
    let raw = species_flag.ok_or_else(|| "缺少 --species".to_string())?;
    let value = load_json(&raw)?;
    let entry: Species =
        serde_json::from_value(value).map_err(|e| format!("物种 JSON 格式错误：{e}"))?;
    Ok(species_display_name(Some(&entry), &fallback))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run_lines(args: &[&str]) -> Result<String, String> {
        let owned: Vec<String> = args.iter().map(|s| s.to_string()).collect();
        run(&owned)
    }

    #[test]
    fn version_and_help() {
        assert_eq!(
            run_lines(&["version"]).unwrap(),
            format!("roco {RUST_KERNEL_VERSION} (roco-domain {RUST_KERNEL_VERSION})")
        );
        assert!(run_lines(&["--help"]).unwrap().contains("roco layout"));
        assert!(run_lines(&[]).unwrap().contains("用法:"));
    }

    #[test]
    fn bonuses_hex() {
        let out = run_lines(&[
            "bonuses",
            "--hex",
            "0a023800120238081a023809220238002a0238003202380a",
            "--compact",
        ])
        .unwrap();
        assert_eq!(
            out,
            r#"[{"name":"物攻","value":8},{"name":"魔攻","value":9},{"name":"速度","value":10}]"#
        );
    }

    #[test]
    fn bonuses_item_reads_file() {
        // 写到工作区 target/ 下，避免受限环境里系统临时目录不可写。
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../target");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(format!("roco-cli-test-{}.json", std::process::id()));
        std::fs::write(
            &path,
            r#"{"rawFields":{"bytes":{"14":["0a023800120238081a023809220238002a0238003202380a"]}}}"#,
        )
        .unwrap();
        let arg = format!("@{}", path.display());
        let out = run_lines(&["bonuses", "--item", &arg, "--compact"]).unwrap();
        let _ = std::fs::remove_file(&path);
        assert_eq!(
            out,
            r#"[{"name":"物攻","value":8},{"name":"魔攻","value":9},{"name":"速度","value":10}]"#
        );
    }

    #[test]
    fn bonuses_sanitize_inline() {
        let out = run_lines(&[
            "bonuses",
            "--sanitize",
            r#"[{"name":"速度","value":10},{"name":"物攻","value":8},{"name":"物攻","value":9}]"#,
            "--compact",
        ])
        .unwrap();
        assert_eq!(
            out,
            r#"[{"name":"物攻","value":8},{"name":"速度","value":10}]"#
        );
        assert_eq!(
            run_lines(&["bonuses", "--sanitize", "[]", "--compact"]).unwrap(),
            "null"
        );
    }

    #[test]
    fn layout_sizes() {
        let out = run_lines(&["layout", "--sizes", "4,2", "--compact"]).unwrap();
        let doc: Value = serde_json::from_str(&out).unwrap();
        assert_eq!(doc["report"]["ok"], json!(true));
        assert_eq!(doc["clusters"].as_array().unwrap().len(), 2);
        assert_eq!(doc["clusters"][0].as_array().unwrap().len(), 4);
        assert_eq!(doc["clusters"][1].as_array().unwrap().len(), 2);
    }

    #[test]
    fn layout_input_detects_cross_link() {
        let input = r#"{"clusters":[[{"x":0,"y":0}],[{"x":12,"y":0}]]}"#;
        let out = run_lines(&["layout", "--input", input, "--compact"]).unwrap();
        let doc: Value = serde_json::from_str(&out).unwrap();
        assert_eq!(doc["report"]["ok"], json!(false));
        assert_eq!(doc["report"]["crossLinks"].as_array().unwrap().len(), 1);
        assert_eq!(doc["report"]["crossLinks"][0]["distance"], json!(12.0));
    }

    #[test]
    fn layout_input_detects_out_of_range_pair() {
        let input = r#"{"clusters":[[{"x":0,"y":0},{"x":16,"y":6}]],"intendedPairs":[[{"x":0,"y":0},{"x":16,"y":6}]]}"#;
        let out = run_lines(&["layout", "--input", input, "--compact"]).unwrap();
        let doc: Value = serde_json::from_str(&out).unwrap();
        assert_eq!(doc["report"]["ok"], json!(false));
        assert_eq!(doc["report"]["outOfRange"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn gender_and_display_name() {
        let out = run_lines(&[
            "gender",
            "--species",
            r#"{"genderRatio":{"male":8,"female":2}}"#,
        ])
        .unwrap();
        let doc: Value = serde_json::from_str(&out).unwrap();
        assert_eq!(doc["skewed"], json!(true));
        assert_eq!(doc["male"]["factor"], json!(1.6));
        assert_eq!(doc["male"]["canProduce"], json!(true));
        assert_eq!(doc["female"]["canProduce"], json!(true));

        let compact = run_lines(&[
            "gender",
            "--species",
            r#"{"genderRatio":{"male":8,"female":2}}"#,
            "--compact",
        ])
        .unwrap();
        assert!(!compact.contains('\n'));
        let compact_doc: Value = serde_json::from_str(&compact).unwrap();
        assert_eq!(compact_doc["male"]["factor"], json!(1.6));

        let name = run_lines(&[
            "display-name",
            "--species",
            r#"{"name":"地鼠","form":"储水时的样子","officialName":"地鼠_储水期的样子"}"#,
            "--fallback",
            "未知精灵",
        ])
        .unwrap();
        assert_eq!(name, "地鼠_储水期的样子");
    }

    #[test]
    fn bad_arguments_report_errors() {
        assert!(run_lines(&["nope"]).is_err());
        assert!(run_lines(&["bonuses"]).is_err());
        assert!(run_lines(&["layout", "--sizes", "4,"]).is_err());
        assert!(run_lines(&["layout", "--sizes", "x"]).is_err());
        assert!(run_lines(&["gender"]).is_err());
        assert!(run_lines(&["layout", "--unknown"]).is_err());
    }
}
