//! eavon 离线自持包构建开关（移植自 `src/shared/eavonOffline.ts`）。
//! TS 侧读取 `import.meta.env.VITE_EAVON_OFFLINE`；Rust 侧调用时读取进程环境变量 `VITE_EAVON_OFFLINE`。
pub fn offline_flag(value: Option<&str>) -> bool {
    value == Some("1")
}

pub fn is_eavon_offline() -> bool {
    offline_flag(std::env::var("VITE_EAVON_OFFLINE").ok().as_deref())
}
