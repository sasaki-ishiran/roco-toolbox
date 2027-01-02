import { useState } from 'react';
import type { SeasonEncounter } from '../collector/captureProgress';
import { isDesktopShell } from '../collector/nativeCollector';
import {
  isBattleTargetEmpty,
  setBattleTarget,
  useBattleTarget,
  type BattleTarget,
} from '../collector/battleTargetStore';
import { useNearbyTargets } from '../nearby/nearbyTargetStore';
import { encounterHitsUnifiedTarget, isExtremeVoice } from '../nearby/unifiedTarget';
import { useRustBridgeReady } from './useRustBridgeReady';
import { PetAvatar } from './PetAvatar';
import { InlineMultiSelect } from './primitives/InlineMultiSelect';
import { InlineSelect } from './primitives/InlineSelect';
import { NatureMultiSelect } from './primitives/NatureMultiSelect';
import { SegmentedControl } from './primitives/SegmentedControl';
import {
  encounterBadgesOf,
  formatPct,
  formatVoiceDb,
  hasBodyKind,
  isHotVoice,
  KIND_BADGE_CLASS,
  kindLabel,
  MUTATION_KINDS,
  s6GuardMeta,
} from './nearbyBadges';

export interface EncounterHistoryEntry {
  id: string;
  encounter: SeasonEncounter;
  seenAt: number;
}

export function summarizeBattleTarget(target: BattleTarget): string {
  const parts: string[] = [];
  if (target.natures.length > 0) parts.push(target.natures.slice(0, 2).join('/'));
  if (target.gender) parts.push(target.gender);
  if (target.voices.length > 0) parts.push(target.voices.slice(0, 2).join('/'));
  if (target.bodies.length > 0) {
    parts.push(target.bodies.map((b) => (b === 'big' ? '大块头' : '小不点')).join('/'));
  }
  return parts.length > 0 ? parts.join(' · ') : '未设筛选目标';
}

export interface NearbyBattleCardProps {
  encounter: SeasonEncounter | null;
  /** 本会话近期历史奇遇（收在下方轻量化条带中，不抢主角戏） */
  history?: readonly EncounterHistoryEntry[];
  /** 点击目标设置时打开统一设置抽屉；不传时在卡片内展开编辑器 */
  onOpenSettings?: () => void;
  /** 受控展开内嵌目标编辑器 */
  editorOpen?: boolean;
  onEditorOpenChange?: (open: boolean) => void;
  defaultEditorOpen?: boolean;
}

/**
 * 赛季奇遇大主角收藏级卡片：
 * - 顶区：精灵大头像 + 精灵名 + 性别 + 等级 + 守卫身份；
 * - 中区：彩色徽章带（异色 / 奇异 / 污染 / 炫彩 / 体型 / 声音，完整支持 S6 三守卫）；
 * - 底区：性格 / 高重% / 声音 三格清晰数据板；
 * - 无战斗时呈现克制优雅空态，历史遭遇收在下方轻量化条带。
 */
