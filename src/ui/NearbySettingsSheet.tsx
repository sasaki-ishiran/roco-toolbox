import { useMemo, useState } from 'react';
import { track } from '../api/analytics';
import { useRustBridgeReady } from './useRustBridgeReady';
import {
  isBattleTargetEmpty,
  setBattleTarget,
  useBattleTarget,
  type BattleTarget,
} from '../collector/battleTargetStore';
import { useCaptureFocus } from '../collector/captureFocusStore';
import { isDesktopOverlaySupported } from '../collector/desktopOverlay';
import { isDesktopShell } from '../collector/nativeCollector';
import { toggleRareAlert, useRareAlert } from '../collector/rareAlertStore';
import { allNatureNames, eggGroupNames, species, targetNaturePool } from '../data/catalog';
import { fuzzySpeciesScore } from '../domain/blessing';
import type { PetTag } from '../domain/petFilters';
import { setNearbyFilter, useNearbyFilter, type NearbyFilter } from '../nearby/nearbyFilterStore';
import {
  clearNearbyTargets,
  toggleNearbyTarget,
  useNearbyTargets,
} from '../nearby/nearbyTargetStore';
import { hasNearbyOverlayShell } from '../nearby/overlayBridge';
import { resolveDesktopOverlayPanels, resolveOverlayPanels } from '../nearby/overlayMode';
import {
  isLastEnabledNearbyOverlayPanel,
  setNearbyOverlayPanels,
  useNearbyOverlayPanelsManual,
} from '../nearby/overlayPanels';
import { InlineMultiSelect } from './primitives/InlineMultiSelect';
import { InlineSelect } from './primitives/InlineSelect';
import { ModalSurface } from './primitives/ModalSurface';
import { NatureFilterPanel } from './primitives/NatureFilterPanel';
import { SearchField } from './primitives/SearchField';
import { SegmentedControl } from './primitives/SegmentedControl';

const SPECIES_NAME = new Map(species.map((entry) => [entry.gameId, entry.name]));
const TARGET_SEARCH_LIMIT = 60;

/** 内联性格面板复用 MyPets 的 NatureFilterPanel：目录里的全部性格（策划性格池在前）。 */
const NATURE_NAMES = [...new Set([...targetNaturePool.map((entry) => entry.name), ...allNatureNames])];
const NATURE_TAGS: PetTag[] = NATURE_NAMES.map((name) => ({
  id: `nature:${name}`,
  kind: 'nature',
  label: name,
}));

export interface NearbySettingsSheetProps {
  open: boolean;
  onClose: () => void;
  /** 桌面小窗高级项：点击穿透 */
  desktopOverlayVisible?: boolean;
  overlayClickThrough?: boolean;
  onToggleClickThrough?: () => void;
}

/**
 * 统一「筛选与提醒」抽屉（2027-01-01 二期）：
 * - 只有 open === true 才挂载内容和订阅，关着时不占任何渲染开销；
 * - 抽屉里只有一套「提醒目标」：强提醒总开关 + 精灵名单 + 属性条件 + 显示范围 + 悬浮窗模块；
 * - 性格筛选直接内联折叠展开（复用 NatureFilterPanel），不再弹二次弹窗；
 * - 精灵名单与属性条件仍分别读写 nearbyTargetStore / battleTargetStore，老配置不丢。
 */
export function NearbySettingsSheet(props: NearbySettingsSheetProps) {
  if (!props.open) return null;
  return <NearbySettingsSheetContent {...props} />;
}

