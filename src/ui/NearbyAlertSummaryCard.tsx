import { useState, type ReactNode } from 'react';
import { isBattleTargetEmpty, useBattleTarget } from '../collector/battleTargetStore';
import { useRustBridgeReady } from './useRustBridgeReady';
import { useRareAlert } from '../collector/rareAlertStore';
import { species } from '../data/catalog';
import { useNearbyFilter } from '../nearby/nearbyFilterStore';
import { useNearbyTargets } from '../nearby/nearbyTargetStore';
import {
  readOverlayAppearance,
  writeOverlayAppearance,
  type OverlayAppearance,
  type OverlaySize,
  type OverlayTheme,
} from '../nearby/overlayAppearance';

const BODY_LABEL: Record<'big' | 'small', string> = { big: '大块头', small: '小不点' };
const SPECIES_NAME = new Map(species.map((entry) => [entry.gameId, entry.name]));
const THEME_OPTIONS: ReadonlyArray<{ value: OverlayTheme; label: string }> = [
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
  { value: 'system', label: '跟随系统' },
];
const SIZE_OPTIONS: ReadonlyArray<{ value: OverlaySize; label: string }> = [
  { value: 'compact', label: '紧凑' },
  { value: 'standard', label: '标准' },
  { value: 'relaxed', label: '宽松' },
];

/**
 * 目标精灵单行显示：按当前 320–390px 卡片宽度留 16 个汉字位的预算，
 * 从前往后尽量放完整名字；放不下就截到「等 N 只」，绝不出现省略号／截半个名字。
 * 数量 N 永远是真实目标总数；连一个名字都放不下时只写「共 N 只」。
 */
export function fitTargetNames(names: readonly string[], budget = 16): string {
  if (names.length === 0) return '未指定';
  const all = names.join('、');
  if (all.length <= budget) return all;
  const suffix = ` 等 ${names.length} 只`;
  const shown: string[] = [];
  for (const name of names) {
    const candidate = `${[...shown, name].join('、')}${suffix}`;
    if (candidate.length > budget) break;
    shown.push(name);
  }
  return shown.length > 0 ? `${shown.join('、')}${suffix}` : `共 ${names.length} 只`;
}

export interface NearbyAlertSummaryCardProps {
  /** 本机目标数量；不传则取 store 里的目标数 */
  targetsCount?: number;
  /** 点击右上角「调整 ›」的回调 */
  onAdjust: () => void;
  /** 标题行最右侧额外操作（例如首页的「收起」按钮） */
  headerExtra?: ReactNode;
  testId?: string;
  adjustTestId?: string;
  itemTestIds?: {
    range?: string;
    species?: string;
    condition?: string;
    mode?: string;
  };
}

/**
 * 精灵出现提醒摘要卡（首页与附近页共用）：
 * - 对齐首页「数据采集」卡的轻量结构：顶行左标题 + 右侧「调整 ›」（+ 可选收起）；
 * - 2027-01-01：顺序统一为 显示范围 → 满足方式 → 命中条件 → 目标精灵（最后）；
 *   前三个允许折行，目标精灵固定单行、按宽度只列前几个 +「等 N 只」，不用省略号。
 */
