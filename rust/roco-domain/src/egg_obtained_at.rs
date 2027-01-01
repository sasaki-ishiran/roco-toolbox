//! 获得时间口径（移植自 `src/shared/eggObtainedAt.ts`）。
//! 只接受可解析的时间串；缺失、空串、纯空白、超长、坏值一律当作「没有」。
fn is_leap(y: i64) -> bool {
    (y % 4 == 0 && y % 100 != 0) || y % 400 == 0
}
fn days_in_month(y: i64, m: i64) -> i64 {
    match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => {
            if is_leap(y) {
                29
            } else {
                28
            }
        }
        _ => 0,
    }
}
fn digits(s: &str, from: usize, n: usize) -> Option<i64> {
    let b = s.as_bytes();
    if from + n > b.len() {
        return None;
    }
    let mut v = 0i64;
    for i in from..from + n {
        if !b[i].is_ascii_digit() {
            return None;
        }
        v = v * 10 + (b[i] - b'0') as i64;
    }
    Some(v)
}
/// 近似 `Date.parse`：接受 ISO 8601 日期/时间（含 Z 或 ±HH:MM 偏移、可选毫秒）与 `YYYY-MM-DD`。
pub fn is_parseable_time(text: &str) -> bool {
    let b = text.as_bytes();
    let Some(y) = digits(text, 0, 4) else {
        return false;
    };
    if b.len() < 10 || b[4] != b'-' {
        return false;
    }
    let Some(mo) = digits(text, 5, 2) else {
        return false;
    };
    if b[7] != b'-' {
        return false;
    }
    let Some(d) = digits(text, 8, 2) else {
        return false;
    };
    if !(1..=12).contains(&mo) || d < 1 || d > days_in_month(y, mo) {
        return false;
    }
    if b.len() == 10 {
        return true;
    }
    if b.len() < 16 || (b[10] != b'T' && b[10] != b' ') {
        return false;
    }
    let Some(h) = digits(text, 11, 2) else {
        return false;
    };
    if b[13] != b':' {
        return false;
    }
    let Some(mi) = digits(text, 14, 2) else {
        return false;
    };
    if h > 23 || mi > 59 {
        return false;
    }
    let mut i = 16usize;
    if i < b.len() && b[i] == b':' {
        let Some(s) = digits(text, i + 1, 2) else {
            return false;
        };
        if s > 59 {
            return false;
        }
        i += 3;
        if i < b.len() && b[i] == b'.' {
            i += 1;
            let start = i;
            while i < b.len() && b[i].is_ascii_digit() {
                i += 1;
            }
            if i == start {
                return false;
            }
        }
    }
    if i == b.len() {
        return true;
    }
    if b[i] == b'Z' || b[i] == b'z' {
        return i + 1 == b.len();
    }
    if b[i] == b'+' || b[i] == b'-' {
        if i + 6 != b.len() || b[i + 3] != b':' {
            return false;
        }
        let Some(oh) = digits(text, i + 1, 2) else {
            return false;
        };
        let Some(om) = digits(text, i + 4, 2) else {
            return false;
        };
        return oh <= 23 && om <= 59;
    }
    false
}
pub fn obtained_at_of(value: Option<&str>) -> Option<String> {
    let text = value?.trim();
    if text.is_empty() || text.chars().count() > 40 || !is_parseable_time(text) {
        return None;
    }
    Some(text.to_string())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn obtained_at_rules() {
        assert_eq!(
            obtained_at_of(Some(" 2026-12-01T08:00:00.000Z ")),
            Some("2026-12-01T08:00:00.000Z".into())
        );
        assert_eq!(
            obtained_at_of(Some("2026-12-01")),
            Some("2026-12-01".into())
        );
        assert_eq!(obtained_at_of(Some("")), None);
        assert_eq!(obtained_at_of(Some("   ")), None);
        assert_eq!(obtained_at_of(None), None);
        assert_eq!(obtained_at_of(Some("not a date")), None);
        assert_eq!(obtained_at_of(Some("2026-02-30T00:00:00Z")), None);
        assert_eq!(obtained_at_of(Some(&"2".repeat(41))), None);
    }
}
