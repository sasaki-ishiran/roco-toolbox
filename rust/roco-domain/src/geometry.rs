//! 家园摆位的几何模型（对应 `src/domain/nestGeometry.ts`）。
//!
//! 坐标单位 = 家园地板最小移动单元；1 窝 = 8 单元。
//! 两窝中心欧氏距离 ≤ 17 单元才能配对；小窝不可重叠（切比雪夫距离 ≥ 8）。

use serde::{Deserialize, Serialize};

/// 小窝左上角坐标（1 单元精度）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct NestPosition {
    pub x: i32,
    pub y: i32,
}

/// 小窝边长（单元）：1 窝 = 8 单元。
pub const NEST_SIZE: i32 = 8;

/// 可配对距离上限（单元）：2.125 窝 × 8 = 17。
pub const PAIR_RANGE: i32 = 17;

/// 组间横向间距（单元）：必须 > 17，取 24（= 3 窝）留余量。
pub const GROUP_GAP: i32 = 24;

/// 两个小窝中心的**欧氏**距离（传入左上角坐标，单位：单元）。
pub fn center_distance(a: NestPosition, b: NestPosition) -> f64 {
    ((a.x - b.x) as f64).hypot((a.y - b.y) as f64)
}

/// Browser coordinates can be fractional. Scale before squaring to preserve
/// Math.hypot's rounding and avoid overflow for widely separated points.
pub fn position_distance(a: [f64; 2], b: [f64; 2]) -> f64 {
    let x = (a[0] - b[0]).abs();
    let y = (a[1] - b[1]).abs();
    let max = x.max(y);
    if max == 0.0 || !max.is_finite() {
        return max;
    }
    let ratio = x.min(y) / max;
    max * (1.0 + ratio * ratio).sqrt()
}

/// 两个 8×8 小窝是否重叠。
pub fn nests_overlap(a: NestPosition, b: NestPosition) -> bool {
    (a.x - b.x).abs() < NEST_SIZE && (a.y - b.y).abs() < NEST_SIZE
}

/// 两窝能否配对（中心欧氏距离 ≤ 17 单元）。
pub fn nests_connect(a: NestPosition, b: NestPosition) -> bool {
    center_distance(a, b) <= PAIR_RANGE as f64
}

/// 相对一个已放置的窝，所有「不压到它、又在可连范围内」的偏移（1 单元精度）。
///
/// 生成顺序与 TS 实现一致：dx 从 -17 到 17，dy 从 -17 到 17，逐项过滤。
pub fn ring_offsets() -> Vec<NestPosition> {
    let range = PAIR_RANGE;
    let mut offsets = Vec::new();
    for dx in -range..=range {
        for dy in -range..=range {
            if dx == 0 && dy == 0 {
                continue;
            }
            if (dx as f64).hypot(dy as f64) > range as f64 {
                continue;
            }
            if dx.abs() < NEST_SIZE && dy.abs() < NEST_SIZE {
                continue;
            }
            offsets.push(NestPosition { x: dx, y: dy });
        }
    }
    offsets
}

/// 已有的窝把周围全占满时的兜底：从原点向外找最近的空位。
pub fn nearest_free_spot(placed: &[NestPosition]) -> NestPosition {
    for radius in 1..=3 * PAIR_RANGE {
        for dx in -radius..=radius {
            for dy in [-radius, radius] {
                let candidate = NestPosition { x: dx, y: dy };
                if !placed.iter().any(|p| nests_overlap(*p, candidate)) {
                    return candidate;
                }
            }
        }
        for dy in (-radius + 1)..=(radius - 1) {
            for dx in [-radius, radius] {
                let candidate = NestPosition { x: dx, y: dy };
                if !placed.iter().any(|p| nests_overlap(*p, candidate)) {
                    return candidate;
                }
            }
        }
    }
    NestPosition { x: 0, y: 0 }
}

