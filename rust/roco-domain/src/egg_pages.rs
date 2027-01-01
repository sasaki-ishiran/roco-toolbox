//! 蛋仓分页游标、蛋变更补丁与字段级增量（对应上游 `src/shared/eggPages.ts`）。
//!
//! 这里保留 JS 语义里对调用方可见的细节：对象键顺序、`JSON.stringify` 比较、
//! 安全整数边界与 base64url 无填充编码；游标解码对任何非法输入返回 `null`。

use serde_json::{json, Map, Value};
use std::collections::HashSet;

fn json_text(value: &Value) -> String {
    serde_json::to_string(value).unwrap_or_default()
}

fn pair_key(account: &Value, id: &Value) -> Option<String> {
    if !account.is_string() || !id.is_string() {
        return None;
    }
    serde_json::to_string(&Value::Array(vec![account.clone(), id.clone()])).ok()
}

fn egg_key(egg: &Value) -> Option<String> {
    let object = egg.as_object()?;
    pair_key(object.get("accountId")?, object.get("id")?)
}

/// Insertion-ordered map with JS `Map.set` semantics (replace keeps the first position).
struct OrderedMap<V> {
    entries: Vec<(String, V)>,
}

impl<V> OrderedMap<V> {
    fn new() -> Self {
        Self {
            entries: Vec::new(),
        }
    }
    fn set(&mut self, key: String, value: V) {
        if let Some(slot) = self.entries.iter_mut().find(|(k, _)| *k == key) {
            slot.1 = value;
        } else {
            self.entries.push((key, value));
        }
    }
    fn get(&self, key: &str) -> Option<&V> {
        self.entries.iter().find(|(k, _)| k == key).map(|(_, v)| v)
    }
    fn has(&self, key: &str) -> bool {
        self.get(key).is_some()
    }
    fn remove(&mut self, key: &str) -> Option<V> {
        let pos = self.entries.iter().position(|(k, _)| k == key)?;
        Some(self.entries.remove(pos).1)
    }
}

fn diff_egg_fields(old_egg: &Value, new_egg: &Value) -> Option<Value> {
    let old_value = old_egg.as_object()?;
    let new_value = new_egg.as_object()?;
    let mut keys: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    for key in old_value.keys().chain(new_value.keys()) {
        if seen.insert(key.clone()) {
            keys.push(key.clone());
        }
    }
    let mut set: Map<String, Value> = Map::new();
    let mut unset: Vec<Value> = Vec::new();
    for key in keys {
        let old = old_value.get(&key);
        let new = new_value.get(&key);
        match (old, new) {
            (None, Some(value)) => {
                set.insert(key, value.clone());
            }
            (Some(_), None) => unset.push(Value::String(key)),
            (Some(before), Some(after)) => {
                if json_text(before) != json_text(after) {
                    set.insert(key, after.clone());
                }
            }
            (None, None) => {}
        }
    }
    if set.is_empty() && unset.is_empty() {
        return Some(Value::Null);
    }
    let mut out = Map::new();
    out.insert("set".into(), Value::Object(set));
    if !unset.is_empty() {
        out.insert("unset".into(), Value::Array(unset));
    }
    Some(Value::Object(out))
}

fn apply_egg_field_patch(egg: &Value, patch: &Value) -> Option<Value> {
    let mut result = egg.as_object()?.clone();
    if let Some(set) = patch.get("set") {
        let entries = set.as_object()?;
        for (key, value) in entries {
            result.insert(key.clone(), value.clone());
        }
    }
    if let Some(unset) = patch.get("unset").and_then(Value::as_array) {
        for key in unset {
            if let Some(key) = key.as_str() {
                result.remove(key);
            }
        }
    }
    Some(Value::Object(result))
}

