import { CollectNearbySection } from './sections/CollectNearbySection';
import { QuickEntriesSection } from './sections/QuickEntriesSection';
import { IdentitySection } from './sections/IdentitySection';
import { SettingsSection } from './sections/SettingsSection';
import type { SectionDef } from './types';
import { isEavonOffline } from '../../shared/eavonOffline';

/**
 * 「我的」页配方（2026-11-29 我的页 Phase 1.5：按确认过的原型 v2 逐块对齐）。
 *
 * 唯一基准是 `docs/preview/我的页-仿真v2-可标注-2026-11-29.html` 的 `renderPage()`：
 *   身份卡 → 四入口 2×2（蛋仓/积分/货架/订单，2026-12-07 替换蛋仓/小组）→ 采集/附近（pair）
 *   → 设置列表 → 版本号。
 *
 * 与 Phase 1 的差别（2026-11-29 审阅未过项）：
 * - 「本机采集 + 私有同步」整块从配方移除：同步能力进身份卡，采集能力进采集卡；
 * - 蛋仓/小组、采集/附近不再用 `when: hasData` 隐藏——原型里恒显示；
 * - 不再有「新用户空态」大虚线块：无数据时卡片自己写 0 / 暂无。
 *
 * 回退用 git（这一版是原型对齐的基线），不再保留多份历史配方数组。
 * 区块之间不互相 import；共享数据从 `ProfilePageContext` 进。
 */
const IDENTITY: SectionDef = {
  id: 'identity',
  title: '身份',
  render: IdentitySection,
};

/** 四入口 2×2（2026-12-07）：蛋仓 / 积分 / 货架 / 订单，常驻（无数据也渲染）。 */
const QUICK_ENTRIES: SectionDef = {
  id: 'quick-entries',
  title: '常用入口',
  render: QuickEntriesSection,
};

/** 采集 / 附近：一行两个组件卡，常驻；点开在整行下方展开历史 / 采集面板 / 筛选摘要。 */
const COLLECT_NEARBY: SectionDef = {
  id: 'collect-nearby',
  title: '采集与附近',
  render: CollectNearbySection,
};

const SETTINGS: SectionDef = {
  id: 'settings',
  title: '更多与设置',
  render: SettingsSection,
  // 不设 when：引导 / 导出 / 清空对所有状态都必须可达（新用户也要能看引导）。
  // 「不进首屏」靠配方顺序实现（排在卡片后面），不靠隐藏——隐藏会让新用户永远进不去。
};

/** 卡片版首屏（原型 v2 对齐）：四块都常驻，没有 when 门控。 */
export const PROFILE_CARDS_V3: SectionDef[] = [
  IDENTITY,
  QUICK_ENTRIES,
  COLLECT_NEARBY,
  SETTINGS,
];

/** 线上使用哪份配方。 */
export const PROFILE_ACTIVE: SectionDef[] = PROFILE_CARDS_V3;

/**
 * 离线自持包（VITE_EAVON_OFFLINE=1）过滤：隐藏「常用入口」四卡
 * （我的蛋仓 / 我的积分 / 我的货架 / 我的订单都会把用户带进换蛋页或在线积分 / 「登录后查看」）。
 * 其它构建原样返回同一份配方（4 个区块与原来完全一致）；调用时读 flag，便于测试 stubEnv 后生效。
 */
export function profileRecipeFor(recipe: readonly SectionDef[]): readonly SectionDef[] {
  return isEavonOffline() ? recipe.filter((section) => section.id !== QUICK_ENTRIES.id) : recipe;
}

export type SectionId = (typeof PROFILE_ACTIVE)[number]['id'];

/** 调试/测试用：按 id 找区块。 */
export function sectionById(recipe: readonly SectionDef[], id: string): SectionDef | undefined {
  return recipe.find((section) => section.id === id);
}
