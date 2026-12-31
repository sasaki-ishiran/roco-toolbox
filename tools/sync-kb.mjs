#!/usr/bin/env node
/**
 * 一键同步小布助手智能客服知识库（单一事实源 → 小阿布代码仓 + 线上运行目录）。
 *
 * 原理：小阿布 `RocomUID/utils/ai_cs.py` 的 `load_kb_bundle()` 每次收到 `@小阿布` 提问时
 * 按文件 mtime 自动热加载 `xiaobu-kb-bundle.md`，因此同步到运行目录后**无需重启机器人即实时生效**。
 *
 * 用法：node tools/sync-kb.mjs
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const MAX_KB_CHARS = 12000;
const SOURCE = resolve(process.cwd(), 'docs/知识库/xiaobu-kb-bundle.md');
const TARGETS = [
  {
    label: '小阿布开发仓 (abu-work/lead)',
    path: 'D:\\QQBot\\abu-work\\lead\\RocomUID\\utils\\kb\\xiaobu-kb-bundle.md',
  },
  {
    label: '小阿布线上运行目录 (gsuid_core 实时热加载)',
    path: 'D:\\QQBot\\gsuid_core\\gsuid_core\\plugins\\RocomUID\\RocomUID\\utils\\kb\\xiaobu-kb-bundle.md',
  },
];

if (!existsSync(SOURCE)) {
  console.error(`[sync-kb] 源文件不存在：${SOURCE}`);
  process.exit(1);
}

const content = readFileSync(SOURCE, 'utf8');
const charCount = [...content.trim()].length;
const hash = createHash('sha256').update(content).digest('hex').slice(0, 12);

if (charCount > MAX_KB_CHARS) {
  console.error(`[sync-kb] 知识库字符数超限：${charCount} > ${MAX_KB_CHARS}，请精简后再同步！`);
  process.exit(1);
}

console.log(`[sync-kb] 源文件：${SOURCE}`);
console.log(`[sync-kb] 字符数：${charCount} / ${MAX_KB_CHARS} | sha256: ${hash}`);

let synced = 0;
for (const target of TARGETS) {
  const parent = dirname(target.path);
  if (!existsSync(dirname(parent))) {
    console.warn(`[sync-kb] 跳过（目录不存在）：${target.label} -> ${target.path}`);
    continue;
  }
  mkdirSync(parent, { recursive: true });
  copyFileSync(SOURCE, target.path);
  const verifyHash = createHash('sha256').update(readFileSync(target.path, 'utf8')).digest('hex').slice(0, 12);
  if (verifyHash !== hash) {
    console.error(`[sync-kb] 回读哈希不一致：${target.path}`);
    process.exit(1);
  }
  console.log(`[sync-kb] ✓ 已同步 -> ${target.label} (${verifyHash})`);
  synced += 1;
}

if (synced === 0) {
  console.error('[sync-kb] 未命中任何目标目录');
  process.exit(1);
}
console.log(`[sync-kb] 完成（共同步 ${synced} 处；小阿布线上按 mtime 自动热加载，下一次 @小阿布 立即生效）`);
