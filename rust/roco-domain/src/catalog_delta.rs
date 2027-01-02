//! Rare capture, species search and blessing rules. The host supplies its clock
//! parser, locale ranks, and catalog snapshots alongside the raw domain inputs.
use serde_json::{json, Value as V};
use std::collections::{HashMap, HashSet};

fn s(v: &V) -> &str {
    v.as_str().unwrap_or_default()
}
fn arr(v: &V) -> &[V] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn text(v: &V) -> String {
    match v {
        V::Null => String::new(),
        V::String(x) => x.clone(),
        V::Number(n) => n.to_string().trim_end_matches(".0").to_owned(),
        _ => v.to_string(),
    }
}
fn copy_fields(out: &mut V, from: &V, keys: &[&str]) {
    for &k in keys {
        if let Some(val) = from.get(k) {
            out[k] = val.clone()
        }
    }
}
fn other(p: &V) -> bool {
    p["sourceTypeId"] == 2 || s(&p["sourceType"]).contains("他人世界")
}
fn wild(p: &V) -> bool {
    p["sourceTypeId"] == 1 || p["sourceTypeId"] == 2 || s(&p["sourceType"]).starts_with("野外")
}
fn prism(v: &V) -> bool {
    s(v).contains("棱镜")
}
fn owner(account: &V, p: &V) -> V {
    let name = s(&p["worldOwnerName"]).trim();
    if other(p) && !name.is_empty() && name != s(account) {
        json!({"account":name,"catcher":account})
    } else {
        json!({"account":account})
    }
}
fn style(p: &V) -> V {
    let mut parts = vec![];
    for key in ["colorfulParticle", "colorfulColorNo", "colorfulColor"] {
        let part = s(&p[key]).trim();
        if !part.is_empty() && !parts.contains(&part) {
            parts.push(part)
        }
    }
    if parts.is_empty() {
        V::Null
    } else {
        json!(parts.join(" "))
    }
}
fn capture_key(account: &V, p: &V) -> String {
    let cid = if p["captureId"].is_null() {
        format!(
            "{}:{}:{}",
            text(&p["gameId"]),
            s(&p["name"]),
            s(&p["obtainedAt"])
        )
    } else {
        text(&p["captureId"])
    };
    format!("{}:{}", s(account), cid)
}
const OFFSET: f64 = 8. * 3600000.;
fn date_time(ms: &V) -> Option<V> {
    let iso = crate::home_pairs::iso_string_from_ms(ms.as_f64()? + OFFSET)?;
    Some(json!({"date":&iso[..10],"time":&iso[11..19]}))
}
fn iso(date: &str, time: &str) -> Option<String> {
    fn matches(x: &str, pattern: &str) -> bool {
        x.len() == pattern.len()
            && x.bytes().zip(pattern.bytes()).all(|(a, b)| {
                if b == b'0' {
                    a.is_ascii_digit()
                } else {
                    a == b
                }
            })
    }
    if !matches(date, "0000-00-00") {
        return None;
    }
    let time = if matches(time, "00:00") {
        time
    } else {
        "00:00"
    };
    let day: i64 = date[8..].parse().ok()?;
    let h: i64 = time[..2].parse().ok()?;
    let m: i64 = time[3..].parse().ok()?;
    if !(1..=31).contains(&day) || h > 24 || m > 59 || (h == 24 && m > 0) {
        return None;
    }
    // Date.parse permits overflow days up to 31 and 24:00.
    let start = crate::demand_criteria::parse_iso_to_ms(&format!("{}01", &date[..8]))?;
    crate::home_pairs::iso_string_from_ms(
        (start + ((day - 1) * 1440 + h * 60 + m) * 60000) as f64 - OFFSET,
    )
}
fn auto(p: &V) -> bool {
    wild(p)
        && p["isColorful"] == true
        && !prism(&p["acquisitionBallName"])
        && p["epochMs"].is_number()
}
fn attach_style(out: &mut V, p: &V) {
    if out["colorfulStyle"].is_null() {
        let v = style(p);
        if !v.is_null() {
            out["colorfulStyle"] = v;
        }
    }
    if s(&p["colorfulCardImage"]) != "" {
        out["colorfulCardImage"] = p["colorfulCardImage"].clone()
    }
}
fn event(account: &V, p: &V, candidate: bool) -> Option<V> {
    if candidate {
        if !wild(p) || p["isShiny"] != true || auto(p) {
            return None;
        }
    } else if !auto(p) {
        return None;
    }
    let mut out = date_time(&p["epochMs"])?;
    let who = owner(account, p);
    out["account"] = who["account"].clone();
    if !s(&who["catcher"]).is_empty() {
        out["catcher"] = who["catcher"].clone()
    }
    let key = capture_key(account, p);
    if candidate {
        out["key"] = json!(key);
        out["isPrismBall"] = json!(prism(&p["acquisitionBallName"]));
    } else {
        out["id"] = json!(format!("auto:{key}"));
        out["origin"] = json!("auto");
        attach_style(&mut out, p)
    }
    out["kind"] = json!(if p["isShiny"] == true {
        "异色"
    } else {
        "炫彩"
    });
    if p["isShiny"] == true && p["isColorful"] == true {
        out["prismColorful"] = json!(true)
    }
    for (dst, src) in [
        ("occurredAt", "obtainedAt"),
        ("petName", "name"),
        ("speciesId", "gameId"),
        ("level", "acquisitionLevel"),
        ("nature", "nature"),
        ("location", "acquisitionLocationName"),
        ("sourceLabel", "sourceType"),
        ("ballLabel", "acquisitionBallName"),
    ] {
        if !p[src].is_null() && p[src] != "" {
            out[dst] = p[src].clone()
        }
    }
    Some(out)
}
const FIELDS: &[&str] = &[
    "account",
    "petName",
    "speciesId",
    "occurredAt",
    "nature",
    "level",
    "location",
    "sourceLabel",
    "ballLabel",
];
fn manual(entry: &V) -> Option<V> {
    let mut out = date_time(&entry["epochMs"])?;
    copy_fields(&mut out, entry, FIELDS);
    copy_fields(&mut out, entry, &["id", "note"]);
    for k in ["catcher", "colorfulStyle", "colorfulCardImage"] {
        if !s(&entry[k]).is_empty() {
            out[k] = entry[k].clone()
        }
    }
    out["origin"] = json!(if s(&entry["linkedCaptureId"]).is_empty() {
        "manual"
    } else {
        "picked"
    });
    out["kind"] = json!(if entry["kind"] == "炫彩" {
        "炫彩"
    } else {
        "异色"
    });
    if entry["prismColorful"]
        .as_bool()
        .unwrap_or(entry["kind"] == "异色+炫彩")
    {
        out["prismColorful"] = json!(true)
    }
    Some(out)
}
fn events(op: &str, args: &V) -> V {
    let candidate = op == "listWildShinyCandidates";
    let mut pets = HashMap::new();
    let mut out = vec![];
    for snap in arr(&args[0]) {
        for p in arr(&snap["pets"]) {
            if op == "mergeRareEvents" {
                pets.insert(capture_key(&snap["accountName"], p), p);
            }
            if let Some(e) = event(&snap["accountName"], p, candidate) {
                out.push(e)
            }
        }
    }
    let mut seen = HashSet::new();
    for entry in arr(&args[1]) {
        let key = s(&entry["linkedCaptureId"]);
        if !key.is_empty() && !seen.insert(key) {
            continue;
        }
        if let Some(mut e) = manual(entry) {
            if let Some(p) = pets.get(key) {
                if e["speciesId"].is_null() {
                    e["speciesId"] = p["gameId"].clone()
                }
                if p["isColorful"] == true && e["colorfulCardImage"].is_null() {
                    attach_style(&mut e, p)
                }
            }
            out.push(e)
        }
    }
    out.sort_by(|a, b| {
        let ord = s(&a["occurredAt"]).cmp(s(&b["occurredAt"]));
        if candidate {
            ord.reverse()
        } else {
            ord
        }
    });
    V::Array(out)
}