export function NearbyAlertSummaryCard({
  targetsCount,
  onAdjust,
  headerExtra,
  testId = 'nearby-alert-summary-card',
  adjustTestId = 'nearby-alert-adjust',
  itemTestIds,
}: NearbyAlertSummaryCardProps) {
  const range = useNearbyFilter();
  const target = useBattleTarget();
  const targetIds = useNearbyTargets();
  const rareAlert = useRareAlert();
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [appearance, setAppearance] = useState<OverlayAppearance>(() => readOverlayAppearance());
  const updateAppearance = (patch: Partial<OverlayAppearance>) => {
    setAppearance(writeOverlayAppearance({ ...appearance, ...patch }));
  };
  const themeLabel = THEME_OPTIONS.find((item) => item.value === appearance.theme)?.label ?? '浅色';
  const sizeLabel = SIZE_OPTIONS.find((item) => item.value === appearance.size)?.label ?? '标准';
  const appearanceButtonClass = (active: boolean) =>
    `min-h-7 rounded-md px-2.5 text-[11px] transition-colors ${
      active
        ? 'bg-surface font-semibold text-accent-strong shadow-sm'
        : 'font-medium text-ink-soft active:bg-surface'
    }`;

  const effectiveTargets = targetsCount ?? targetIds.length;
  const targetNames = targetIds.map((gameId) => SPECIES_NAME.get(gameId) ?? `#${gameId}`);

  const rangeText =
    range === 'target'
      ? effectiveTargets <= 0
        ? '仅看指定精灵'
        : effectiveTargets <= 2 && targetNames.length === effectiveTargets
          ? `仅看指定精灵（${targetNames.join('、')}）`
          : `仅看指定精灵（${effectiveTargets} 只）`
      : range === 'rare'
        ? '仅看稀有'
        : '全部精灵（稀有优先）';

  const speciesText =
    targetNames.length > 0
      ? fitTargetNames(targetNames)
      : effectiveTargets > 0
        ? `共 ${effectiveTargets} 只`
        : '未指定';

  const targetValues = [
    ...target.natures,
    ...target.bodies.map((body) => BODY_LABEL[body]),
    ...target.voices,
    target.gender,
  ].filter((value) => value !== '');
  const conditionText = targetValues.length > 0 ? targetValues.join(' · ') : '未设置';

  const bridgeReady = useRustBridgeReady();
  const hasSpecies = targetNames.length > 0 || effectiveTargets > 0;
  const hasCondition = bridgeReady ? !isBattleTargetEmpty(target) : targetValues.length > 0;
  const anyActive = rareAlert || range !== 'all' || hasSpecies || hasCondition;

  const chipClass = (active: boolean) =>
    `inline-flex max-w-full items-center gap-1 rounded-lg px-2 py-1 text-caption ${
      active ? 'bg-accent-soft text-accent-strong' : 'bg-surface-raised/85 text-ink-soft'
    }`;

  return (
    <section
      data-kit="card"
      data-testid={testId}
      className="rounded-card border border-line-soft/80 bg-surface p-s3 shadow-card"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            aria-hidden="true"
            className={`size-2 shrink-0 rounded-full ${anyActive ? 'bg-accent' : 'bg-line-strong'}`}
          />
          <h3 className="truncate text-body font-semibold text-ink-strong">精灵出现提醒</h3>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            data-testid={adjustTestId}
            onClick={onAdjust}
            className="inline-flex min-h-6 items-center rounded-sm text-caption font-medium text-accent-strong transition-colors active:bg-surface-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            调整 ›
          </button>
          {headerExtra}
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <span data-testid={itemTestIds?.range} className={chipClass(range !== 'all')}>
          <span className={range !== 'all' ? 'shrink-0 opacity-75' : 'shrink-0 text-ink-muted'}>
            显示范围
          </span>
          <span className="min-w-0 font-medium">{rangeText}</span>
        </span>

        <span data-testid={itemTestIds?.mode} className={chipClass(false)}>
          <span className="shrink-0 text-ink-muted">满足方式</span>
          <span className="font-medium">
            {target.mode === 'all' ? '全部满足' : '满足任一'}
          </span>
        </span>

        <span data-testid={itemTestIds?.condition} className={chipClass(hasCondition)}>
          <span className={hasCondition ? 'shrink-0 opacity-75' : 'shrink-0 text-ink-muted'}>
            命中条件
          </span>
          <span className="min-w-0 font-medium">{conditionText}</span>
        </span>

        <span
          data-testid={itemTestIds?.species}
          className={chipClass(hasSpecies)}
          style={{ flexBasis: '100%' }}
        >
          <span className={hasSpecies ? 'shrink-0 opacity-75' : 'shrink-0 text-ink-muted'}>
            目标精灵
          </span>
          <span className="whitespace-nowrap font-medium">{speciesText}</span>
        </span>
      </div>

      {/* 同一张「精灵出现提醒」卡片向下延展：手机悬浮窗外观（主题 / 透明度 / 大小） */}
      <div className="mt-2 border-t border-line-soft pt-2">
        <button
          type="button"
          data-testid="nearby-appearance-toggle"
          aria-expanded={appearanceOpen}
          onClick={() => setAppearanceOpen((open) => !open)}
          className="flex min-h-8 w-full items-center justify-between gap-2 rounded-sm text-left active:bg-surface-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <span className="text-caption font-semibold text-ink-soft">悬浮窗外观</span>
          <span className="min-w-0 text-right text-[11px] text-ink-muted">
            {themeLabel} · 透明度 {appearance.opacity}% · {sizeLabel}
            <span aria-hidden="true" className="ml-1 inline-block">{appearanceOpen ? '▴' : '▾'}</span>
          </span>
        </button>
        {appearanceOpen ? (
          <div
            data-testid="nearby-appearance-panel"
            className="mt-1.5 space-y-2 rounded-xl bg-surface-sunken px-2.5 py-2"
          >
            <div className="flex items-center gap-2">
              <span className="w-11 shrink-0 text-[11px] text-ink-muted">主题</span>
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1 rounded-lg bg-line-soft/40 p-0.5">
                {THEME_OPTIONS.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    aria-pressed={appearance.theme === item.value}
                    data-testid={`nearby-appearance-theme-${item.value}`}
                    onClick={() => updateAppearance({ theme: item.value })}
                    className={appearanceButtonClass(appearance.theme === item.value)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-11 shrink-0 text-[11px] text-ink-muted">透明度</span>
              <input
                type="range"
                min={60}
                max={100}
                step={5}
                value={appearance.opacity}
                aria-label="悬浮窗透明度"
                data-testid="nearby-appearance-opacity"
                onChange={(event) => updateAppearance({ opacity: Number(event.target.value) })}
                className="h-1 min-w-0 flex-1"
                style={{ accentColor: 'var(--color-accent)' }}
              />
              <span className="w-9 shrink-0 text-right text-[11px] font-semibold tabular-nums text-ink-strong">
                {appearance.opacity}%
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-11 shrink-0 text-[11px] text-ink-muted">大小</span>
              <div className="flex min-w-0 flex-1 items-center gap-1 rounded-lg bg-line-soft/40 p-0.5">
                {SIZE_OPTIONS.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    aria-pressed={appearance.size === item.value}
                    data-testid={`nearby-appearance-size-${item.value}`}
                    onClick={() => updateAppearance({ size: item.value })}
                    className={appearanceButtonClass(appearance.size === item.value)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
