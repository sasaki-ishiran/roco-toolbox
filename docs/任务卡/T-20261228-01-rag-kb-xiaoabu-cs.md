---
id: T-20261228-04
title: 小布助手 RAG 知识库与 @小阿布 智能客服联动
type: L
state: done
stage: done
priority: P2
owner: lead
executor: lead + slot-1
created: 2026-12-28
updated: 2026-12-29
next_check: 2026-12-29
acceptance: node tools/sync-kb.mjs；小阿布知识库检索与受控自学习闭环验收
source: D:\QQBot\abu-work\lead\docs\任务卡\提案-小布助手RAG知识库与小阿布客服联动.md
---

# T-20261228-04（原 T-20261228-01）· 小布助手 RAG 知识库与 @小阿布 智能客服联动

## 落地状态
- 知识库（`docs/知识库/xiaobu-kb-bundle.md` + `tools/sync-kb.mjs` 秒级热同步）、`@小阿布` 智能客服与受控自学习已落地。

## 排期口径
- 团长 2026-12-28 确认：方案已入库留档，待当前核心功能完善并稳定发正式站后，纳入下一阶段**推广计划**启动实现。

## 关键架构评估（星星评审）
1. **方向很扎实**：小布助手侧维护一份公开 Markdown 知识库作为单一事实源，App 客服与 QQ 群 `@小阿布` 共用，一处更新两边生效。
2. **落地节奏克制**：P0 先整理公开 FAQ/上手/报错/命令文档，P1 先用 D1 FTS5 / 关键词混合检索上线 `POST /api/egg-bot/kb/search`（复用现有 `/api/egg-bot/` 鉴权），跑通闭环后再按需上 Cloudflare Vectorize 向量召回，成本最低、上线最快。
3. **安全边界清晰**：仅收录公开用户向文档，绝不混入密钥/内部地址/隐私数据；低置信度返回 `hits: []` 诚实转人工，不编造答案。

## 待启动里程碑
- P0：整理公开用户向 Markdown 知识库初稿（下载上手 / 蛋仓与集市 / 积分规则 / `rc` 命令 / 常见报错 / 更新公告）。
- P1：小布助手后端上线 `POST /api/egg-bot/kb/search` 到测试站。
- P2：小阿布 `@小阿布` 接入检索与上下文回答，在测试群 `876838100` 验收。
- P3：收集脱敏未命中高频问题，持续反哺知识库与产品新手引导。
