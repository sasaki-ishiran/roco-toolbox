//! 图鉴物种搜索家族聚合（对应上游 `src/domain/speciesFamily.ts`）。
//!
//! 并查集把「同 evolutionId（形态级进化链）」与「同 eggGameId（同一颗蛋的血脉）」
//! 以及 eggGameId 指向的物种本身合并成同一家族；输出保持图鉴顺序与首次出现顺序。

use serde_json::Value;
use std::collections::HashMap;

fn map_key(value: &Value) -> String {
    match value {
        Value::String(text) => format!("s:{text}"),
        Value::Number(number) => {
            if let Some(signed) = number.as_i64() {
                format!("n:{signed}")
            } else if let Some(unsigned) = number.as_u64() {
                format!("n:{unsigned}")
            } else if let Some(float) = number.as_f64() {
                if float.fract() == 0.0 && float.abs() <= 9_007_199_254_740_991.0 {
                    format!("n:{}", float as i128)
                } else {
                    format!("f:{:x}", float.to_bits())
                }
            } else {
                format!("j:{number}")
            }
        }
        other => format!("j:{other}"),
    }
}

fn evolution_key(value: &Value) -> Option<String> {
    match value {
        Value::String(text) if !text.is_empty() => Some(format!("s:{text}")),
        Value::Number(number) if number.as_f64().is_some_and(|n| n != 0.0) => Some(map_key(value)),
        Value::Bool(true) => Some(map_key(value)),
        _ => None,
    }
}

struct DisjointSet {
    parent: Vec<usize>,
}

impl DisjointSet {
    fn new(len: usize) -> Self {
        Self {
            parent: (0..len).collect(),
        }
    }

    fn find(&mut self, index: usize) -> usize {
        let mut root = index;
        while self.parent[root] != root {
            root = self.parent[root];
        }
        let mut current = index;
        while self.parent[current] != current {
            let next = self.parent[current];
            self.parent[current] = root;
            current = next;
        }
        root
    }

    fn union(&mut self, a: usize, b: usize) {
        let root_a = self.find(a);
        let root_b = self.find(b);
        if root_a != root_b {
            self.parent[root_b] = root_a;
        }
    }
}

pub fn group_species_families(catalog: &[Value]) -> Option<Vec<Vec<Value>>> {
    let mut set = DisjointSet::new(catalog.len());
    let mut first_by_evolution: HashMap<String, usize> = HashMap::new();
    let mut first_by_egg: HashMap<String, usize> = HashMap::new();
    let mut first_by_game_id: HashMap<String, usize> = HashMap::new();

    for (index, entry) in catalog.iter().enumerate() {
        let object = entry.as_object()?;
        if let Some(key) = object.get("evolutionId").and_then(evolution_key) {
            match first_by_evolution.get(&key) {
                Some(&existing) => set.union(existing, index),
                None => {
                    first_by_evolution.insert(key, index);
                }
            }
        }
        if let Some(egg_game_id) = object.get("eggGameId").filter(|value| !value.is_null()) {
            let key = map_key(egg_game_id);
            match first_by_egg.get(&key) {
                Some(&existing) => set.union(existing, index),
                None => {
                    first_by_egg.insert(key, index);
                }
            }
        }
        let game_id = map_key(object.get("gameId").unwrap_or(&Value::Null));
        first_by_game_id.entry(game_id).or_insert(index);
    }

    for (index, entry) in catalog.iter().enumerate() {
        let object = entry.as_object()?;
        let Some(egg_game_id) = object.get("eggGameId").filter(|value| !value.is_null()) else {
            continue;
        };
        let key = map_key(egg_game_id);
        if let Some(&egg_species_index) = first_by_game_id.get(&key) {
            set.union(index, egg_species_index);
        }
    }

    let mut families: Vec<Vec<Value>> = Vec::new();
    let mut family_positions: HashMap<usize, usize> = HashMap::new();
    for (index, entry) in catalog.iter().enumerate() {
        let root = set.find(index);
        match family_positions.get(&root) {
            Some(&position) => families[position].push(entry.clone()),
            None => {
                family_positions.insert(root, families.len());
                families.push(vec![entry.clone()]);
            }
        }
    }
    Some(families)
}

pub fn run(op: &str, args: &Value) -> Option<Value> {
    let a = args.as_array()?;
    match op {
        "groupSpeciesFamilies" => {
            let catalog = a.first()?.as_array()?;
            let families = group_species_families(catalog)?;
            Some(Value::Array(
                families.into_iter().map(Value::Array).collect(),
            ))
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn keys(families: &[Vec<Value>]) -> Vec<Vec<String>> {
        families
            .iter()
            .map(|family| {
                family
                    .iter()
                    .map(|entry| entry["key"].as_str().unwrap().to_string())
                    .collect()
            })
            .collect()
    }

    #[test]
    fn merges_evolution_egg_family_and_later_producer() {
        let catalog = json!([
            {"key": "evo-la", "gameId": 201, "evolutionId": "lead-evo", "eggGameId": null},
            {"key": "child", "gameId": 202, "evolutionId": "lead-evo", "eggGameId": 301},
            {"key": "branch", "gameId": 203, "evolutionId": "branch-evo", "eggGameId": 301},
            {"key": "producer", "gameId": 301, "eggGameId": 301},
            {"key": "lonely", "gameId": 401, "evolutionId": ""}
        ]);
        let families = group_species_families(catalog.as_array().unwrap()).unwrap();
        assert_eq!(
            keys(&families),
            vec![
                vec![
                    "evo-la".to_string(),
                    "child".to_string(),
                    "branch".to_string(),
                    "producer".to_string()
                ],
                vec!["lonely".to_string()],
            ]
        );
    }

    #[test]
    fn interleaved_families_keep_first_appearance_order() {
        let catalog = json!([
            {"key": "x1", "gameId": 1, "evolutionId": "x"},
            {"key": "y1", "gameId": 2, "evolutionId": "y"},
            {"key": "x2", "gameId": 3, "evolutionId": "x"},
            {"key": "y2", "gameId": 4, "evolutionId": "y"}
        ]);
        let families = group_species_families(catalog.as_array().unwrap()).unwrap();
        assert_eq!(
            keys(&families),
            vec![
                vec!["x1".to_string(), "x2".to_string()],
                vec!["y1".to_string(), "y2".to_string()]
            ]
        );
    }

    #[test]
    fn empty_catalog_and_invalid_entries_are_handled() {
        assert_eq!(group_species_families(&[]), Some(Vec::new()));
        assert_eq!(group_species_families(&[json!(1)]), None);
    }
}
