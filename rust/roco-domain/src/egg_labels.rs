//! 蛋声音/体型标签口径（移植自 `src/shared/eggLabels.ts`）。
use crate::body_size::body_medal_of;
use crate::species::SpeciesBodySize;
pub fn voice_label_of(db: Option<f64>) -> String {
    let Some(db) = db else {
        return String::new();
    };
    if !db.is_finite() {
        return String::new();
    }
    if db == 100.0 {
        return "+100".into();
    }
    if db == -100.0 {
        return "-100".into();
    }
    if db >= 96.0 {
        return "婉转声".into();
    }
    if db <= -96.0 {
        return "粗嗓门".into();
    }
    String::new()
}
/// 蛋的声音 = (父 + 母) / 2 向零取整。
pub fn average_voice(father_db: f64, mother_db: f64) -> f64 {
    ((father_db + mother_db) / 2.0).trunc()
}
/// 亲本体型：按体重与物种阈值判定；缺体重或物种未收录时判不了（返回空串/小不点/大块头）。
pub fn body_medal_of_weight(size: Option<SpeciesBodySize>, weight_kg: Option<f64>) -> String {
    body_medal_of(size, weight_kg)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn voice_and_body_labels() {
        assert_eq!(voice_label_of(Some(100.0)), "+100");
        assert_eq!(voice_label_of(Some(-100.0)), "-100");
        assert_eq!(voice_label_of(Some(96.0)), "婉转声");
        assert_eq!(voice_label_of(Some(-96.0)), "粗嗓门");
        assert_eq!(voice_label_of(Some(95.9)), "");
        assert_eq!(voice_label_of(None), "");
        assert_eq!(voice_label_of(Some(f64::NAN)), "");
        assert_eq!(average_voice(103.0, 98.0), 100.0);
        assert_eq!(average_voice(-97.0, -98.0), -97.0);
        assert_eq!(body_medal_of_weight(None, Some(1.0)), "");
        let size = Some(SpeciesBodySize {
            small: 1.0,
            big: 2.0,
        });
        assert_eq!(body_medal_of_weight(size, Some(0.5)), "小不点");
        assert_eq!(body_medal_of_weight(size, Some(2.5)), "大块头");
        assert_eq!(body_medal_of_weight(size, Some(1.5)), "");
    }
}