function NearbySettingsSheetContent({
  open,
  onClose,
  desktopOverlayVisible = false,
  overlayClickThrough = false,
  onToggleClickThrough,
}: NearbySettingsSheetProps) {
  const [targetQuery, setTargetQuery] = useState('');
  const [natureOpen, setNatureOpen] = useState(false);
  const [showAllNatures, setShowAllNatures] = useState(false);
  const rareAlert = useRareAlert();
  const filter = useNearbyFilter();
  const targets = useNearbyTargets();
  const battleTarget = useBattleTarget();
  const captureFocus = useCaptureFocus();
  const manualPanels = useNearbyOverlayPanelsManual();

  const desktop = isDesktopShell();
  const panels = desktop
    ? resolveDesktopOverlayPanels(manualPanels)
    : resolveOverlayPanels(captureFocus, manualPanels);
  const shellSupported = hasNearbyOverlayShell() || (desktop && isDesktopOverlaySupported());
  const bridgeReady = useRustBridgeReady();
  const battleSet = bridgeReady ? !isBattleTargetEmpty(battleTarget) : false;

  const targetMatches = useMemo(() => {
    const keyword = targetQuery.trim();
    if (!keyword) return [];
    return species
      .map((entry) => ({
        entry,
        score: Math.min(
          fuzzySpeciesScore(entry.name, keyword),
          entry.officialName ? fuzzySpeciesScore(entry.officialName, keyword) : 99,
        ),
      }))
      .filter(({ score }) => score < 99)
      .sort((a, b) => a.score - b.score)
      .slice(0, TARGET_SEARCH_LIMIT)
      .map(({ entry }) => entry);
  }, [targetQuery]);

  const selectedNatures = useMemo(
    () => new Set(battleTarget.natures.map((name) => `nature:${name}`)),
    [battleTarget.natures],
  );

  const updateNatures = (natures: string[]) => {
    track('nearby_alert_action', { action: 'battle_settings' });
    setBattleTarget({ natures });
  };

  const toggleNature = (tagId: string) => {
    const name = tagId.startsWith('nature:') ? tagId.slice('nature:'.length) : tagId;
    updateNatures(
      battleTarget.natures.includes(name)
        ? battleTarget.natures.filter((item) => item !== name)
        : [...battleTarget.natures, name],
    );
  };

  const toggleNatureMany = (tags: readonly PetTag[]) => {
    const names = tags.map((tag) => (tag.id.startsWith('nature:') ? tag.id.slice('nature:'.length) : tag.id));
    if (names.length === 0) return;
    const allSelected = names.every((name) => battleTarget.natures.includes(name));
    updateNatures(
      allSelected
        ? battleTarget.natures.filter((name) => !names.includes(name))
        : [...new Set([...battleTarget.natures, ...names])],
    );
  };

  const toggleOverlayPanel = (key: 'battle' | 'nearby') => {
    const on = panels[key];
    const next = { ...panels, [key]: !on };
    if (!next.battle && !next.nearby) return;
    setNearbyOverlayPanels(next);
  };

  const rangeOptions: Array<{ value: NearbyFilter; label: string; disabled?: boolean }> = [
    { value: 'all', label: '全部精灵（稀有优先）' },
    { value: 'rare', label: '仅看稀有' },
    {
      value: 'target',
      label: targets.length > 0 ? `仅看指定精灵（${targets.length} 只）` : '仅看指定精灵',
      disabled: targets.length === 0,
    },
  ];

  return (
    <ModalSurface
      open={open}
      title="精灵出现提醒"
      placement="sheet"
      size="lg"
      onClose={onClose}
      testId="nearby-settings-sheet"
      closeTestId="nearby-settings-close"
      footer={(
        <button
          type="button"
          onClick={onClose}
          data-testid="nearby-settings-done"
          className="min-h-[40px] w-full rounded-xl bg-accent text-sm font-semibold text-on-accent transition-opacity active:opacity-85"
        >
          完成
        </button>
      )}
    >
      <div className="space-y-4 px-4 py-3">
        <section
          className="space-y-3.5"
          data-tour="nearby-filters"
          data-testid="nearby-settings-radar"
        >
          <div>
            <h3 className="text-body font-semibold text-ink-strong">提醒目标</h3>
            <p className="text-caption text-ink-muted">跑图与赛季奇遇共用一套目标，命中即强提醒</p>
          </div>

          {/* 强提醒总开关 */}
          <div className="flex items-center justify-between gap-3 rounded-2xl bg-surface-raised/75 px-3 py-2.5">
            <div className="min-w-0">
              <p className="text-body font-semibold text-ink-strong">强提醒</p>
              <p className="text-caption text-ink-muted">命中目标或出现 ±100dB / 双牌稀有精灵时通知并震动</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={rareAlert}
              aria-label="强提醒"
              data-testid="nearby-alert-rare"
              onClick={() => toggleRareAlert()}
              className={`min-h-8 shrink-0 rounded-full px-3 text-caption font-semibold transition-colors ${
                rareAlert
                  ? 'bg-accent-soft text-accent-strong'
                  : 'bg-surface text-ink-muted shadow-sm'
              }`}
            >
              {rareAlert ? '已开启' : '已关闭'}
            </button>
          </div>

          {/* 目标精灵 */}
          <div className="space-y-2 border-t border-line-soft pt-3">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-body font-medium text-ink-strong">目标精灵</h4>
              {targets.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    clearNearbyTargets();
                    if (filter === 'target') setNearbyFilter('all');
                  }}
                  data-testid="nearby-target-clear-all"
                  className="min-h-7 text-caption font-medium text-ink-muted transition-colors active:text-ink"
                >
                  清空目标
                </button>
              ) : null}
            </div>
            <SearchField
              label="搜索精灵"
              value={targetQuery}
              onValueChange={setTargetQuery}
              placeholder="输入精灵名加入目标精灵…"
              testId="nearby-target-search"
            />
            {targets.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5" data-testid="nearby-target-selected">
                {targets.map((gameId) => (
                  <button
                    key={gameId}
                    type="button"
                    onClick={() => toggleNearbyTarget(gameId)}
                    aria-label={`移除 ${SPECIES_NAME.get(gameId) ?? gameId}`}
                    className="inline-flex min-h-7 items-center gap-1 rounded-full border border-accent-line bg-accent-soft px-2.5 text-caption font-medium text-accent-strong"
                  >
                    <span>{SPECIES_NAME.get(gameId) ?? `#${gameId}`}</span>
                    <span aria-hidden="true">×</span>
                  </button>
                ))}
              </div>
            ) : null}
            {targetQuery.trim() !== '' ? (
              <div className="max-h-44 divide-y divide-line-soft overflow-y-auto rounded-xl border border-line-soft bg-surface px-2.5">
                {targetMatches.length === 0 ? (
                  <p className="py-4 text-center text-caption text-ink-muted">没有匹配的精灵，换个关键词试试</p>
                ) : (
                  targetMatches.map((entry) => {
                    const on = targets.includes(entry.gameId);
                    return (
                      <button
                        key={entry.gameId}
                        type="button"
                        aria-pressed={on}
                        onClick={() => {
                          track('nearby_alert_action', { action: 'manage_targets' });
                          toggleNearbyTarget(entry.gameId);
                        }}
                        data-testid={`nearby-target-option-${entry.gameId}`}
                        className="flex min-h-[40px] w-full items-center gap-2.5 py-1.5 text-left"
                      >
                        <span
                          aria-hidden="true"
                          className={`grid h-[18px] w-[18px] shrink-0 place-items-center rounded-md border text-[11px] leading-none ${
                            on
                              ? 'border-accent bg-accent text-on-accent'
                              : 'border-line-strong text-transparent'
                          }`}
                        >
                          ✓
                        </span>
                        <span className="text-body font-medium text-ink-strong">{entry.name}</span>
                        <span className="text-caption text-ink-muted">
                          {entry.eggGroups.length > 0 ? eggGroupNames[entry.eggGroups[0]!] ?? '' : ''}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            ) : null}
          </div>

          {/* 品相条件 */}
          <div className="space-y-2.5 border-t border-line-soft pt-3" data-testid="battle-target-editor">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-body font-medium text-ink-strong">命中条件</h4>
              {battleSet ? (
                <button
                  type="button"
                  data-testid="battle-target-reset"
                  onClick={() => setBattleTarget({ natures: [], gender: '', voices: [], bodies: [], mode: 'any' })}
                  className="min-h-7 text-caption font-medium text-ink-muted transition-colors active:text-ink"
                >
                  重置条件
                </button>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                aria-expanded={natureOpen}
                aria-label={`性格条件：${battleTarget.natures.length > 0 ? `已选 ${battleTarget.natures.length} 项` : '不限'}`}
                data-testid="battle-target-nature"
                onClick={() => setNatureOpen((value) => !value)}
                className={`inline-flex min-h-[32px] items-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                  battleTarget.natures.length > 0
                    ? 'border-accent-line bg-accent-soft text-accent-strong'
                    : 'border-line bg-surface text-ink-soft'
                }`}
              >
                <span>
                  {battleTarget.natures.length > 0
                    ? `性格 · ${battleTarget.natures.length} 项`
                    : '性格不限'}
                </span>
                <span aria-hidden="true" className="text-[10px] text-ink-muted">{natureOpen ? '▲' : '▼'}</span>
              </button>
              <InlineSelect
                label="目标性别"
                value={battleTarget.gender}
                options={[
                  { value: '', label: '性别不限' },
                  { value: '公', label: '公' },
                  { value: '母', label: '母' },
                ]}
                onValueChange={(gender) => setBattleTarget({ gender: gender as '' | '公' | '母' })}
                testId="battle-target-gender"
                optionTestId={(value) => `battle-target-gender-${value || 'any'}`}
              />
              <InlineMultiSelect
                label="目标声音"
                values={battleTarget.voices}
                options={[
                  { value: '+100', label: '+100' },
                  { value: '-100', label: '-100' },
                  { value: '婉转声', label: '婉转声' },
                  { value: '粗嗓门', label: '粗嗓门' },
                ]}
                onValuesChange={(voices) => setBattleTarget({ voices: voices as BattleTarget['voices'] })}
                allLabel="声音不限"
                unit="项"
                testId="battle-target-voice"
                menuTestId="battle-target-voice-menu"
                optionTestId={(value) => `battle-target-voice-${value || 'any'}`}
              />
              <InlineMultiSelect
                label="目标体型"
                values={battleTarget.bodies}
                options={[
                  { value: 'big', label: '大块头' },
                  { value: 'small', label: '小不点' },
                ]}
                onValuesChange={(bodies) => setBattleTarget({ bodies: bodies as BattleTarget['bodies'] })}
                allLabel="体型不限"
                unit="项"
                testId="battle-target-body"
                menuTestId="battle-target-body-menu"
                optionTestId={(value) => `battle-target-body-${value || 'any'}`}
              />
            </div>
            {natureOpen ? (
              <div className="rounded-xl bg-surface-raised/65 p-2">
                <NatureFilterPanel
                  tags={NATURE_TAGS}
                  selected={selectedNatures}
                  onToggle={toggleNature}
                  onToggleMany={toggleNatureMany}
                  onClear={() => updateNatures([])}
                  showAll={showAllNatures}
                  onShowAllChange={setShowAllNatures}
                  testId="nearby-nature-filter"
                />
              </div>
            ) : null}
            <SegmentedControl
              label="目标匹配方式"
              value={battleTarget.mode}
              options={[
                { value: 'any', label: '满足其一' },
                { value: 'all', label: '全部满足' },
              ]}
              onValueChange={(mode) => setBattleTarget({ mode: mode as 'any' | 'all' })}
              optionTestId={(value) => `battle-target-mode-${value}`}
            />
          </div>

          {/* 显示范围：文案直白，不再叫「目标档」 */}
          <div className="space-y-2 border-t border-line-soft pt-2.5">
            <h4 className="text-body font-medium text-ink-strong">显示范围</h4>
            <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="显示范围">
              {rangeOptions.map((option) => {
                const on = filter === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={on}
                    disabled={option.disabled}
                    data-testid={`nearby-filter-${option.value}`}
                    onClick={() => setNearbyFilter(option.value)}
                    className={`flex min-h-[40px] items-center justify-center rounded-lg border px-1 text-center text-[11px] font-medium leading-tight transition-colors disabled:opacity-50 ${
                      on
                        ? 'border-accent-line bg-accent text-on-accent'
                        : 'border-line bg-surface text-ink-soft'
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 悬浮窗模块 */}
          {shellSupported ? (
            <div className="space-y-2.5 border-t border-line-soft pt-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h4 className="text-body font-medium text-ink-strong">
                    {desktop ? '悬浮窗显示模块' : '悬浮窗模块'}
                  </h4>
                  <p className="text-caption text-ink-muted">
                    {desktop ? '至少保留一项展示' : '只开一项时跟随上方模式切换；两项都开为双开，切 Tab 不变'}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5" data-testid="nearby-alert-panels">
                  {(['battle', 'nearby'] as const).map((key) => {
                    const on = panels[key];
                    const locked = isLastEnabledNearbyOverlayPanel(panels, key);
                    return (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={on}
                        disabled={locked}
                        data-testid={`nearby-alert-panel-${key}`}
                        onClick={() => toggleOverlayPanel(key)}
                        className={`min-h-8 rounded-full border px-3 text-caption font-semibold transition-colors ${
                          on
                            ? 'border-accent-line bg-accent-soft text-accent-strong'
                            : 'border-line bg-surface text-ink-muted'
                        } disabled:opacity-60`}
                      >
                        {key === 'battle' ? '战斗' : '跑图'}
                      </button>
                    );
                  })}
                </div>
              </div>

              {desktop && desktopOverlayVisible && onToggleClickThrough ? (
                <div className="flex items-center justify-between gap-2 border-t border-line-soft pt-2.5">
                  <div className="min-w-0">
                    <p className="text-body font-medium text-ink">小窗鼠标穿透</p>
                    <p className="text-caption text-ink-muted">点击直接落入游戏，按 Ctrl+Alt+O 恢复</p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={overlayClickThrough}
                    onClick={onToggleClickThrough}
                    className={`min-h-8 shrink-0 rounded-full border px-3 text-caption font-semibold ${
                      overlayClickThrough
                        ? 'border-warn-line bg-warn-soft text-warn'
                        : 'border-line bg-surface text-ink-muted'
                    }`}
                  >
                    {overlayClickThrough ? '已开启' : '已关闭'}
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}
        </section>
      </div>
    </ModalSurface>
  );
}