fn pinyin(x: &str, dict: &V) -> (String, String) {
    let mut full = String::new();
    let mut initials = String::new();
    for c in x.chars() {
        let part = s(&dict[c.to_string()]);
        if let Some(first) = part.chars().next() {
            full.push_str(part);
            initials.push(first)
        } else if c.is_ascii_alphanumeric() {
            full.push(c);
            initials.push(c)
        }
    }
    (full, initials)
}
fn lev(a: &[u8], b: &[u8]) -> usize {
    let mut costs: Vec<_> = (0..=b.len()).collect();
    for (i, x) in a.iter().enumerate() {
        let mut prev = costs[0];
        costs[0] = i + 1;
        for (j, y) in b.iter().enumerate() {
            let old = costs[j + 1];
            costs[j + 1] = (old + 1).min(costs[j] + 1).min(prev + usize::from(x != y));
            prev = old;
        }
    }
    costs[b.len()]
}
fn rare_score(q: &str, n: &str, dict: &V) -> usize {
    if q.is_empty() {
        return 0;
    }
    if n == q {
        return 100;
    }
    if n.contains(q) {
        return 92 - (n.encode_utf16().count() - q.encode_utf16().count()).min(10);
    }
    let (qp, qi) = pinyin(q, dict);
    if qp.is_empty() {
        return 0;
    }
    let (np, ni) = pinyin(n, dict);
    if np == qp {
        return 88;
    }
    if np.starts_with(&qp) {
        return 86 - (np.len() - qp.len()).min(8);
    }
    if np.contains(&qp) {
        return 78;
    }
    if ni == qi {
        return 74;
    }
    if ni.starts_with(&qi) {
        return 70;
    }
    if qp.len() >= 3 {
        let budget = if qp.len() >= 6 { 2 } else { 1 };
        for len in qp.len()..=qp.len() + 2 {
            let dist = lev(qp.as_bytes(), &np.as_bytes()[..len.min(np.len())]);
            if dist <= budget {
                return 64 - dist * 6;
            }
        }
        if q.bytes().all(|x| x.is_ascii_alphanumeric())
            && qi.len() >= 2
            && lev(qi.as_bytes(), &ni.as_bytes()[..qi.len().min(ni.len())]) <= 1
        {
            return 55;
        }
    }
    0
}
fn rare_search(args: &V) -> V {
    let q = s(&args[0]).trim().to_lowercase();
    let mut hits = vec![];
    for (i, chain) in arr(&args[2]).iter().enumerate() {
        let mut best = 0;
        let mut member = 0;
        for (j, m) in arr(&chain["members"]).iter().enumerate() {
            let score = rare_score(&q, &s(&m["name"]).to_lowercase(), &args[3]);
            if score > best {
                best = score;
                member = j;
            }
        }
        if best > 0 {
            hits.push((i, member, best))
        }
    }
    hits.sort_by_key(|&(i, j, score)| {
        (
            std::cmp::Reverse(score),
            args[2][i]["members"][j]["stage"].as_i64(),
            args[4][i].as_i64(),
        )
    });
    let limit = args[1].as_f64().unwrap_or(0.) as i64;
    if limit < 0 {
        hits.truncate(hits.len().saturating_sub(limit.unsigned_abs() as usize))
    } else {
        hits.truncate(limit as usize)
    }
    json!(hits)
}
fn fuzzy(name: &str, raw: &str, dict: &V) -> usize {
    let q = raw.trim().to_lowercase();
    let n = name.to_lowercase();
    if q.is_empty() {
        return 0;
    }
    if n == q {
        return 1;
    }
    if n.starts_with(&q) {
        return 5;
    }
    if n.contains(&q) {
        return 10;
    }
    let (full, initials) = pinyin(&n, dict);
    if q.bytes().all(|x| x.is_ascii_alphanumeric()) {
        if initials == q {
            return 12;
        }
        if initials.starts_with(&q) {
            return 14;
        }
        if full.starts_with(&q) {
            return 16;
        }
        if full.contains(&q) {
            return 18;
        }
        if q.len() >= 2 && initials.contains(&q) {
            return 24;
        }
    } else {
        let (qfull, _) = pinyin(&q, dict);
        if !qfull.is_empty() && qfull != q {
            if full.starts_with(&qfull) {
                return 15;
            }
            if full.contains(&qfull) {
                return 17;
            }
        }
    }
    let mut chars = n.chars();
    if q.chars().all(|ch| chars.any(|v| v == ch)) {
        40
    } else {
        99
    }
}

