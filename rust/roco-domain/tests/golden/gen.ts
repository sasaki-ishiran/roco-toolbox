/**
 * 已冻结（2027-01-01，Rust 全量迁移 T-20270101-02）。
 *
 * 全量迁移已删除原 TypeScript 领域源文件，本脚本不能再 import 它们重新生成 golden。
 * 已入库的预期输出（rust/roco-domain/tests/golden/expected.json）是唯一基线：只读、不得重算覆盖。
 * 本文件仅保留为“冻结提示”占位；任何调用都会直接失败退出。
 */
console.error('golden 生成器已冻结：原 TS 领域源已删除，禁止重新生成 rust/roco-domain/tests/golden/expected.json。');
console.error('请直接使用已入库的 golden 基线做对照：node --test rust/acceptance/*.test.mjs');
process.exit(1);