fn build_egg_changes(before: &[Value], after: &[Value]) -> Option<Value> {
    let mut before_by_key: OrderedMap<Value> = OrderedMap::new();
    let mut before_keys: Vec<String> = Vec::with_capacity(before.len());
    for egg in before {
        let key = egg_key(egg)?;
        before_by_key.set(key.clone(), egg.clone());
        before_keys.push(key);
    }
    let mut after_by_key: OrderedMap<Value> = OrderedMap::new();
    let mut after_keys: Vec<String> = Vec::with_capacity(after.len());
    for egg in after {
        let key = egg_key(egg)?;
        after_by_key.set(key.clone(), egg.clone());
        after_keys.push(key);
    }

    let mut deleted: Vec<Value> = Vec::new();
    for egg in before {
        let key = egg_key(egg)?;
        if !after_by_key.has(&key) {
            let object = egg.as_object()?;
            deleted.push(json!({
                "accountId": object.get("accountId")?.clone(),
                "eggId": object.get("id")?.clone(),
            }));
        }
    }

    let mut new_keys: Vec<String> = Vec::new();
    let mut seen_new: HashSet<String> = HashSet::new();
    for key in &after_keys {
        if !before_by_key.has(key) && seen_new.insert(key.clone()) {
            new_keys.push(key.clone());
        }
    }

    let mut suffix_start = after_keys.len();
    for start in (0..=after_keys.len()).rev() {
        let suffix: HashSet<&str> = after_keys[start..].iter().map(String::as_str).collect();
        if new_keys.iter().any(|key| !suffix.contains(key.as_str())) {
            continue;
        }
        let prefix = &after_keys[..start];
        if prefix.iter().any(|key| !before_by_key.has(key)) {
            continue;
        }
        let survivors: Vec<&str> = before_keys
            .iter()
            .filter(|key| after_by_key.has(key) && !suffix.contains(key.as_str()))
            .map(String::as_str)
            .collect();
        if survivors.len() == prefix.len()
            && survivors
                .iter()
                .zip(prefix.iter())
                .all(|(a, b)| *a == b.as_str())
        {
            suffix_start = start;
            break;
        }
    }
    let appended: Vec<String> = after_keys[suffix_start..].to_vec();
    let appended_set: HashSet<&str> = appended.iter().map(String::as_str).collect();

    let mut upserted: Vec<Value> = Vec::new();
    for egg in after {
        let key = egg_key(egg)?;
        let previous = before_by_key.get(&key);
        let changed = match previous {
            None => true,
            Some(previous) => json_text(previous) != json_text(egg),
        };
        if changed || appended_set.contains(key.as_str()) {
            upserted.push(egg.clone());
        }
    }

    Some(json!({
        "upserted": upserted,
        "patched": [],
        "deleted": deleted,
        "appended": appended,
    }))
}

fn push_unique(result: &mut Vec<Value>, emitted: &mut HashSet<String>, key: String, egg: Value) {
    if emitted.insert(key) {
        result.push(egg);
    }
}

