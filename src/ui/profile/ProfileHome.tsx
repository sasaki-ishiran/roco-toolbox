import { useEffect } from 'react';
import { useCaptureShareIngest } from '../../import/useCaptureIngest';
import { PROFILE_ACTIVE, profileRecipeFor } from './recipes';
import { resetProfilePanels } from './profilePanelStore';
import type { ProfilePageContext, SectionDef } from './types';

/**
 * 「我的」页的渲染器：按配方顺序逐块渲染，`when` 为 false 的块直接不出现（不占高度）。
 *
 * 页面壳（页签、二级分区、页脚版本）不在这里；这里只有首页的区块组合，
 * 所以删掉任意一块、或把配方换成 `PROFILE_STABLE_V1`，都不会影响别的页面。
 *
 * 2026-11-29 Phase 1.5：区块之间按原型 `.page{gap:10px}` 给 10px 间距
 * （四张卡之间、卡片与设置列表之间都不能贴死）。
 */
export interface ProfileHomeProps {
  ctx: ProfilePageContext;
  /** 默认用线上配方；测试可以传任意子集（含空数组） */
  recipe?: readonly SectionDef[];
}

export function ProfileHome({ ctx, recipe = PROFILE_ACTIVE }: ProfileHomeProps) {
  // 壳内采集（roco-share）的监听挂在首页级别：采集卡 / 设置弹层都不再持有它
  useCaptureShareIngest();
  // 离开「我的」首页时收起两块展开区（采集 / 实时会话本身不受影响）
  useEffect(() => resetProfilePanels, []);
  // 离线自持包先滤掉常用入口四卡，再按各区块自己的 when 门控（非离线两者都不变）
  const visible = profileRecipeFor(recipe).filter((section) => (section.when ? section.when(ctx) : true));
  return (
    <div
      data-testid="profile-home"
      data-sections={visible.map((section) => section.id).join(',')}
      className="flex flex-col gap-2.5"
    >
      {visible.map((section) => (
        <section.render key={section.id} ctx={ctx} />
      ))}
    </div>
  );
}