/// 把一组偏移平移到左上角为 (0,0)，方便拼多个簇。
fn normalize(offsets: &[NestPosition]) -> Vec<NestPosition> {
    if offsets.is_empty() {
        return Vec::new();
    }
    let min_x = offsets.iter().map(|p| p.x).min().unwrap_or(0);
    let min_y = offsets.iter().map(|p| p.y).min().unwrap_or(0);
    offsets
        .iter()
        .map(|p| NestPosition {
            x: p.x - min_x,
            y: p.y - min_y,
        })
        .collect()
}

/// 一个已摆放的物件。
#[derive(Debug, Clone, PartialEq)]
pub struct Placement<T> {
    pub item: T,
    pub position: NestPosition,
}

/// 评分向量：**逐项按「越大越好」比较**；缺项按 0 处理（与 TS 一致）。
fn is_better(a: &[f64], b: &[f64]) -> bool {
    let len = a.len().max(b.len());
    for i in 0..len {
        let left = a.get(i).copied().unwrap_or(0.0);
        let right = b.get(i).copied().unwrap_or(0.0);
        if left != right {
            return left > right;
        }
    }
    false
}

/// 贪心摆位（1 单元精度）：按 `ordered` 顺序逐个放窝。
///
/// 每个新窝在「已放置的窝周围所有能连上的空位」里挑评分最高的（越大越好、逐项字典序）；
/// 当前一个都放不下时，退到最近的空位。
pub fn place_greedy<T, F>(ordered: &[T], mut score: F) -> Vec<Placement<T>>
where
    T: Clone,
    F: FnMut(&T, NestPosition, &[Placement<T>]) -> Vec<f64>,
{
    let offsets = ring_offsets();
    let mut placed: Vec<Placement<T>> = Vec::new();
    for item in ordered {
        if placed.is_empty() {
            placed.push(Placement {
                item: item.clone(),
                position: NestPosition { x: 0, y: 0 },
            });
            continue;
        }
        let mut best: Option<NestPosition> = None;
        let mut best_score: Option<Vec<f64>> = None;
        for anchor in &placed {
            for offset in &offsets {
                let candidate = NestPosition {
                    x: anchor.position.x + offset.x,
                    y: anchor.position.y + offset.y,
                };
                if placed.iter().any(|p| nests_overlap(p.position, candidate)) {
                    continue;
                }
                let candidate_score = score(item, candidate, &placed);
                if best.is_none()
                    || best_score.is_none()
                    || is_better(&candidate_score, best_score.as_deref().unwrap_or(&[]))
                {
                    best = Some(candidate);
                    best_score = Some(candidate_score);
                }
            }
        }
        let position = best.unwrap_or_else(|| {
            let positions: Vec<NestPosition> = placed.iter().map(|p| p.position).collect();
            nearest_free_spot(&positions)
        });
        placed.push(Placement {
            item: item.clone(),
            position,
        });
    }
    placed
}

/// 纯几何密排一个簇：每放一个新窝都挑「与已放置的窝连线数最多、其次总距离最小」的位置。
pub fn build_cluster_offsets(size: usize) -> Vec<NestPosition> {
    if size == 0 {
        return Vec::new();
    }
    let items: Vec<usize> = (0..size).collect();
    let placed = place_greedy(&items, |_item, position, already| {
        let links = already
            .iter()
            .filter(|p| nests_connect(p.position, position))
            .count() as f64;
        let total: f64 = already
            .iter()
            .map(|p| center_distance(p.position, position))
            .sum();
        vec![links, -total]
    });
    let positions: Vec<NestPosition> = placed.iter().map(|p| p.position).collect();
    normalize(&positions)
}

