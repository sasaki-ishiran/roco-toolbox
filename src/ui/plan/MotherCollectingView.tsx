import { useState } from 'react';
import type { MotherGroup, TargetMode } from '../../domain/petFilters';
import type { CollectionPlanCard } from '../../domain/collectionPlan';
import { useMotherPlan } from '../motherPlanStore';
import { PetAvatar } from '../PetAvatar';
import { PetCardLayout } from '../PetCardLayout';
import { Button } from '../primitives/Button';
import { useFirstScreenStagger } from '../primitives/useStagger';
import {
  collectingFooterClass,
  useMotherCollectionData,
  type CollectingFilter,
  type CollectingStatus,
} from '../useMotherCollectionData';
import type { NavigationIntent } from '../navigation';

export interface MotherCollectingViewProps {
  motherGroups: readonly MotherGroup[];
  missingNaturesByEgg: ReadonlyMap<number, readonly string[]>;
  eggGroupNames: Record<number, string>;
  /** 目标体型 / 声音口径（保留给上层传参，本机视图不再发布求蛋，无需渲染）。 */
  targetBody: '大块头' | '小不点';
  targetVoice: '+100' | '-100' | '婉转声' | '粗嗓门';
  mode: TargetMode;
  /** 异色条件开启时卡片头像用异色图 */
  shinyOnly?: boolean;
  onNavigate: (intent: NavigationIntent) => void;
}

/**
 * 收集中：状态快速筛选（带数字，点了就筛）
 */
function CollectingStatusBar({
  filters,
  value,
  onChange,
}: {
  filters: ReadonlyArray<{ value: CollectingFilter; label: string; count: number }>;
  value: CollectingFilter;
  onChange: (next: CollectingFilter) => void;
}) {
  if (filters.length <= 1) return null;
  return (
    <div
      className="flex gap-1 overflow-x-auto scrollbar-none"
      data-testid="mother-collecting-status"
      role="group"
      aria-label="收集中状态筛选"
    >
      {filters.map((filter) => {
        const active = filter.value === value;
        return (
          <button
            key={filter.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(filter.value)}
            data-testid={`collecting-status-${filter.value}`}
            className={`min-h-[28px] shrink-0 rounded-md border px-2 text-[11px] ${
              active
                ? 'border-emerald-500 bg-emerald-50 font-medium text-emerald-700'
                : 'border-slate-200 bg-white text-slate-500'
            }`}
          >
            {`${filter.label} ${filter.count}`}
          </button>
        );
      })}
    </div>
  );
}

function CollectingCards({
  cards,
  eggGroupNames,
  received,
  filtered,
  shiny = false,
  onClearFilter,
}: {
  cards: readonly CollectionPlanCard[];
  eggGroupNames: Record<number, string>;
  /** 已收到、已归「已收集」的条数：空态要说清楚去哪了 */
  received: number;
  /** 当前是否处于状态筛选（空态文案不同） */
  filtered: boolean;
  /** 异色条件开启时卡片头像用异色图 */
  shiny?: boolean;
  onClearFilter: () => void;
}) {
  /** 收集中卡片：首屏 stagger（切换状态筛选时卡片集合变了就重播当前首屏） */
  const staggerRef = useFirstScreenStagger<HTMLUListElement>(
    cards.map((card) => card.eggGameId).join('|'),
  );
  if (cards.length === 0) {
    return (
      <div
        className="rounded-xl border border-dashed border-slate-200 bg-white px-3 py-6 text-center text-xs text-slate-500"
        data-testid="mother-collecting-empty"
      >
        {filtered ? (
          <>
            这一状态下没有收集中精灵。
            <Button variant="text" size="sm" className="ml-1" onClick={onClearFilter}>
              显示全部
            </Button>
          </>
        ) : received > 0 ? (
          `收集中都收到了，已转到「已收集」（${received} 条）。`
        ) : (
          '还没有收集中精灵。先在未收集卡片点“计划”。'
        )}
      </div>
    );
  }
  return (
    <ul ref={staggerRef} className="grid grid-cols-4 gap-1" data-stagger-grid data-testid="mother-collecting-cards">
      {cards.map((card) => (
        <li key={card.eggGameId} className="min-w-0">
          <PetCardLayout
            testId="mother-collecting-card"
            name={card.name}
            number={card.number}
            eggGroups={card.eggGroups.map((id) => eggGroupNames[id] ?? `蛋组${id}`)}
            natures={card.natures}
            size="tall"
            /* 整卡统一白底：状态只由底条承担（2026-11-22 用户口径） */
            status="uncollected"
            fitName
            avatar={<PetAvatar gameId={card.eggGameId} name={card.name} shiny={shiny} size={48} />}
            title={card.statusDetail}
            footer={
              <span
                className={`h-full w-full truncate px-1 text-center text-[10px] font-medium leading-[18px] ${collectingFooterClass(
                  card.status as CollectingStatus,
                )}`}
                title={card.statusDetail}
              >
                {card.statusLabel}
              </span>
            }
          />
        </li>
      ))}
    </ul>
  );
}

/**
 * 收集 · 母本 · 收集中（2026-12-08 S35 小组下线后）。
 *
 * 只保留**本机计划**这一视图：进度、状态筛选、已收集回执都按本机计划算。
 * 原来「组内进度 / 组内求蛋 / 组内认领」整块（`GroupCollecting` + `GroupEggRequestSheet`）
 * 随小组一起删除；这一版不发布求蛋（定制需求另做）。
 */
export function MotherCollectingView({
  motherGroups,
  missingNaturesByEgg,
  eggGroupNames,
  shinyOnly = false,
  onNavigate,
}: MotherCollectingViewProps) {
  const [filter, setFilter] = useState<CollectingFilter>('all');
  const plan = useMotherPlan();
  const data = useMotherCollectionData({
    planKeys: plan,
    motherGroups: motherGroups.map((group) => ({
      chainKey: group.chainKey,
      eggGameId: group.eggGameId,
      formLabel: group.formLabel,
      number: group.number,
      eggGroups: group.eggGroups,
    })),
    naturesByEgg: missingNaturesByEgg,
    demands: [],
    trades: [],
    members: [],
    viewerAccountId: '',
  });

  return (
    <section className="space-y-2" data-testid="mother-collecting-view">
      <CollectingStatusBar filters={data.filters} value={filter} onChange={setFilter} />
      <CollectingCards
        cards={data.visible(filter)}
        eggGroupNames={eggGroupNames}
        received={data.received}
        filtered={filter !== 'all'}
        shiny={shinyOnly}
        onClearFilter={() => setFilter('all')}
      />
      {/* 收集中卡原来点开是「组内求蛋」；小组下线后这一版没有发布入口，保留一行去集市的引导。 */}
      <div className="rounded-xl border border-dashed border-slate-200 bg-white px-3 py-2 text-center text-[11px] text-slate-500">
        集市里没有的蛋，可以在「换蛋 · 计划收集」里记一笔。
        <Button
          variant="text"
          size="sm"
          className="ml-1"
          onClick={() => onNavigate({ type: 'tab', page: 'groups' })}
        >
          去换蛋
        </Button>
      </div>
    </section>
  );
}