fn apply_egg_changes(current: &[Value], changes: &Value) -> Option<Value> {
    let upserted = changes.get("upserted")?.as_array()?;
    let deleted = changes.get("deleted")?.as_array()?;
    let appended = changes.get("appended")?.as_array()?;
    let patched = changes
        .get("patched")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[]);

    let mut upserted_by_key: OrderedMap<Value> = OrderedMap::new();
    for egg in upserted {
        upserted_by_key.set(egg_key(egg)?, egg.clone());
    }
    let mut patched_by_key: OrderedMap<Value> = OrderedMap::new();
    for patch in patched {
        let object = patch.as_object()?;
        let key = pair_key(object.get("accountId")?, object.get("id")?)?;
        patched_by_key.set(key, patch.clone());
    }
    let mut current_by_key: OrderedMap<Value> = OrderedMap::new();
    for egg in current {
        current_by_key.set(egg_key(egg)?, egg.clone());
    }
    let mut removed: HashSet<String> = HashSet::new();
    for item in deleted {
        let object = item.as_object()?;
        removed.insert(pair_key(object.get("accountId")?, object.get("eggId")?)?);
    }
    for key in appended {
        removed.insert(key.as_str()?.to_string());
    }

    let mut result: Vec<Value> = Vec::new();
    let mut emitted: HashSet<String> = HashSet::new();

    for egg in current {
        let key = egg_key(egg)?;
        if removed.contains(&key) {
            continue;
        }
        if let Some(updated) = upserted_by_key.remove(&key) {
            push_unique(&mut result, &mut emitted, key, updated);
        } else if let Some(patch) = patched_by_key.remove(&key) {
            push_unique(
                &mut result,
                &mut emitted,
                key.clone(),
                apply_egg_field_patch(egg, &patch)?,
            );
        } else {
            push_unique(&mut result, &mut emitted, key, egg.clone());
        }
    }
    for key_value in appended {
        let key = key_value.as_str()?.to_string();
        if let Some(updated) = upserted_by_key.remove(&key) {
            push_unique(&mut result, &mut emitted, key, updated);
            continue;
        }
        let Some(base) = current_by_key.get(&key).cloned() else {
            continue;
        };
        if let Some(patch) = patched_by_key.remove(&key) {
            let patched_egg = apply_egg_field_patch(&base, &patch)?;
            push_unique(&mut result, &mut emitted, key, patched_egg);
        } else {
            push_unique(&mut result, &mut emitted, key, base);
        }
    }
    for egg in upserted {
        let key = egg_key(egg)?;
        if !upserted_by_key.has(&key) {
            continue;
        }
        upserted_by_key.remove(&key);
        push_unique(&mut result, &mut emitted, key, egg.clone());
    }
    Some(Value::Array(result))
}

/* ------------------------------ keyset cursor ------------------------------ */

const CURSOR_MAX_LENGTH: usize = 2048;
const SAFE_INTEGER_MAX: u64 = 9_007_199_254_740_991;
const BASE64URL_ALPHABET: &[u8; 64] =
    b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

fn js_length(value: &str) -> usize {
    value.encode_utf16().count()
}

fn base64url_encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity((bytes.len() + 2) / 3 * 4);
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = *chunk.get(1).unwrap_or(&0) as u32;
        let b2 = *chunk.get(2).unwrap_or(&0) as u32;
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(BASE64URL_ALPHABET[((triple >> 18) & 63) as usize] as char);
        out.push(BASE64URL_ALPHABET[((triple >> 12) & 63) as usize] as char);
        if chunk.len() > 1 {
            out.push(BASE64URL_ALPHABET[((triple >> 6) & 63) as usize] as char);
        }
        if chunk.len() > 2 {
            out.push(BASE64URL_ALPHABET[(triple & 63) as usize] as char);
        }
    }
    out
}

fn base64url_value(byte: u8) -> Option<u8> {
    match byte {
        b'A'..=b'Z' => Some(byte - b'A'),
        b'a'..=b'z' => Some(byte - b'a' + 26),
        b'0'..=b'9' => Some(byte - b'0' + 52),
        b'-' => Some(62),
        b'_' => Some(63),
        _ => None,
    }
}

fn base64url_decode(token: &str) -> Option<Vec<u8>> {
    let values: Vec<u8> = token
        .bytes()
        .map(base64url_value)
        .collect::<Option<Vec<u8>>>()?;
    if values.len() % 4 == 1 {
        return None;
    }
    let mut out = Vec::with_capacity(values.len() / 4 * 3 + 2);
    let mut index = 0;
    while index + 4 <= values.len() {
        let (a, b, c, d) = (
            values[index],
            values[index + 1],
            values[index + 2],
            values[index + 3],
        );
        out.push((a << 2) | (b >> 4));
        out.push((b << 4) | (c >> 2));
        out.push((c << 6) | d);
        index += 4;
    }
    match values.len() - index {
        0 => {}
        2 => {
            let (a, b) = (values[index], values[index + 1]);
            out.push((a << 2) | (b >> 4));
        }
        3 => {
            let (a, b, c) = (values[index], values[index + 1], values[index + 2]);
            out.push((a << 2) | (b >> 4));
            out.push((b << 4) | (c >> 2));
        }
        _ => return None,
    }
    Some(out)
}