fn canonical(id: &V, fallback: &V, table: &V) -> String {
    let entry = serde_json::from_value::<crate::species::Species>(table[text(id)].clone()).ok();
    crate::species::species_display_name(entry.as_ref(), s(fallback).trim())
}
fn bkey(id: &V, shiny: &V) -> String {
    format!("{}:{}", text(id), if shiny == true { "s" } else { "n" })
}
fn item_key(item: &V) -> String {
    bkey(&item["speciesId"], &item["isShiny"])
}
fn label(item: &V, disabled: &V) -> String {
    let name = s(&item["speciesName"]);
    if arr(disabled).contains(&item["speciesId"]) {
        return name.to_owned();
    }
    format!(
        "{}（{}）",
        name,
        if item["isShiny"] == true {
            "异色"
        } else {
            "原色"
        }
    )
}
fn blessable(args: &V) -> V {
    let mut seen = HashSet::new();
    let mut out = vec![];
    for snap in arr(&args[0]) {
        for p in arr(&snap["pets"]) {
            let id = text(&p["gameId"]).parse::<u64>().unwrap_or(0);
            if id == 0 || arr(&args[1]).contains(&json!(id)) {
                continue;
            }
            let name = canonical(&json!(id), &p["name"], &args[2]);
            let shiny = p["isShiny"] == true;
            let special = match s(&p["specialityText"]).trim() {
                "无" => "",
                v => v,
            };
            if name.is_empty() || (!shiny && special.is_empty()) {
                continue;
            }
            let capture = s(&p["captureId"]).trim();
            let cid = if capture.is_empty() {
                [
                    "gameId",
                    "boxGroup",
                    "boxNumber",
                    "slotOrder",
                    "obtainedAt",
                    "name",
                ]
                .map(|k| text(&p[k]))
                .join("-")
            } else {
                capture.to_owned()
            };
            let key = format!("{}:{}", s(&snap["accountName"]), cid);
            if !seen.insert(key.clone()) {
                continue;
            }
            let sid = if !special.is_empty() && p["specialityId"].as_f64().unwrap_or(0.) > 1. {
                p["specialityId"].clone()
            } else {
                V::Null
            };
            let uid = if snap["gameId"].as_f64().unwrap_or(0.) > 0. {
                text(&snap["gameId"])
            } else {
                String::new()
            };
            let nature = s(&p["nature"]);
            let bonuses: Vec<_> = arr(&p["individualBonuses"])
                .iter()
                .filter_map(|b| {
                    let name = b["name"].as_str()?;
                    let value = b["value"].as_f64()?;
                    Some(json!({"name":name,"value":(value+0.5).floor()}))
                })
                .take(3)
                .collect();
            let mut v = json!({"petKey":key,"account":snap["accountName"],"uid":uid,"speciesId":id,"name":name,"isShiny":shiny,
                "originalNature":nature,"nature":nature,"natureByItem":false,"speciality":special,"specialityId":sid,"bonuses":bonuses});
            copy_fields(&mut v, p, &["boxGroup", "boxNumber", "slotOrder"]);
            out.push(v)
        }
    }
    V::Array(out)
}
fn filter_values(value: &V) -> Vec<&str> {
    if let Some(name) = value.as_str() {
        return (!name.is_empty()).then_some(name).into_iter().collect();
    }
    arr(value)
        .iter()
        .map(s)
        .filter(|name| !name.is_empty())
        .collect()
}

