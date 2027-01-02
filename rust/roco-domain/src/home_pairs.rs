//! 服务端家园配窝快照投影（移植自 `src/shared/homePairs.ts`）。
use crate::egg_patrol::{PatrolPair, PatrolScene};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct RemoteSceneEgg {
    pub actor_id: String,
    pub furniture_guid: String,
    pub npc_config_id: Option<f64>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct RemoteHomePairs {
    pub uid: String,
    pub account_name: String,
    pub captured_at: String,
    pub source: String,
    pub pairs: Vec<PatrolPair>,
    pub scene_eggs: Vec<RemoteSceneEgg>,
}

fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// 模拟 `new Date(ms).toISOString()`（UTC，毫秒三位；超出 TimeClip 范围返回 None）。
pub fn iso_string_from_ms(ms: f64) -> Option<String> {
    if !ms.is_finite() || ms.abs() > 8640000000000000.0 {
        return None;
    }
    let t = ms.trunc() as i64;
    let days = t.div_euclid(86400000);
    let rem = t.rem_euclid(86400000);
    let (year, month, day) = civil_from_days(days);
    let hour = rem / 3600000;
    let minute = (rem / 60000) % 60;
    let second = (rem / 1000) % 60;
    let milli = rem % 1000;
    let year_text = if (0..=9999).contains(&year) {
        format!("{:04}", year)
    } else if year < 0 {
        format!("-{:06}", -year)
    } else {
        format!("+{:06}", year)
    };
    Some(format!(
        "{}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
        year_text, month, day, hour, minute, second, milli
    ))
}

pub fn remote_home_from_scene(
    uid: &str,
    account_name: &str,
    scene: &PatrolScene,
    source: &str,
) -> Result<RemoteHomePairs, String> {
    let captured_at =
        iso_string_from_ms(scene.captured_at).ok_or_else(|| "Invalid time value".to_string())?;
    Ok(RemoteHomePairs {
        uid: uid.to_string(),
        account_name: account_name.to_string(),
        captured_at,
        source: source.to_string(),
        pairs: scene.pairs.clone(),
        scene_eggs: scene
            .eggs
            .iter()
            .map(|egg| RemoteSceneEgg {
                actor_id: egg.actor_id.clone(),
                furniture_guid: egg.nest_id.clone(),
                npc_config_id: egg.nest_config_id.map(|v| v as f64),
            })
            .collect(),
    })
}

/// 仅用于序列化比较的辅助：把快照写成与 TS `JSON.stringify` 同形的对象。
pub fn remote_home_to_json(value: &RemoteHomePairs) -> Value {
    json!({
        "uid": value.uid,
        "accountName": value.account_name,
        "capturedAt": value.captured_at,
        "source": value.source,
        "pairs": value.pairs,
        "sceneEggs": value.scene_eggs,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::egg_patrol::{PatrolEgg, PatrolParent};

    #[test]
    fn iso_formats_known_instants() {
        assert_eq!(iso_string_from_ms(0.0).unwrap(), "1970-01-01T00:00:00.000Z");
        assert_eq!(
            iso_string_from_ms(1234.0).unwrap(),
            "1970-01-01T00:00:01.234Z"
        );
        assert_eq!(
            iso_string_from_ms(-1.0).unwrap(),
            "1969-12-31T23:59:59.999Z"
        );
        assert_eq!(
            iso_string_from_ms(1796544000000.0).unwrap(),
            "2026-12-06T08:00:00.000Z"
        );
        assert_eq!(iso_string_from_ms(f64::NAN), None);
        assert_eq!(iso_string_from_ms(8640000000000001.0), None);
    }

    #[test]
    fn projects_scene_pairs_and_eggs() {
        let parent = PatrolParent {
            pet_id: "m1".into(),
            species_game_id: Some(1),
            ..Default::default()
        };
        let scene = PatrolScene {
            eggs: vec![
                PatrolEgg {
                    actor_id: "e1".into(),
                    nest_id: "n1".into(),
                    nest_config_id: Some(1001071),
                    ..Default::default()
                },
                PatrolEgg {
                    actor_id: "e2".into(),
                    nest_id: "n2".into(),
                    nest_config_id: None,
                    ..Default::default()
                },
            ],
            pairs: vec![PatrolPair {
                mother: parent.clone(),
                fathers: vec![parent],
            }],
            captured_at: 1234.0,
            skipped_pairs: 0,
            source: None,
        };
        let remote = remote_home_from_scene("100", "阿布", &scene, "rc-ingest").unwrap();
        assert_eq!(remote.uid, "100");
        assert_eq!(remote.account_name, "阿布");
        assert_eq!(remote.captured_at, "1970-01-01T00:00:01.234Z");
        assert_eq!(remote.source, "rc-ingest");
        assert_eq!(remote.pairs, scene.pairs);
        assert_eq!(remote.scene_eggs.len(), 2);
        assert_eq!(remote.scene_eggs[0].furniture_guid, "n1");
        assert_eq!(remote.scene_eggs[0].npc_config_id, Some(1001071.0));
        let v = serde_json::to_value(&remote).unwrap();
        assert_eq!(v["sceneEggs"][1]["npcConfigId"], Value::Null);
        assert_eq!(v["capturedAt"], "1970-01-01T00:00:01.234Z");
        let mut bad = scene.clone();
        bad.captured_at = f64::NAN;
        assert_eq!(
            remote_home_from_scene("100", "阿布", &bad, "patrol").unwrap_err(),
            "Invalid time value"
        );
    }
}