/// 把若干个簇并排摆开：每个簇内部平移到左上角 (0,0)，簇间横向拉开 ≥24 单元。
pub fn arrange_clusters(clusters: &[Vec<NestPosition>]) -> Vec<Vec<NestPosition>> {
    let mut arranged: Vec<Vec<NestPosition>> = Vec::new();
    let mut cursor = 0i32;
    for cluster in clusters {
        if cluster.is_empty() {
            arranged.push(Vec::new());
            continue;
        }
        let normalized = normalize(cluster);
        arranged.push(
            normalized
                .iter()
                .map(|position| NestPosition {
                    x: cursor + position.x,
                    y: position.y,
                })
                .collect(),
        );
        let max_x = normalized
            .iter()
            .map(|position| position.x)
            .max()
            .unwrap_or(0)
            .max(0);
        cursor += max_x + GROUP_GAP;
    }
    arranged
}

/// 一条布局违规记录（跨组串线 / 重叠 / 本该成立却超距）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LayoutViolation {
    pub a: NestPosition,
    pub b: NestPosition,
    pub distance: f64,
}

/// 编组式布局校验报告（JSON 键名与原 TS 的 camelCase 一致）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayoutReport {
    pub ok: bool,
    pub cross_links: Vec<LayoutViolation>,
    pub overlaps: Vec<LayoutViolation>,
    pub out_of_range: Vec<LayoutViolation>,
}