fn encode_egg_page_cursor(cursor: &Value) -> Option<String> {
    let entries = cursor.as_object()?;
    let mut object = Map::new();
    object.insert("t".into(), Value::String("eggpage1".into()));
    for (key, value) in entries {
        object.insert(key.clone(), value.clone());
    }
    let text = serde_json::to_string(&Value::Object(object)).ok()?;
    Some(base64url_encode(text.as_bytes()))
}

fn safe_nonnegative_integer(value: &Value) -> Option<u64> {
    let number = value.as_number()?;
    if let Some(unsigned) = number.as_u64() {
        return (unsigned <= SAFE_INTEGER_MAX).then_some(unsigned);
    }
    if let Some(signed) = number.as_i64() {
        return (signed >= 0 && signed as u64 <= SAFE_INTEGER_MAX).then_some(signed as u64);
    }
    let float = number.as_f64()?;
    if float.is_finite() && float >= 0.0 && float.fract() == 0.0 && float <= SAFE_INTEGER_MAX as f64
    {
        Some(float as u64)
    } else {
        None
    }
}

fn is_valid_cursor_text(value: &str, minimum: usize, maximum: usize) -> bool {
    let length = js_length(value);
    length >= minimum && length <= maximum
}

fn decode_egg_page_cursor(token: &Value) -> Value {
    let Some(token) = token.as_str() else {
        return Value::Null;
    };
    let length = js_length(token);
    if length == 0 || length > CURSOR_MAX_LENGTH {
        return Value::Null;
    }
    if !token
        .bytes()
        .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
    {
        return Value::Null;
    }
    let Some(bytes) = base64url_decode(token) else {
        return Value::Null;
    };
    let Ok(text) = std::str::from_utf8(&bytes) else {
        return Value::Null;
    };
    let Ok(parsed) = serde_json::from_str::<Value>(text) else {
        return Value::Null;
    };
    let Some(object) = parsed.as_object() else {
        return Value::Null;
    };
    if object.get("t").and_then(Value::as_str) != Some("eggpage1") {
        return Value::Null;
    }
    let Some(group) = object.get("g").and_then(Value::as_str) else {
        return Value::Null;
    };
    if !is_valid_cursor_text(group, 1, 256) {
        return Value::Null;
    }
    let Some(version) = object.get("v").and_then(safe_nonnegative_integer) else {
        return Value::Null;
    };
    let Some(offset) = object.get("o").and_then(safe_nonnegative_integer) else {
        return Value::Null;
    };
    let Some(account) = object.get("a").and_then(Value::as_str) else {
        return Value::Null;
    };
    if !is_valid_cursor_text(account, 1, 2048) {
        return Value::Null;
    }
    let Some(egg_id) = object.get("i").and_then(Value::as_str) else {
        return Value::Null;
    };
    if !is_valid_cursor_text(egg_id, 1, 2048) {
        return Value::Null;
    }
    json!({
        "t": "eggpage1",
        "g": group,
        "v": version,
        "o": offset,
        "a": account,
        "i": egg_id,
    })
}

fn is_empty_changes(changes: &Value) -> Option<bool> {
    let upserted = changes.get("upserted")?.as_array()?;
    let deleted = changes.get("deleted")?.as_array()?;
    let appended = changes.get("appended")?.as_array()?;
    let patched = changes
        .get("patched")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[]);
    Some(upserted.is_empty() && patched.is_empty() && deleted.is_empty() && appended.is_empty())
}

