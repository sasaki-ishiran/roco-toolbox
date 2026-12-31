import { CollectNearbySection } from './sections/CollectNearbySection';
import { HomeCommonGridSection } from './sections/HomeCommonGridSection';
import { HomeStatusWidget } from './sections/HomeStatusWidget';
import { HomeToolsGridSection } from './sections/HomeToolsGridSection';
import { IdentitySection } from './sections/IdentitySection';
import { QuickEntriesSection } from './sections/QuickEntriesSection';
import { RareCalendarSection } from './sections/RareCalendarSection';
import { SettingsSection } from './sections/SettingsSection';
import type { SectionDef } from './types';

/**
 * 首页小组件宫格工作台配方（2026-12-31 去重升级）：
 *   1. 顶部身份卡（账号头像/昵称/同步切换 + 一行 3 等分快捷栏：我的积分 / 任务与礼包 / 绑定小阿布）
 *   2. 数据采集独立卡（单次采集 + 战斗/跑图持续采集 + 附近雷达/历史入口）
 *   3. 游戏功能区：
 *      - 「核心常用」3×2 带实时状态副标题图标宫格（精灵背包 / 我的蛋仓 / 换蛋集市 / 配窝看板 / 精灵图鉴 / 母本种公，支持自定义排序）
 *      - 「扩展玩法」4×1 图标宫格（珍稀日历 / 精灵赐福 / 附近奇遇 / 家园记录）
 *   4. 「工具与设置」3×2 图标宫格（纯 App 系统项：外观材质 / 数据备份 / 账号管理 / 使用教程 / 版本与关于 / 支持小布）
 */
const IDENTITY: SectionDef = {
  id: 'identity',
  title: '身份',
  render: IdentitySection,
};

const STATUS_WIDGET: SectionDef = {
  id: 'status-widget',
  title: '数据采集',
  render: HomeStatusWidget,
};

const COMMON_GRID: SectionDef = {
  id: 'common-grid',
  title: '核心常用',
  render: HomeCommonGridSection,
};

const TOOLS_GRID: SectionDef = {
  id: 'tools-grid',
  title: '工具与设置',
  render: HomeToolsGridSection,
};

/** 历史配方保留（便于单测与回退参考）。 */
const QUICK_ENTRIES: SectionDef = {
  id: 'quick-entries',
  title: '常用入口',
  render: QuickEntriesSection,
};

const COLLECT_NEARBY: SectionDef = {
  id: 'collect-nearby',
  title: '采集与附近',
  render: CollectNearbySection,
};

const RARE_CALENDAR: SectionDef = {
  id: 'rare-calendar',
  title: '珍稀刷新日历',
  render: RareCalendarSection,
};

const SETTINGS: SectionDef = {
  id: 'settings',
  title: '更多与设置',
  render: SettingsSection,
};

export const PROFILE_CARDS_V3: SectionDef[] = [
  IDENTITY,
  QUICK_ENTRIES,
  COLLECT_NEARBY,
  RARE_CALENDAR,
  SETTINGS,
];

/** 2026-12-29 首页小组件宫格工作台配方（线上默认）。 */
export const PROFILE_WORKBENCH_V4: SectionDef[] = [
  IDENTITY,
  STATUS_WIDGET,
  COMMON_GRID,
  TOOLS_GRID,
];

/** 线上使用哪份配方。 */
export const PROFILE_ACTIVE: SectionDef[] = PROFILE_WORKBENCH_V4;

export type SectionId = (typeof PROFILE_ACTIVE)[number]['id'];

/** 调试/测试用：按 id 找区块。 */
export function sectionById(recipe: readonly SectionDef[], id: string): SectionDef | undefined {
  return recipe.find((section) => section.id === id);
}