/// 校验一份编组式布局。
///
/// - 跨组不能连线（防串窝）、任何组内/组间不能重叠；
/// - 传入 `intended_pairs`（声称会成立的配对）时，逐条检查是否真的在可连范围内。
pub fn check_layout(
    clusters: &[Vec<NestPosition>],
    intended_pairs: &[(NestPosition, NestPosition)],
) -> LayoutReport {
    let mut cross_links: Vec<LayoutViolation> = Vec::new();
    let mut overlaps: Vec<LayoutViolation> = Vec::new();
    let mut out_of_range: Vec<LayoutViolation> = Vec::new();

    for i in 0..clusters.len() {
        for j in (i + 1)..clusters.len() {
            for a in &clusters[i] {
                for b in &clusters[j] {
                    let distance = center_distance(*a, *b);
                    if nests_overlap(*a, *b) {
                        overlaps.push(LayoutViolation {
                            a: *a,
                            b: *b,
                            distance,
                        });
                    } else if distance <= PAIR_RANGE as f64 {
                        cross_links.push(LayoutViolation {
                            a: *a,
                            b: *b,
                            distance,
                        });
                    }
                }
            }
        }
        for m in 0..clusters[i].len() {
            for n in (m + 1)..clusters[i].len() {
                let a = clusters[i][m];
                let b = clusters[i][n];
                if nests_overlap(a, b) {
                    overlaps.push(LayoutViolation {
                        a,
                        b,
                        distance: center_distance(a, b),
                    });
                }
            }
        }
    }
    for (a, b) in intended_pairs {
        if nests_overlap(*a, *b) {
            continue;
        }
        let distance = center_distance(*a, *b);
        if distance > PAIR_RANGE as f64 {
            out_of_range.push(LayoutViolation {
                a: *a,
                b: *b,
                distance,
            });
        }
    }
    LayoutReport {
        ok: cross_links.is_empty() && overlaps.is_empty() && out_of_range.is_empty(),
        cross_links,
        overlaps,
        out_of_range,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(x: i32, y: i32) -> NestPosition {
        NestPosition { x, y }
    }

    fn all_pairs(points: &[NestPosition]) -> Vec<(NestPosition, NestPosition)> {
        let mut pairs = Vec::new();
        for i in 0..points.len() {
            for j in (i + 1)..points.len() {
                pairs.push((points[i], points[j]));
            }
        }
        pairs
    }

    fn close(a: f64, b: f64) {
        assert!((a - b).abs() < 1e-9, "{a} != {b}");
    }

    #[test]
    fn units_and_constants() {
        assert_eq!(NEST_SIZE, 8);
        assert_eq!(PAIR_RANGE, 17);
    }

    #[test]
    fn center_distance_is_euclidean() {
        close(center_distance(p(0, 0), p(8, 8)), 2f64.sqrt() * 8.0);
        close(center_distance(p(0, 0), p(9, 12)), 15.0);
    }

    #[test]
    fn overlap_is_chebyshev_below_8() {
        assert!(nests_overlap(p(0, 0), p(7, 7)));
        assert!(!nests_overlap(p(0, 0), p(8, 0)));
    }

    #[test]
    fn connect_within_17() {
        assert!(nests_connect(p(0, 0), p(8, 0)));
        assert!(nests_connect(p(0, 0), p(12, 12)));
        assert!(nests_connect(p(0, 0), p(8, 15)));
        assert!(!nests_connect(p(0, 0), p(16, 6)));
        assert!(!nests_connect(p(0, 0), p(20, 0)));
    }

    #[test]
    fn clusters_up_to_6_are_cliques() {
        for size in 1..=6usize {
            let offsets = build_cluster_offsets(size);
            assert_eq!(offsets.len(), size);
            for (a, b) in all_pairs(&offsets) {
                assert!(!nests_overlap(a, b));
                assert!(nests_connect(a, b));
            }
        }
    }

    #[test]
    fn clusters_above_6_fit_without_overlap() {
        for size in [7usize, 9, 11] {
            let offsets = build_cluster_offsets(size);
            assert_eq!(offsets.len(), size);
            for (a, b) in all_pairs(&offsets) {
                assert!(!nests_overlap(a, b));
            }
        }
    }

    #[test]
    fn empty_cluster() {
        assert!(build_cluster_offsets(0).is_empty());
        let arranged = arrange_clusters(&[vec![], build_cluster_offsets(2), vec![]]);
        assert_eq!(arranged.len(), 3);
        assert!(arranged[0].is_empty());
        assert!(arranged[2].is_empty());
    }

    #[test]
    fn arrange_clusters_separates_groups() {
        let clusters = arrange_clusters(&[build_cluster_offsets(4), build_cluster_offsets(2)]);
        assert!(GROUP_GAP > PAIR_RANGE);
        let report = check_layout(&clusters, &[]);
        assert!(report.ok);
        assert!(report.cross_links.is_empty());
        assert!(report.overlaps.is_empty());
        for a in &clusters[0] {
            for b in &clusters[1] {
                assert!(!nests_connect(*a, *b));
            }
        }
    }

    #[test]
    fn too_close_reports_cross_link() {
        let report = check_layout(&[vec![p(0, 0)], vec![p(12, 0)]], &[]);
        assert!(!report.ok);
        assert_eq!(report.cross_links.len(), 1);
        close(report.cross_links[0].distance, 12.0);
    }

    #[test]
    fn overlap_reported() {
        let report = check_layout(&[vec![p(0, 0)], vec![p(7, 0)]], &[]);
        assert!(!report.ok);
        assert_eq!(report.overlaps.len(), 1);
    }

    #[test]
    fn intended_pair_out_of_range() {
        let a = p(0, 0);
        let b = p(16, 6);
        let report = check_layout(&[vec![a, b]], &[(a, b)]);
        assert!(!report.ok);
        assert_eq!(report.out_of_range.len(), 1);
        close(
            report.out_of_range[0].distance,
            (16f64 * 16.0 + 6.0 * 6.0).sqrt(),
        );
    }

    #[test]
    fn intended_pair_in_range() {
        let a = p(0, 0);
        let b = p(8, 15);
        assert!(check_layout(&[vec![a, b]], &[(a, b)]).ok);
    }

    #[test]
    fn nearest_free_spot_finds_gap() {
        // 原点周围 8x8 的范围内被塞满后，应能找到不与任何已放窝重叠的位置。
        let placed: Vec<NestPosition> = (0..=16)
            .flat_map(|x| (0..=16).map(move |y| p(x, y)))
            .filter(|pos| pos.x % 8 == 0 && pos.y % 8 == 0)
            .collect();
        let spot = nearest_free_spot(&placed);
        assert!(!placed.iter().any(|q| nests_overlap(*q, spot)));
    }
}