export function NearbyBattleCard({
  encounter,
  history = [],
  onOpenSettings,
  editorOpen,
  onEditorOpenChange,
  defaultEditorOpen = false,
}: NearbyBattleCardProps) {
  const [innerOpen, setInnerOpen] = useState(defaultEditorOpen);
  const [selectedHistoryId, setSelectedHistoryId] = useState<string | null>(null);
  const isEditorOpen = editorOpen ?? innerOpen;
  const setEditorOpen = (next: boolean) => {
    if (onEditorOpenChange) onEditorOpenChange(next);
    else setInnerOpen(next);
  };

  const target = useBattleTarget();
  const targets = useNearbyTargets();
  const bridgeReady = useRustBridgeReady();
  const targetSet = bridgeReady ? !isBattleTargetEmpty(target) : false;
  const desktop = isDesktopShell();

  const selectedHistory = selectedHistoryId
    ? history.find((item) => item.id === selectedHistoryId) ?? null
    : null;
  const activeEncounter = selectedHistory?.encounter ?? encounter;
  const viewingHistory = selectedHistory != null;

  // 统一提醒目标：精灵名单 + 属性条件都作用于奇遇守卫；±100dB 声音极端值无条件强提醒。
  const hit = (bridgeReady ? encounterHitsUnifiedTarget(activeEncounter, targets, target) : false)
    || isExtremeVoice(activeEncounter?.voiceDb);
  const badges = activeEncounter ? encounterBadgesOf(activeEncounter) : [];
  const guardMeta = activeEncounter ? s6GuardMeta(activeEncounter.guardName) : {};
  const hasBodyBadge = hasBodyKind(badges);
  const hotVoice = isHotVoice(activeEncounter?.voiceDb);
  const hasMutationBadge = badges.some((kind) => MUTATION_KINDS.has(kind));
  const isShiny = badges.includes('shiny');
  const targetSummary = summarizeBattleTarget(target);

  const handleSettingsClick = () => {
    if (onOpenSettings) {
      onOpenSettings();
      return;
    }
    setEditorOpen(!isEditorOpen);
  };

  const cardRingTone = hit
    ? 'border-danger-line ring-2 ring-danger/20'
    : hasMutationBadge
      ? 'border-warn-line ring-1 ring-warn/15'
      : 'border-line';

  const displayName = activeEncounter
    ? activeEncounter.rewardName || activeEncounter.guardName
    : '';

  return (
    <div className="space-y-3" data-testid="nearby-battle-stage">
      <section
        data-kit="card"
        data-testid="nearby-battle-card"
        data-has-encounter={activeEncounter ? 'true' : 'false'}
        className={`relative overflow-hidden rounded-3xl border bg-surface p-4 shadow-card transition-colors ${cardRingTone}`}
      >
        {activeEncounter ? (
          <div className="space-y-4" data-testid="battle-encounter-detail">
            {/* 顶部状态栏：守卫标签 / 历史回看标记 / 目标命中状态 */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                {viewingHistory ? (
                  <button
                    type="button"
                    onClick={() => setSelectedHistoryId(null)}
                    className="inline-flex min-h-6 items-center gap-1 rounded-full border border-accent-line bg-accent-soft px-2.5 text-caption font-medium text-accent-strong"
                  >
                    ← 返回当前
                  </button>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-line-soft bg-surface-sunken px-2.5 py-0.5 text-caption font-medium text-ink-soft">
                    <span className="size-1.5 rounded-full bg-accent" aria-hidden="true" />
                    {guardMeta.tag ?? '赛季奇遇战'}
                  </span>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {hit ? (
                  <span
                    className="inline-flex items-center rounded-full border border-danger-line bg-danger-soft px-2.5 py-0.5 text-caption font-semibold text-danger"
                    data-testid="battle-target-hit"
                  >
                    命中目标
                  </span>
                ) : targetSet ? (
                  <span
                    className="inline-flex items-center rounded-full border border-line bg-surface-sunken px-2.5 py-0.5 text-caption font-medium text-ink-muted"
                    data-testid="battle-target-miss"
                  >
                    未命中
                  </span>
                ) : null}
                <button
                  type="button"
                  onClick={handleSettingsClick}
                  aria-expanded={onOpenSettings ? undefined : isEditorOpen}
                  data-testid="battle-target-toggle"
                  className="inline-flex min-h-7 shrink-0 items-center rounded-full border border-line bg-surface-sunken/70 px-2.5 text-caption font-medium text-ink-soft transition-colors active:bg-surface-raised"
                >
                  {onOpenSettings ? '筛选目标' : isEditorOpen ? '收起目标' : '目标设置'}
                </button>
              </div>
            </div>

            {/* 顶区：大头像 + 精灵名 + 性别 + 等级（居中收藏级排布） */}
            <div
              className="flex flex-col items-center gap-2.5 pt-1 text-center"
              data-testid="battle-encounter-identity"
            >
              <div
                className={`relative flex size-24 items-center justify-center rounded-3xl border bg-surface-sunken/80 p-2 shadow-sm ${
                  hit
                    ? 'border-danger-line bg-danger-soft/40'
                    : hasMutationBadge
                      ? 'border-warn-line bg-warn-soft/40'
                      : 'border-line-soft'
                }`}
              >
                <PetAvatar
                  gameId={activeEncounter.rewardPetId}
                  name={displayName}
                  shiny={isShiny}
                  size={72}
                  className="drop-shadow-sm"
                />
              </div>

              <div className="space-y-1">
                <div className="flex flex-wrap items-center justify-center gap-1.5">
                  <h2 className="text-xl font-bold tracking-tight text-ink-strong">
                    {displayName}
                  </h2>
                  {activeEncounter.gender ? (
                    <span
                      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-caption font-semibold leading-none ${
                        activeEncounter.gender === '公'
                          ? 'border-male-line bg-male-soft text-info'
                          : 'border-female-line bg-female-soft text-pink-800'
                      }`}
                    >
                      {activeEncounter.gender}
                    </span>
                  ) : null}
                  <span className="inline-flex items-center rounded-full border border-line bg-surface-sunken px-2 py-0.5 text-caption font-semibold tabular-nums text-ink-soft">
                    {`Lv${activeEncounter.level}`}
                  </span>
                </div>
                <p className="text-caption text-ink-muted">
                  {activeEncounter.rewardName
                    ? `守卫 ${activeEncounter.guardName}`
                    : '捕获后确认精灵'}
                </p>
              </div>
            </div>

            {/* 中区：彩色徽章带（异色 / 奇异 / 污染 / 炫彩 / 体型 / 声音） */}
            <div
              className="flex flex-wrap items-center justify-center gap-1.5"
              data-testid="battle-encounter-highlights"
            >
              {badges.length > 0 ? (
                badges.map((kind) => (
                  <span
                    key={kind}
                    data-testid={`battle-encounter-badge-${kind}`}
                    className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-caption font-semibold ${
                      KIND_BADGE_CLASS[kind] ?? 'border border-accent-line bg-accent-soft text-accent-strong'
                    }`}
                  >
                    {kindLabel(kind)}
                  </span>
                ))
              ) : (
                <span
                  data-testid="battle-encounter-badge-normal"
                  className="inline-flex items-center rounded-full border border-line-soft bg-surface-sunken px-2.5 py-0.5 text-caption font-medium text-ink-muted"
                >
                  普通个体
                </span>
              )}
            </div>

            {/* 底区：性格 / 高重% / 声音 清晰三格数据 */}
            <div
              className="grid grid-cols-3 gap-2"
              data-testid="battle-encounter-metrics"
            >
              <div className="flex flex-col items-center justify-center rounded-2xl border border-line-soft bg-surface-sunken/70 px-2 py-2.5 text-center">
                <span className="text-[11px] font-medium text-ink-muted">性格</span>
                <span className="mt-1 truncate text-body font-bold text-ink-strong">
                  {activeEncounter.natureConfirmed
                    ? activeEncounter.nature || '未知'
                    : '未生成'}
                </span>
                <span className="mt-0.5 text-[10px] text-ink-faint">
                  {activeEncounter.natureConfirmed ? '已确认' : '等待生成'}
                </span>
              </div>

              <div className="flex flex-col items-center justify-center rounded-2xl border border-line-soft bg-surface-sunken/70 px-2 py-2.5 text-center">
                <span className="text-[11px] font-medium text-ink-muted">高 / 重%</span>
                <span
                  className={`mt-1 whitespace-nowrap text-body font-bold tabular-nums ${
                    hasBodyBadge ? 'text-warn' : 'text-ink-strong'
                  }`}
                >
                  {`高${formatPct(activeEncounter.heightPct)} · 重${formatPct(activeEncounter.weightPct)}`}
                </span>
                <span className="mt-0.5 whitespace-nowrap text-[10px] tabular-nums text-ink-faint">
                  {`${(activeEncounter.height / 100).toFixed(2)}m · ${(activeEncounter.weight / 1000).toFixed(2)}kg`}
                </span>
              </div>

              <div className="flex flex-col items-center justify-center rounded-2xl border border-line-soft bg-surface-sunken/70 px-2 py-2.5 text-center">
                <span className="text-[11px] font-medium text-ink-muted">声音</span>
                <span
                  data-testid="battle-encounter-voice"
                  className={`mt-1 whitespace-nowrap text-body font-bold tabular-nums ${
                    hotVoice ? 'text-warn' : 'text-ink-strong'
                  }`}
                >
                  {formatVoiceDb(activeEncounter.voiceDb)}
                </span>
                <span className="mt-0.5 text-[10px] text-ink-faint">
                  {activeEncounter.voiceDb == null
                    ? '待捕获'
                    : hotVoice
                      ? '稀有音色'
                      : '常规音色'}
                </span>
              </div>
            </div>
          </div>
        ) : (
          /* 无战斗时：居中克制优雅空态 */
          <div
            className="flex flex-col items-center justify-center gap-3 py-10 text-center"
            data-testid="battle-encounter-idle"
          >
            <div className="relative flex size-16 items-center justify-center rounded-3xl border border-line-soft bg-surface-sunken/80">
              <svg
                viewBox="0 0 24 24"
                className="size-7 text-accent"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 3.5l2.2 5.3 5.3 2.2-5.3 2.2L12 18.5l-2.2-5.3-5.3-2.2 5.3-2.2L12 3.5Z" />
                <path d="M18.5 4.5v2.5M17.25 5.75h2.5" />
              </svg>
            </div>
            <div className="space-y-1">
              <h2 className="text-title font-semibold text-ink-strong">等待进入赛季奇遇战…</h2>
              <p className="text-caption text-ink-muted">
                进入奇遇战斗后，此处将自动呈现个体档案与徽章鉴定
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <span className="rounded-full border border-line-soft bg-surface-sunken px-3 py-1 text-caption text-ink-soft">
                {`当前目标：${targetSummary}`}
              </span>
              <button
                type="button"
                onClick={handleSettingsClick}
                aria-expanded={onOpenSettings ? undefined : isEditorOpen}
                data-testid="battle-target-toggle"
                className="inline-flex min-h-7 items-center rounded-full border border-accent-line bg-accent-soft px-3 text-caption font-medium text-accent-strong transition-colors active:opacity-80"
              >
                {onOpenSettings ? '调整筛选' : isEditorOpen ? '收起目标' : '设置目标'}
              </button>
            </div>
          </div>
        )}

        {/* 独立使用时的内嵌目标编辑器（Nearby 主页统一由右上角抽屉承载） */}
        {!onOpenSettings && isEditorOpen ? (
          <div
            className="mt-4 space-y-2 border-t border-line pt-3"
            data-testid="battle-target-editor"
          >
            <p className="text-caption text-ink-muted">
              {desktop
                ? '强提醒目标：出现命中个体时，悬浮窗战斗卡高亮提醒。'
                : '强提醒目标：出现命中个体时，悬浮球变色提醒。'}
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              <NatureMultiSelect
                label="目标性格"
                values={target.natures}
                onValuesChange={(natures) => setBattleTarget({ natures })}
                allLabel="性格不限"
                testId="battle-target-nature"
                menuTestId="battle-target-nature-menu"
                optionTestId={(value) => `battle-target-nature-${value || 'any'}`}
              />
              <InlineSelect
                label="目标性别"
                value={target.gender}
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
                values={target.voices}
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
                values={target.bodies}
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
            <SegmentedControl
              label="目标匹配方式"
              value={target.mode}
              options={[
                { value: 'any', label: '满足其一' },
                { value: 'all', label: '全部满足' },
              ]}
              onValueChange={(mode) => setBattleTarget({ mode: mode as 'any' | 'all' })}
              optionTestId={(value) => `battle-target-mode-${value}`}
            />
          </div>
        ) : null}
      </section>

      {/* 近期历史遭遇轻量化条带（不抢主角戏） */}
      {history.length > 0 ? (
        <section
          data-testid="battle-encounter-history"
          className="rounded-2xl border border-line-soft bg-surface/80 px-3 py-2.5"
        >
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="text-caption font-medium text-ink-muted">近期奇遇记录</span>
            <span className="text-[11px] tabular-nums text-ink-faint">{`${history.length} 条`}</span>
          </div>
          <div className="flex gap-2 overflow-x-auto pb-0.5">
            {history.map((item) => {
              const itemName = item.encounter.rewardName || item.encounter.guardName;
              const itemBadges = encounterBadgesOf(item.encounter);
              const selected = selectedHistoryId === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedHistoryId(selected ? null : item.id)}
                  className={`flex shrink-0 items-center gap-2 rounded-xl border px-2.5 py-1.5 text-left transition-colors ${
                    selected
                      ? 'border-accent bg-accent-soft text-accent-strong'
                      : 'border-line-soft bg-surface-sunken/70 text-ink-soft active:bg-surface-raised'
                  }`}
                >
                  <PetAvatar
                    gameId={item.encounter.rewardPetId}
                    name={itemName}
                    shiny={itemBadges.includes('shiny')}
                    size={24}
                  />
                  <span className="min-w-0">
                    <span className="block max-w-[6.5rem] truncate text-caption font-semibold text-ink-strong">
                      {itemName}
                    </span>
                    <span className="block text-[10px] tabular-nums text-ink-muted">
                      {`Lv${item.encounter.level}${item.encounter.voiceDb != null ? ` · ${formatVoiceDb(item.encounter.voiceDb, true)}` : ''}`}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      ) : null}
    </div>
  );
}