fn speciality_matches(speciality: &str, selected: &[&str]) -> bool {
    selected.is_empty()
        || selected.iter().any(|value| match *value {
            "__none__" => speciality.is_empty(),
            "__has__" => !speciality.is_empty(),
            name => speciality == name,
        })
}

fn filter_blessings(items: &V, filter: &V) -> Option<V> {
    let natures = filter_values(&filter["nature"]);
    let specialities = filter_values(&filter["speciality"]);
    let species = s(&filter["species"]);
    let matches = |nature: &str, speciality: &str| {
        (natures.is_empty() || natures.contains(&nature))
            && speciality_matches(speciality, &specialities)
    };
    let mut indices = Vec::new();
    if let Some(rows) = items.as_array() {
        // Historical bridge callers pass the full rows.
        for (i, item) in rows.iter().enumerate() {
            if matches(s(&item["nature"]), s(&item["speciality"]))
                && (species.is_empty() || item_key(item) == species)
            {
                indices.push(V::from(i));
            }
        }
    } else {
        // A pair of dictionary codes per row avoids deserializing all row fields.
        let values = items["values"].as_array()?;
        let decode = |ch: char| values.get((ch as usize).checked_sub('A' as usize)?)?.as_str();
        let mut chars = items["pairs"].as_str()?.chars();
        let mut i = 0;
        while let Some(code) = chars.next() {
            let nature = decode(code)?;
            let speciality = decode(chars.next()?)?;
            if matches(nature, speciality)
                && (species.is_empty()
                    || bkey(items["speciesIds"].get(i)?, items["shiny"].get(i)?) == species)
            {
                indices.push(V::from(i));
            }
            i += 1;
        }
    }
    Some(V::Array(indices))
}
fn option_sort_key(item: &V, ranks: &V) -> (std::cmp::Reverse<u64>, Option<u64>, bool) {
    (
        std::cmp::Reverse(item["count"].as_u64().unwrap_or(0)),
        ranks[s(&item["speciesName"])].as_u64(),
        item["isShiny"] != true,
    )
}
fn species_options(args: &V) -> V {
    let mut map = serde_json::Map::new();
    let mut keys = vec![];
    for item in arr(&args[0]) {
        let key = item_key(item);
        if let Some(x) = map.get_mut(&key) {
            x["count"] = json!(x["count"].as_u64().unwrap_or(0) + 1)
        } else {
            keys.push(key.clone());
            let name = canonical(&item["speciesId"], &item["speciesName"], &args[1]);
            map.insert(key.clone(),json!({"key":key,"speciesName":name,"speciesId":item["speciesId"],"isShiny":item["isShiny"],"count":1}));
        }
    }
    let mut out: Vec<_> = keys.into_iter().filter_map(|k| map.remove(&k)).collect();
    out.sort_by_key(|x| option_sort_key(x, &args[2]));
    V::Array(out)
}
fn speciality_options(args: &V) -> V {
    let mut out: Vec<_> = arr(&args[1]).iter().map(s).collect();
    let mut seen: HashSet<_> = out.iter().copied().collect();
    let mut extra: Vec<_> = arr(&args[0])
        .iter()
        .map(|item| s(&item["speciality"]))
        .filter(|x| !x.is_empty() && seen.insert(*x))
        .collect();
    extra.sort_by_key(|x| args[2][*x].as_u64());
    out.extend(extra);
    json!(out)
}
pub fn run(op: &str, args: &V) -> Option<V> {
    let a = &args[0];
    let b = &args[1];
    let c = &args[2];
    Some(match op {
        "beijingDateTime" => date_time(a).unwrap_or_default(),
        "beijingToIso" => json!(iso(s(a), s(b))),
        "isOtherWorldWild" => json!(other(a)),
        "worldAccountOf" => owner(a, b),
        "isWildSource" => json!(wild(a)),
        "isPrismBallName" => json!(prism(a)),
        "isAutoRarePet" => json!(auto(a)),
        "colorfulStyleOf" => style(a),
        "autoRareEventOf" => event(a, b, false).unwrap_or_default(),
        "autoRareEvents" | "listWildShinyCandidates" | "mergeRareEvents" => events(op, args),
        "pickedEntryOf" => {
            let mut v = json!({"id":b,"linkedCaptureId":a["key"],"kind":a["kind"]});
            copy_fields(&mut v, a, FIELDS);
            if !s(&a["catcher"]).is_empty() {
                v["catcher"] = a["catcher"].clone()
            }
            if a["prismColorful"] == true {
                v["prismColorful"] = json!(true)
            }
            v
        }
        "eventOfManualEntry" => manual(a).unwrap_or_default(),
        "searchRareShinySpecies" => rare_search(args),
        "rareShinyChainOf" => json!(arr(b)
            .iter()
            .position(|chain| arr(&chain["members"]).iter().any(|m| m["id"] == *a))),
        "canonicalBlessingSpeciesName" => json!(canonical(a, b, c)),
        "speciesHasShiny" => json!(!arr(b).contains(a)),
        "isBlessExcluded" => json!(arr(b).contains(a)),
        "blessingCostOf" => {
            if a == true {
                json!({"target":"异色蛋","cost":3,"label":"可赐福异色蛋 · 3 个祝福项坠"})
            } else {
                json!({"target":"普通蛋","cost":1,"label":"可赐福普通蛋 · 1 个祝福项坠"})
            }
        }
        "blessingSpeciesKey" => json!(bkey(a, b)),
        "formatBlessingBonuses" => {
            if arr(a).is_empty() {
                json!("—")
            } else {
                json!(arr(a)
                    .iter()
                    .map(|x| format!("{}+{}", s(&x["name"]), text(&x["value"])))
                    .collect::<Vec<_>>()
                    .join(" · "))
            }
        }
        "blessablePetsOf" => blessable(args),
        "toBlessingPublishInput" => {
            let mut v = json!({"gameAccount":a["account"],"speciesName":a["name"],"note":""});
            copy_fields(
                &mut v,
                a,
                &[
                    "petKey",
                    "speciesId",
                    "isShiny",
                    "nature",
                    "natureByItem",
                    "speciality",
                    "specialityId",
                    "bonuses",
                ],
            );
            v
        }
        "blessingFilterValues" => json!(filter_values(a)),
        "blessingSpecialityMatches" => {
            let selected: Vec<_> = arr(b).iter().map(s).collect();
            json!(speciality_matches(s(a), &selected))
        }
        "filterBlessings" => filter_blessings(a, b)?,
        "blessingSpeciesOptions" => species_options(args),
        "blessingNatureOptions" => b.clone(),
        "blessingSpecialityOptions" => speciality_options(args),
        "blessingHasNoSpeciality" => json!(arr(a).iter().any(|x| s(&x["speciality"]).is_empty())),
        "blessingSpeciesFilterLabel" => json!(arr(a)
            .iter()
            .find(|x| x["key"] == *b)
            .map(|x| label(x, c))
            .unwrap_or_else(|| "全部精灵".into())),
        "blessingSpeciesOptionLabel" => json!(label(a, b)),
        "fuzzySpeciesScore" => json!(fuzzy(s(a), s(b), c)),
        "searchBlessingSpecies" => {
            let mut items: Vec<_> = arr(a)
                .iter()
                .enumerate()
                .filter_map(|(i, x)| {
                    let score = fuzzy(s(&x["speciesName"]), s(b), c);
                    (score < 99).then_some((i, score))
                })
                .collect();
            if !s(b).trim().is_empty() {
                items.sort_by_key(|&(i, score)| (score, option_sort_key(&a[i], &args[3])))
            }
            json!(items.into_iter().map(|(i, _)| i).collect::<Vec<_>>())
        }
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn blessing_multiselect() {
        let rows = json!([
            {"nature":"A","speciality":"","speciesId":1,"isShiny":true},
            {"nature":"B","speciality":"X","speciesId":1,"isShiny":true},
            {"nature":"C","speciality":"X","speciesId":2,"isShiny":true}
        ]);
        let filter = json!({"nature":["A","B"],"speciality":["__has__"],"species":"1:s"});
        assert_eq!(
            run("filterBlessings", &json!([rows, filter])),
            Some(json!([1]))
        );
        assert_eq!(
            run("blessingFilterValues", &json!([["", "A", "A"]])),
            Some(json!(["A", "A"]))
        );
        assert_eq!(
            run("blessingSpecialityMatches", &json!(["", ["X", "__none__"]])),
            Some(json!(true))
        );
        assert_eq!(
            run("blessingNatureOptions", &json!([[], ["A", "B"]])),
            Some(json!(["A", "B"]))
        );
        assert_eq!(
            run("blessingSpecialityOptions", &json!([rows,["Y"],{"X":0}])),
            Some(json!(["Y", "X"]))
        );
    }
    #[test]
    fn compact_blessing_rows() {
        // One dictionary for both columns, alternating nature and speciality.
        let grid = json!({"values":["勇敢","", "同乘","温和"],"pairs":"ABACDC",
            "speciesIds":[100,100,101],"shiny":[false,true,true]});
        let filter = json!({"nature":["勇敢","温和"],"speciality":["__has__"],"species":"100:s"});
        assert_eq!(run("filterBlessings", &json!([grid,filter])), Some(json!([1])));
        assert_eq!(run("filterBlessings", &json!([grid,{"speciality":["__none__"]}])), Some(json!([0])));
        assert_eq!(run("filterBlessings", &json!([{"values":[],"pairs":""},{}])), Some(json!([])));
    }
    #[test]
    fn calendar_search_blessing_smoke() {
        assert_eq!(
            run("isPrismBallName", &json!(["棱镜球"])),
            Some(json!(true))
        );
        assert_eq!(
            run("blessingSpeciesKey", &json!([1, true])),
            Some(json!("1:s"))
        );
        assert_eq!(
            run("searchRareShinySpecies", &json!(["", 8, [], {}, {}])),
            Some(json!([]))
        );
    }
}