pub fn run(op: &str, args: &Value) -> Option<Value> {
    let a = args.as_array()?;
    match op {
        "eggIdentityKey" => {
            let egg = a.first()?.as_object()?;
            Some(Value::String(pair_key(
                egg.get("accountId")?,
                egg.get("id")?,
            )?))
        }
        "emptyEggChanges" => Some(json!({
            "upserted": [],
            "patched": [],
            "deleted": [],
            "appended": [],
        })),
        "isEmptyEggChanges" => Some(Value::Bool(is_empty_changes(a.first()?)?)),
        "diffEggFields" => diff_egg_fields(a.first()?, a.get(1)?),
        "buildEggChanges" => {
            let before = a.first()?.as_array()?;
            let after = a.get(1)?.as_array()?;
            build_egg_changes(before, after)
        }
        "applyEggChanges" => {
            let current = a.first()?.as_array()?;
            apply_egg_changes(current, a.get(1)?)
        }
        "encodeEggPageCursor" => Some(Value::String(encode_egg_page_cursor(a.first()?)?)),
        "decodeEggPageCursor" => Some(decode_egg_page_cursor(a.first().unwrap_or(&Value::Null))),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identity_key_matches_json_stringify_escaping() {
        let value = run(
            "eggIdentityKey",
            &json!([{"accountId": "a\"b", "id": "蛋\n1", "extra": true}]),
        );
        assert_eq!(value, Some(json!("[\"a\\\"b\",\"蛋\\n1\"]")));
    }

    #[test]
    fn empty_changes_shape_and_emptiness() {
        let changes = run("emptyEggChanges", &json!([])).unwrap();
        assert_eq!(
            run("isEmptyEggChanges", &json!([changes.clone()])),
            Some(json!(true))
        );
        let mut non_empty = changes;
        non_empty["patched"] = json!([{"accountId": "a", "id": "e", "set": {"status": "listed"}}]);
        assert_eq!(
            run("isEmptyEggChanges", &json!([non_empty])),
            Some(json!(false))
        );
    }

    #[test]
    fn diff_fields_tracks_set_unset_and_ignores_undefined() {
        let diff = run(
            "diffEggFields",
            &json!([{"id": "e", "note": "old", "gone": 1, "none": null}, {"id": "e", "note": "new", "none": null, "added": false}]),
        )
        .unwrap();
        assert_eq!(diff["set"], json!({"note": "new", "added": false}));
        assert_eq!(diff["unset"], json!(["gone"]));
        assert_eq!(
            run("diffEggFields", &json!([{"id": "e"}, {"id": "e"}])),
            Some(Value::Null)
        );
    }

    #[test]
    fn cursor_round_trips_and_rejects_malformed_tokens() {
        let cursor =
            json!({"g": "group", "v": 9007199254740991i64, "o": 7, "a": "account", "i": "egg-蛋"});
        let token = run("encodeEggPageCursor", &json!([cursor])).unwrap();
        let token = token.as_str().unwrap().to_string();
        assert!(!token.contains('='));
        let decoded = run("decodeEggPageCursor", &json!([token])).unwrap();
        assert_eq!(
            decoded,
            json!({"t": "eggpage1", "g": "group", "v": 9007199254740991u64, "o": 7, "a": "account", "i": "egg-蛋"})
        );
        for bad in [
            json!(""),
            json!("not base64!"),
            json!("e30"),
            json!("A".repeat(2049)),
            json!(null),
            json!(12),
        ] {
            assert_eq!(run("decodeEggPageCursor", &json!([bad])), Some(Value::Null));
        }
    }

    #[test]
    fn build_and_apply_keep_visible_order_without_mutating_inputs() {
        let before = json!([
            {"accountId": "a", "id": "e1", "status": "available"},
            {"accountId": "a", "id": "e2", "status": "available"},
            {"accountId": "a", "id": "e3", "status": "locked"}
        ]);
        let after = json!([
            {"accountId": "a", "id": "e3", "status": "locked"},
            {"accountId": "a", "id": "e2", "status": "listed"},
            {"accountId": "b", "id": "e1", "status": "available"}
        ]);
        let changes = run("buildEggChanges", &json!([before.clone(), after.clone()])).unwrap();
        assert_eq!(
            changes["appended"],
            json!(["[\"a\",\"e2\"]", "[\"b\",\"e1\"]"])
        );
        assert_eq!(
            changes["deleted"],
            json!([{"accountId": "a", "eggId": "e1"}])
        );
        let merged = run("applyEggChanges", &json!([before, changes])).unwrap();
        assert_eq!(merged, after);
    }
}
