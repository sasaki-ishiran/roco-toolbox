/**
 * 旧概念话术的中性化（2026-12-08 S35 小组下线）。
 *
 * 用在两处：
 * - 服务端错误话术（`functions/**` 本轮不改，返回里仍可能带「小组」）；
 * - 历史更新日志（`src/data/changelog.json` 是历史原文，不篡改，只在展示时替换）。
 *
 * 口径：用户可见文本里不再出现「小组 / 组内广场 / 我的收集」。
 */
export function neutralGroupWords(text: string): string {
  return text
    .replace(/组内广场/g, '集市')
    .replace(/我的收集/g, '计划收集')
    .replace(/小组/g, '换蛋页')
    .replace(/组员/g, '对方')
    .replace(/组长/g, '管理员');
}
