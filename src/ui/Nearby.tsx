import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LiveNearbyPet, SeasonEncounter } from '../collector/captureProgress';
import {
  hideNearbyOverlay,
  isDesktopOverlaySupported,
  pushNearbyOverlay,
  readDesktopOverlayState,
  setDesktopOverlayClickThrough,
  showNearbyOverlay,
} from '../collector/desktopOverlay';
import { requestAutoImport, useAutoImport } from '../collector/autoImportFlow';
import { markCaptureOrigin } from '../collector/captureOriginStore';
import { nearbyAlertGate } from '../collector/nearbyAlert';
import {
  canDrawOverlay,
  collectorAction,
  notifyRareAlert,
  readOrbHidden,
  requestOverlayPermission,
  setOrbHidden,
  startCollectorCapture,
} from '../collector/nativeCollector';
import { readNearbyRetained, writeNearbyRetained } from '../collector/nearbyRetainStore';
import { readNearbySnapshot } from '../collector/nearbyStore';
import { useBattleTarget } from '../collector/battleTargetStore';
import { setCaptureFocus, useCaptureFocus } from '../collector/captureFocusStore';
import { useRareAlert } from '../collector/rareAlertStore';
import { useNearbyFeed } from '../collector/useNearbyFeed';
import { hasNearbyOverlayShell } from '../nearby/overlayBridge';
import { resolveDesktopOverlayPanels } from '../nearby/overlayMode';
import { useNearbyOverlayPanelsManual } from '../nearby/overlayPanels';
import { buildNearbyOverlayPayload } from '../nearby/overlayPayload';
import { setNearbyFilter, useNearbyFilter } from '../nearby/nearbyFilterStore';
import {
  nearbyRangeAllows,
  nearbyTargetAllows,
  useNearbyTargets,
} from '../nearby/nearbyTargetStore';
import {
  encounterHitsUnifiedTarget,
  isExtremeVoice,
  nearbyPetsHitUnifiedTarget,
} from '../nearby/unifiedTarget';
import { buildRadar, DEFAULT_RADAR_RADIUS_M, type RadarData } from '../pcap/nearbyRadar';
import { worldMapForScene } from '../pcap/worldMap';
import { createSelfEstimate, updateSelfEstimate } from '../pcap/selfOdometry';
import {
  updateNearbyFrame,
  type RetainedEntry,
} from '../pcap/nearbyRetain';
import { rareAlertTitle } from '../pcap/rareRules';
import { isRustBridgeReady } from '../shared/rustBridge';
import { useRustBridgeReady } from './useRustBridgeReady';
import type { NavigationIntent } from './navigation';
import { NearbyAlertSummaryCard } from './NearbyAlertSummaryCard';
import { NearbyBattleCard, type EncounterHistoryEntry } from './NearbyBattleCard';
import { MapErrorBoundary } from './NearbyErrorBoundary';
import { NearbyMap } from './NearbyMap';
import { NearbyRadar } from './NearbyRadar';
import { NearbySettingsSheet } from './NearbySettingsSheet';
import { PetAvatar } from './PetAvatar';
import { SubpageHeader } from './SubpageHeader';
import { ModalSurface } from './primitives/ModalSurface';
import {
  formatPct,
  formatVoiceDb,
  hasBodyKind,
  isHotVoice,
  KIND_BADGE_CLASS,
  kindLabel,
  MUTATION_KINDS,
  sortKinds,
} from './nearbyBadges';

type CanvasMode = 'map' | 'radar';
type FullscreenView = 'map' | 'list';

export interface NearbyProps {
  onNavigate: (intent: NavigationIntent) => void;
  /** 嵌在「我的 · 游戏数据」里：不再自带最大宽度与外层边距 */
  embedded?: boolean;
  /** 外层已由 ExtensionOverlay 渲染统一顶栏时隐藏内部重复顶栏 */
  hideHeader?: boolean;
}

const OVERLAY_PUSH_INTERVAL_MS = 250;
const MAX_ENCOUNTER_HISTORY = 5;

const mmss = (totalSeconds: number): string => {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

const timeText = (value: number) =>
  new Date(value).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/**
 * 「指定精灵还没进视野」的等待计时器（2027-01-01 二期）。
 * 以前 1 秒一次的 tick 放在 Nearby 顶层，数学上每秒都会把整棵雷达 + 列表重渲染一遍；
 * 拆成独立小组件后，计时只在它自己内部更新，画布和列表完全不受影响。
 */
function TargetWaitTimer({
  targetCount,
  present,
  waiting,
  onManage,
}: {
  targetCount: number;
  present: number;
  waiting: boolean;
  onManage: () => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  const sinceRef = useRef<number | null>(waiting ? Date.now() : null);

  useEffect(() => {
    if (!waiting) {
      sinceRef.current = null;
      return;
    }
    sinceRef.current = Date.now();
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [waiting]);

  const text = waiting && sinceRef.current != null
    ? `指定精灵的 ${targetCount} 只都不在视野内 · 已等待 ${mmss((now - sinceRef.current) / 1000)}`
    : `指定精灵 ${targetCount} 只 · 视野内命中 ${present} 只`;

  return (
    <div
      className="flex items-center justify-between gap-2 rounded-2xl border border-accent-line bg-accent-soft px-3.5 py-2 text-caption text-accent-strong"
      data-testid="nearby-target-status"
    >
      <span className="min-w-0 truncate font-medium">{text}</span>
      <button
        type="button"
        onClick={onManage}
        className="shrink-0 text-caption font-semibold underline-offset-2 hover:underline"
      >
        管理
      </button>
    </div>
  );
}

function encounterKeyOf(encounter: SeasonEncounter): string {
  return [
    encounter.guardName,
    encounter.rewardPetId ?? '',
    encounter.level,
    encounter.gender,
    encounter.natureId,
    encounter.height,
    encounter.weight,
    encounter.voiceDb ?? '',
    encounter.mutation ?? 0,
  ].join('|');
}

/** 精灵是否具备强提醒标记（含 ±100dB 声音极端值兜底）。 */
function hasPetAlert(pet: Pick<LiveNearbyPet, 'alertReason' | 'voiceDb'>): boolean {
  return Boolean(pet.alertReason) || isExtremeVoice(pet.voiceDb);
}

/** 附近列表排序：仍在视野内 → 目标出现 → 稀有牌子多 → 距离近。 */
function sortRows(rows: readonly RetainedEntry[], radar: RadarData): RetainedEntry[] {
  const distanceOf = new Map(radar.points.map((point) => [point.key, point.distanceM]));
  return [...rows].sort((left, right) => {
    const present = Number(right.present) - Number(left.present);
    if (present !== 0) return present;
    const alert = Number(hasPetAlert(right.pet)) - Number(hasPetAlert(left.pet));
    if (alert !== 0) return alert;
    if (left.pet.kinds.length !== right.pet.kinds.length) return right.pet.kinds.length - left.pet.kinds.length;
    const a = distanceOf.get(left.key) ?? Number.POSITIVE_INFINITY;
    const b = distanceOf.get(right.key) ?? Number.POSITIVE_INFINITY;
    if (a !== b) return a - b;
    return left.key.localeCompare(right.key);
  });
}

/** 全屏列表的价值分：目标出现 > 炫彩/异色/污染/奇异 > 其它牌子 > 仍在视野。 */
export function valueScoreOf(row: RetainedEntry): number {
  let score = 0;
  if (hasPetAlert(row.pet)) score += 50;
  for (const kind of row.pet.kinds) score += MUTATION_KINDS.has(kind) ? 20 : 5;
  if (row.present) score += 3;
  if (row.pet.rare) score += 2;
  return score;
}

function sortRowsByValue(rows: readonly RetainedEntry[], radar: RadarData): RetainedEntry[] {
  const distanceOf = new Map(radar.points.map((point) => [point.key, point.distanceM]));
  return [...rows].sort((left, right) => {
    const score = valueScoreOf(right) - valueScoreOf(left);
    if (score !== 0) return score;
    const a = distanceOf.get(left.key) ?? Number.POSITIVE_INFINITY;
    const b = distanceOf.get(right.key) ?? Number.POSITIVE_INFINITY;
    if (a !== b) return a - b;
    return left.key.localeCompare(right.key);
  });
}

/** 是否为高价值焦点精灵：命中蹲守目标 / 强提醒 / 稀有或变异 / 体型 / 声音牌。 */
export function isFocusNearbyRow(row: RetainedEntry, isTarget = false): boolean {
  const pet = row.pet;
  return isTarget
    || hasPetAlert(pet)
    || pet.rare
    || pet.kinds.length > 0
    || row.highValue;
}

/**
 * 附近精灵卡片：焦点命中用两行紧凑卡片突出呈现（无框放大立绘 + 两行信息），
 * 普通野生弱化为紧凑单行。React.memo：父层无关状态变化不重绘整列卡片。
 */
const NearbyRowItem = memo(function NearbyRowItem({
  row,
  point,
  isTarget = false,
  open = false,
  onToggle,
}: {
  row: RetainedEntry;
  point: { distanceM: number; bearingLabel: string } | undefined;
  isTarget?: boolean;
  open?: boolean;
  onToggle?: (key: string) => void;
}) {
  const pet = row.pet;
  const petAlert = hasPetAlert(pet);
  const focus = isFocusNearbyRow(row, isTarget);
  const sortedKinds = sortKinds(pet.kinds);
  const hasMutation = pet.kinds.some((kind) => MUTATION_KINDS.has(kind));
  const isShiny = pet.kinds.includes('shiny');
  const bodyHot = hasBodyKind(pet.kinds);
  const voiceHot = isHotVoice(pet.voiceDb);
  const distanceText = point ? `${point.distanceM.toFixed(1)}m ${point.bearingLabel}` : '—';
  const toggle = () => onToggle?.(row.key);

  const details: Array<[string, string]> = [
    ['身高', formatPct(pet.heightPct)],
    ['体重', formatPct(pet.weightPct)],
    ['声音', formatVoiceDb(pet.voiceDb, true)],
    ['性别', pet.gender || '未知'],
    ['性格', pet.nature || '未知'],
    ['稀有', pet.rare ? '是' : '否'],
    ['目标', petAlert ? '出现' : isTarget ? '命中提醒目标' : '否'],
    ['首次', timeText(row.firstSeenAt)],
    ['最近', timeText(row.lastSeenAt)],
    ['坐标', pet.pos ? `${Math.round(pet.pos.x)}, ${Math.round(pet.pos.y)}` : '—'],
    ['距离', distanceText],
    ['状态', row.present ? '仍在视野' : '已离开'],
    ['编号', pet.petId != null ? `#${pet.petId}` : '—'],
  ];

  if (!focus) {
    return (
      <div
        data-testid="nearby-row"
        data-tier="normal"
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={toggle}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            toggle();
          }
        }}
        className={`cursor-pointer rounded-xl bg-surface-raised/65 px-3 py-2 text-ink-soft transition-colors active:bg-surface-raised ${
          row.present ? '' : 'opacity-60'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-caption font-medium text-ink">{pet.name}</span>
            <span className="shrink-0 text-[11px] tabular-nums text-ink-muted">{`Lv${pet.level}`}</span>
          </span>
          <span className="shrink-0 text-[11px] tabular-nums text-ink-muted">{distanceText}</span>
        </div>
        {open ? (
          <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 border-t border-dashed border-line pt-2 text-[11px]">
            {details.map(([label, value]) => (
              <div key={label} className="flex min-w-0 gap-1">
                <dt className="shrink-0 text-ink-muted">{label}</dt>
                <dd className="m-0 truncate text-ink">{value}</dd>
              </div>
            ))}
            <div className="col-span-2 flex min-w-0 gap-1">
              <dt className="shrink-0 text-ink-muted">牌子</dt>
              <dd className="m-0 truncate text-ink">无</dd>
            </div>
          </dl>
        ) : null}
      </div>
    );
  }

  const focusAccentBorder = petAlert || isTarget
    ? 'border-danger-line ring-1 ring-danger/15'
    : hasMutation
      ? 'border-warn-line ring-1 ring-warn/15'
      : 'border-line-soft/80';

  return (
    <div
      data-testid="nearby-row"
      data-tier="focus"
      role="button"
      tabIndex={0}
      aria-expanded={open}
      onClick={toggle}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          toggle();
        }
      }}
      className={`cursor-pointer rounded-2xl border bg-surface p-2.5 shadow-card transition-colors active:bg-surface-sunken ${focusAccentBorder} ${
        row.present ? '' : 'opacity-70'
      }`}
    >
      <div className="flex items-center gap-2.5">
        {/* 无框透明立绘：直接裸露并放大到 50px，不再套圆角框 / 底色框 */}
        <div className="shrink-0" data-testid="nearby-focus-avatar">
          <PetAvatar gameId={pet.petId} name={pet.name} shiny={isShiny} size={52} />
        </div>

        <div className="min-w-0 flex-1">
          {/* 第 1 行：精灵名 + 核心彩色徽章 + 右对齐距离/方向 */}
          <div className="flex min-w-0 items-center gap-1" data-testid="nearby-row-primary">
            <span className="max-w-[7.5rem] shrink truncate text-body font-bold text-ink-strong">{pet.name}</span>
            {petAlert ? (
              <span
                data-testid="nearby-row-alert"
                className="shrink-0 whitespace-nowrap rounded-full border border-danger-line bg-danger-soft px-1.5 py-0.5 text-[10px] font-semibold leading-none text-danger"
              >
                目标出现！
              </span>
            ) : isTarget ? (
              <span
                data-testid="nearby-row-target"
                className="shrink-0 whitespace-nowrap rounded-full border border-accent-line bg-accent-soft px-1.5 py-0.5 text-[10px] font-semibold leading-none text-accent-strong"
              >
                命中提醒目标
              </span>
            ) : null}
            <span className="flex min-w-0 items-center gap-1 overflow-hidden" data-testid="nearby-row-badges">
              {sortedKinds.map((kind) => (
                <span
                  key={kind}
                  className={`shrink-0 whitespace-nowrap rounded-full px-1.5 py-0.5 text-[10px] font-semibold leading-none ${
                    KIND_BADGE_CLASS[kind] ?? 'border border-accent-line bg-accent-soft text-accent-strong'
                  }`}
                >
                  {kindLabel(kind)}
                </span>
              ))}
            </span>
            <span
              className="ml-auto shrink-0 whitespace-nowrap text-caption font-semibold tabular-nums text-ink-soft"
              data-testid="nearby-row-distance"
            >
              {distanceText}
            </span>
          </div>

          {/* 第 2 行：等级/性别 + 关键属性 + 时间 */}
          <div className="mt-1 flex min-w-0 items-center gap-1.5 text-[11px] text-ink-soft" data-testid="nearby-row-secondary">
            <span className="shrink-0 tabular-nums">{`Lv${pet.level}`}</span>
            {pet.gender ? (
              <span
                className={`shrink-0 font-semibold ${
                  pet.gender === '公' ? 'text-info' : 'text-pink-800'
                }`}
              >
                {pet.gender === '公' ? '♂' : pet.gender === '母' ? '♀' : pet.gender}
              </span>
            ) : null}
            <span className={`shrink-0 tabular-nums ${bodyHot ? 'font-semibold text-warn' : pet.heightPct == null ? 'text-ink-faint' : ''}`}>
              {`高${formatPct(pet.heightPct)}`}
            </span>
            <span className={`shrink-0 tabular-nums ${bodyHot ? 'font-semibold text-warn' : pet.weightPct == null ? 'text-ink-faint' : ''}`}>
              {`重${formatPct(pet.weightPct)}`}
            </span>
            <span className={`shrink-0 tabular-nums ${voiceHot ? 'font-semibold text-warn' : pet.voiceDb == null ? 'text-ink-faint' : ''}`}>
              {formatVoiceDb(pet.voiceDb, true)}
            </span>
            {!row.present ? <span className="shrink-0 text-ink-muted">已离开</span> : null}
            <span className="ml-auto shrink-0 tabular-nums text-ink-faint" data-testid="nearby-row-time">
              {timeText(row.lastSeenAt)}
            </span>
          </div>
        </div>
      </div>

      {open ? (
        <dl className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1 border-t border-dashed border-line pt-2 text-[11px]">
          {details.map(([label, value]) => (
            <div key={label} className="flex min-w-0 gap-1">
              <dt className="shrink-0 text-ink-muted">{label}</dt>
              <dd className="m-0 truncate text-ink">{value}</dd>
            </div>
          ))}
          <div className="col-span-2 flex min-w-0 gap-1">
            <dt className="shrink-0 text-ink-muted">牌子</dt>
            <dd className="m-0 truncate text-ink">
              {pet.kinds.length > 0 ? pet.kinds.map(kindLabel).join(' · ') : '无'}
            </dd>
          </div>
        </dl>
      ) : null}
    </div>
  );
});

/**
 * 「附近雷达 & 赛季奇遇」推倒重制版：
 * - 顶部极简导航：返回首页 + 双模式分段切换（跑图雷达 | 赛季奇遇）+ 唯一「⚙ 筛选与提醒」图标按钮；
 * - 双模式彻底隔离：跑图模式以大圆角雷达/地图画布为主角 + 焦点命中卡 + 可折叠普通野生流；
 *   赛季奇遇模式居中呈现大主角收藏级卡片 + 轻量化历史条带；
 * - 底部单手悬浮胶囊：一键启停持续采集 + 悬浮球/小窗显隐；
 * - 全部使用语义化 CSS 变量与玻璃拟态，完美自适应 15 套画风。
 */
export function Nearby({ onNavigate, embedded = false, hideHeader = false }: NearbyProps) {
  const { state, snapshot, error, refresh, progress, checked } = useNearbyFeed();
  const flow = useAutoImport();
  const rareAlertOn = useRareAlert();
  const shellOverlaySupported = hasNearbyOverlayShell();
  const captureFocus = useCaptureFocus();
  const filter = useNearbyFilter();
  const targets = useNearbyTargets();
  const battleTarget = useBattleTarget();
  const manualPanels = useNearbyOverlayPanelsManual();

  const [orbHidden, setOrbHiddenState] = useState<boolean | null>(null);
  const [canvasMode, setCanvasMode] = useState<CanvasMode>('map');
  const [normalExpanded, setNormalExpanded] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [fullscreenView, setFullscreenView] = useState<FullscreenView>('map');
  const [rows, setRows] = useState<RetainedEntry[]>(() => readNearbyRetained());
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [captureToggling, setCaptureToggling] = useState(false);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [overlayPrompt, setOverlayPrompt] = useState(false);
  const [encounterHistory, setEncounterHistory] = useState<EncounterHistoryEntry[]>([]);
  const overlayPendingStart = useRef(false);

  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const retainedRef = useRef<RetainedEntry[]>(rows);
  const sessionRef = useRef<string | null>(null);
  const selfRef = useRef(createSelfEstimate());
  const [self, setSelf] = useState<{ x: number; y: number } | null>(null);
  const [alert, setAlert] = useState<{ title: string; lines: string[] } | null>(null);
  const bridgeReady = useRustBridgeReady();

  // 采集帧与常驻行可能同 key 不同属性。按对象引用复用结果，不按物种或 key 合并。
  // WASM 尚未完成异步预热时返回空映射，就绪后随 bridgeReady 自动重算，绝不抛错白屏。
  const matchPets = useCallback((batch: readonly LiveNearbyPet[]) => {
    const hits = new Map<LiveNearbyPet, boolean>();
    if (bridgeReady && batch.length) {
      const flags = nearbyPetsHitUnifiedTarget(batch, targets, battleTarget);
      batch.forEach((pet, i) => hits.set(pet, flags[i]));
    }
    return hits;
  }, [bridgeReady, targets, battleTarget]);
  const frameHits = useMemo(() => matchPets(snapshot?.pets ?? []), [snapshot?.pets, matchPets]);
  const rowHits = useMemo(() => {
    const missing = rows.map((row) => row.pet).filter((pet) => !frameHits.has(pet));
    if (!missing.length) return frameHits;
    const hits = matchPets(missing);
    frameHits.forEach((hit, pet) => hits.set(pet, hit));
    return hits;
  }, [rows, frameHits, matchPets]);

  // 名单被清空时，范围不能停在「仅看指定精灵」：退回「全部精灵」
  useEffect(() => {
    if (filter === 'target' && targets.length === 0) setNearbyFilter('all');
  }, [filter, targets.length]);

  // 更新自身估算位置
  useEffect(() => {
    if (!snapshot) return;
    const next = updateSelfEstimate(selfRef.current, snapshot.session, snapshot.pets, snapshot.updatedAt);
    selfRef.current = next;
    setSelf(next.self);
  }, [snapshot]);

  // 刷新常驻表与展示列表（高价值离开视野保留 10 分钟；换会话清空上一局）
  useEffect(() => {
    if (!snapshot || !bridgeReady) return;
    const now = Date.now();
    let base = retainedRef.current;
    let shown = rowsRef.current;
    if (sessionRef.current !== snapshot.session) {
      sessionRef.current = snapshot.session;
      nearbyAlertGate.reset();
      setExpandedKey(null);
      base = [];
      shown = [];
    }
    const { retained, rows: next } = updateNearbyFrame(shown, base, snapshot.pets, now, frameHits);
    retainedRef.current = retained;
    writeNearbyRetained(retained);
    rowsRef.current = next;
    setRows(next);
  }, [snapshot, bridgeReady, frameHits]);

  // 30s 定期清理到期常驻记录
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!isRustBridgeReady()) return;
      const retained = readNearbyRetained();
      const snap = readNearbySnapshot();
      if (!snap || retained.length === 0) return;
      const now = Date.now();
      // 定时器读取的可能是下一帧，不能借用渲染时的分类结果。
      const { retained: nextRetained, rows: next } = updateNearbyFrame(
        rowsRef.current, retained, snap.pets, now, matchPets(snap.pets),
      );
      retainedRef.current = nextRetained;
      writeNearbyRetained(nextRetained);
      rowsRef.current = next;
      setRows(next);
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [matchPets]);

  // 强提醒通知与页内警示
  useEffect(() => {
    if (!rareAlertOn || !snapshot || !bridgeReady) return;
    // 统一提醒目标：同一份名单 + 属性条件同时作用于跑图附近精灵与赛季奇遇守卫。
    // 原有「±100dB / 双牌稀有」提醒继续保留（alertReason），两者命中都走同一条强提醒。
    type AlertCandidate = { key: string; rare: string | null; hit: boolean; line: string };
    const candidates: AlertCandidate[] = snapshot.pets.map((pet) => {
      const extreme = isExtremeVoice(pet.voiceDb);
      const rare = pet.alertReason ?? (extreme ? (pet.voiceDb! > 0 ? '+100dB' : '-100dB') : null);
      const targetHit = frameHits.get(pet) === true;
      return {
        key: pet.key,
        rare,
        hit: Boolean(rare) || targetHit,
        line: `${pet.name} ${pet.level}级 · ${rare ?? '命中提醒目标'}`,
      };
    });
    const snapshotEncounter = snapshot.encounter ?? null;
    if (snapshotEncounter) {
      const encounterName = snapshotEncounter.rewardName || snapshotEncounter.guardName;
      const extreme = isExtremeVoice(snapshotEncounter.voiceDb);
      const rare = extreme ? (snapshotEncounter.voiceDb! > 0 ? '+100dB' : '-100dB') : null;
      candidates.push({
        key: `encounter:${encounterKeyOf(snapshotEncounter)}`,
        rare,
        hit: extreme || encounterHitsUnifiedTarget(snapshotEncounter, targets, battleTarget),
        line: `${encounterName} Lv${snapshotEncounter.level} · ${rare ?? '命中提醒目标'}`,
      });
    }
    // nearbyAlertGate 只按 key 去重；这里传入的是带 key/hit/line 的通知候选项，与附近精灵
    // 共用同一张去重表（key 仍用 pet.key，奇遇候选项加 encounter: 前缀，互不冲突）。
    const fresh = (nearbyAlertGate as unknown as {
      scan<T>(items: readonly T[], keyOf: (item: T) => string, isHit: (item: T) => boolean): T[];
    }).scan(
      candidates,
      (candidate) => candidate.key,
      (candidate) => candidate.hit,
    );
    if (fresh.length === 0) return;
    const lines = fresh.slice(0, 3).map((candidate) => candidate.line);
    if (fresh.length > 3) lines.push(`…另有 ${fresh.length - 3} 只`);
    const targetOnly = fresh.every((candidate) => candidate.rare == null);
    const title = targetOnly ? '提醒目标命中！' : rareAlertTitle(fresh.length);
    setAlert({ title, lines });
    void notifyRareAlert(title, lines.join('\n')).catch(() => {});
  }, [snapshot, rareAlertOn, bridgeReady, targets, battleTarget, frameHits]);

  const pets = snapshot?.pets ?? [];
  const encounter = snapshot?.encounter ?? null;

  // 记录本会话近期奇遇历史（轻量化条带，去重保留最近 5 条）
  const lastEncounterRef = useRef<EncounterHistoryEntry | null>(null);
  useEffect(() => {
    if (!encounter) return;
    const id = encounterKeyOf(encounter);
    const prev = lastEncounterRef.current;
    if (prev && prev.id !== id) {
      setEncounterHistory((list) => [
        prev,
        ...list.filter((item) => item.id !== prev.id && item.id !== id),
      ].slice(0, MAX_ENCOUNTER_HISTORY));
    }
    lastEncounterRef.current = { id, encounter, seenAt: Date.now() };
  }, [encounter]);

  const captureSelf = snapshot?.self ?? null;
  const selfSource = snapshot?.selfSource ?? (captureSelf ? 'packet' : 'none');
  const estimatedSelf = snapshot?.estimatedSelf ?? self;
  const radar = useMemo<RadarData>(
    () => (bridgeReady
      ? buildRadar(pets, {
          origin: captureSelf ?? estimatedSelf,
          radiusM: DEFAULT_RADAR_RADIUS_M,
          trustOrigin: Boolean(captureSelf),
          heading: snapshot?.selfHeading ?? null,
        })
      : {
          origin: captureSelf ?? estimatedSelf ?? null,
          heading: snapshot?.selfHeading ?? null,
          maxDistanceM: DEFAULT_RADAR_RADIUS_M,
          points: [],
          unplaced: [],
          outsideRadius: 0,
        }),
    [bridgeReady, pets, estimatedSelf, captureSelf, snapshot?.selfHeading],
  );

  const rareCount = pets.filter((pet) => pet.rare).length;
  const targetPresent = pets.filter((pet) => nearbyTargetAllows(targets, pet)).length;
  const targetWaiting = filter === 'target' && targets.length > 0 && targetPresent === 0;
  const capturing = state?.phase === 'capturing';
  const captureBusy = state != null && ['starting', 'capturing', 'stopping'].includes(state.phase);
  const captureSupported = checked && state != null;
  const hasAny = snapshot != null || rows.length > 0 || pets.length > 0 || filter === 'target';

  // 全局自动导入触发（保持既有协议）
  useEffect(() => {
    if (progress?.stage === 'ready') requestAutoImport(progress.session);
  }, [progress]);

  // 安卓悬浮球显隐状态同步
  useEffect(() => {
    if (!shellOverlaySupported) return;
    let alive = true;
    void readOrbHidden().then((value) => { if (alive) setOrbHiddenState(value); });
    return () => { alive = false; };
  }, [shellOverlaySupported, capturing]);

  const toggleOrbHidden = async () => {
    const next = !(orbHidden ?? false);
    if (await setOrbHidden(next)) setOrbHiddenState(next);
  };

  const safeRefresh = () => {
    try {
      refresh();
    } catch (cause) {
      setCaptureError(cause instanceof Error ? cause.message : '刷新失败，请稍后再试');
    }
  };

  const runCapture = async (starting: boolean) => {
    setCaptureToggling(true);
    setCaptureError(null);
    try {
      if (starting) {
        markCaptureOrigin('nearby');
        await startCollectorCapture('battle');
      } else {
        await collectorAction('stopCapture');
      }
    } catch (cause) {
      setCaptureError(cause instanceof Error ? cause.message : '操作采集失败，请重试');
    } finally {
      setCaptureToggling(false);
      refresh();
    }
  };

  const toggleCapture = async () => {
    if (captureToggling) return;
    if (captureBusy) {
      await runCapture(false);
      return;
    }
    setCaptureToggling(true);
    const allowed = await canDrawOverlay();
    setCaptureToggling(false);
    if (allowed === false) {
      setOverlayPrompt(true);
      return;
    }
    await runCapture(true);
  };

  const grantOverlayPermission = () => {
    setOverlayPrompt(false);
    overlayPendingStart.current = true;
    requestOverlayPermission().catch((cause) => {
      overlayPendingStart.current = false;
      setCaptureError(cause instanceof Error ? cause.message : '无法打开悬浮窗权限设置');
    });
  };

  const startWithoutOverlay = () => {
    setOverlayPrompt(false);
    void runCapture(true);
  };

  useEffect(() => {
    const onVisible = () => {
      if (document.hidden || !overlayPendingStart.current) return;
      overlayPendingStart.current = false;
      void runCapture(true);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const radarKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const pet of pets) {
      if (isExtremeVoice(pet.voiceDb) || nearbyRangeAllows(filter, pet, targets)) keys.add(pet.key);
    }
    return keys;
  }, [pets, filter, targets]);

  const filtered = useMemo(() => {
    const allowed = (row: RetainedEntry) =>
      isExtremeVoice(row.pet.voiceDb) || nearbyRangeAllows(filter, row.pet, targets);
    return sortRows(rows.filter(allowed), radar);
  }, [rows, radar, filter, targets]);

  const { focusRows, normalRows } = useMemo(() => {
    const focus: RetainedEntry[] = [];
    const normal: RetainedEntry[] = [];
    for (const row of filtered) {
      const isTarget = rowHits.get(row.pet) === true;
      if (isFocusNearbyRow(row, isTarget)) focus.push(row);
      else normal.push(row);
    }
    return { focusRows: focus, normalRows: normal };
  }, [filtered, rowHits]);

  const fullscreenRows = useMemo(() => {
    const source = filter === 'target'
      ? rows.filter((row) => isExtremeVoice(row.pet.voiceDb) || nearbyTargetAllows(targets, row.pet))
      : rows;
    return sortRowsByValue(source, radar);
  }, [rows, radar, filter, targets]);

  const radarView = useMemo(
    () => ({ ...radar, points: radar.points.filter((point) => radarKeys.has(point.key)) }),
    [radar, radarKeys],
  );
  /** 列表卡片按 key 查距离/方位：一次 useMemo 建 Map，O(1) 命中，不再每条 row 线性 find。 */
  const pointByKey = useMemo(
    () => new Map(radar.points.map((point) => [point.key, point] as const)),
    [radar.points],
  );

  const worldMap = useMemo(() => worldMapForScene(snapshot?.scene ?? null), [snapshot?.scene]);
  const mapPets = useMemo(() => {
    const list = pets.filter((pet) => pet.pos && radarKeys.has(pet.key));
    if (list.length <= 40) return list;
    const score = (pet: (typeof list)[number]) => (hasPetAlert(pet) ? 2 : pet.rare ? 1 : 0);
    return [...list].sort((a, b) => score(b) - score(a)).slice(0, 40);
  }, [pets, radarKeys]);
  const mapSelf = captureSelf ?? estimatedSelf ?? radar?.origin ?? null;

  // 桌面版置顶小窗推送（保持原有节流 + 尾随补发口径）
  const overlaySupported = isDesktopOverlaySupported();
  const overlayShown = useRef(false);
  const [overlayVisible, setOverlayVisible] = useState(false);
  const [overlayClickThrough, setOverlayClickThroughState] = useState(false);
  const lastOverlayPush = useRef(0);
  const overlayPending = useRef<number | null>(null);
  const desktopPanels = useMemo(() => resolveDesktopOverlayPanels(manualPanels), [manualPanels]);
  const overlaySource = useRef({ snapshot, hasKey: false, target: battleTarget, panels: desktopPanels });
  overlaySource.current = {
    snapshot,
    hasKey: Boolean(progress?.analysis.hasKey),
    target: battleTarget,
    panels: desktopPanels,
  };

  const pushOverlay = () => {
    if (!isRustBridgeReady()) return;
    const latest = overlaySource.current;
    void pushNearbyOverlay(buildNearbyOverlayPayload({
      capturing: true,
      hasKey: latest.hasKey,
      snapshot: latest.snapshot,
      target: latest.target,
      panels: latest.panels,
    }));
    if (!overlayShown.current) {
      overlayShown.current = true;
      setOverlayVisible(true);
      void showNearbyOverlay();
    }
  };

  useEffect(() => {
    if (!overlaySupported || !overlayVisible) return;
    void readDesktopOverlayState().then((value) => setOverlayClickThroughState(Boolean(value?.clickThrough)));
  }, [overlaySupported, overlayVisible]);

  const toggleOverlayClickThrough = async () => {
    const next = !overlayClickThrough;
    await setDesktopOverlayClickThrough(next);
    setOverlayClickThroughState(next);
  };

  useEffect(() => {
    if (!overlaySupported) return;
    if (!capturing) {
      if (overlayPending.current != null) {
        window.clearTimeout(overlayPending.current);
        overlayPending.current = null;
      }
      if (overlayShown.current) {
        overlayShown.current = false;
        setOverlayVisible(false);
        void hideNearbyOverlay();
      }
      lastOverlayPush.current = 0;
      return;
    }
    if (overlayPending.current != null) return;
    const wait = Math.max(0, OVERLAY_PUSH_INTERVAL_MS - (Date.now() - lastOverlayPush.current));
    if (wait > 0) {
      overlayPending.current = window.setTimeout(() => {
        overlayPending.current = null;
        lastOverlayPush.current = Date.now();
        pushOverlay();
      }, wait);
      return;
    }
    lastOverlayPush.current = Date.now();
    pushOverlay();
  }, [overlaySupported, capturing, snapshot, progress, battleTarget, desktopPanels]);

  useEffect(() => () => {
    if (overlayPending.current != null) window.clearTimeout(overlayPending.current);
  }, []);

  // 全屏 Esc 退出
  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setFullscreen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullscreen]);

  const isBattleMode = captureFocus === 'battle';
  const showWorldMap = Boolean(worldMap) && canvasMode === 'map';
  const summary = `场景 ${snapshot?.scene ?? '—'} · 附近 ${pets.length} 只 · 稀有 ${rareCount} 只`;

  const toggleExpanded = useCallback((key: string) => {
    setExpandedKey((current) => (current === key ? null : key));
  }, []);
  const openSettings = useCallback(() => setSettingsOpen(true), []);

  const capsuleBtnClass =
    'relative inline-flex h-10 w-full min-w-[112px] items-center justify-center rounded-full px-4 text-center text-[13px] font-semibold leading-none whitespace-nowrap transition-all active:scale-[0.98]';
  // 圆点脱离文档流：状态切换 / 文案变化都不占宽度，胶囊内按钮不互相挤压位移。
  const capsuleDotClass = 'pointer-events-none absolute left-3 top-1/2 size-2 -translate-y-1/2 rounded-full';

  return (
    <div
      className={
        embedded
          ? '-mx-4 -mt-3 -mb-5 flex min-h-[calc(100dvh-3.5rem)] flex-col bg-page'
          : hideHeader
            ? 'flex min-h-full flex-col bg-page'
            : 'flex min-h-dvh flex-col bg-page'
      }
      data-testid="nearby-page"
      data-mode={isBattleMode ? 'battle' : 'nearby'}
    >
      {/* 1. 统一二级页纯标题顶栏（由 ExtensionOverlay 承接时跳过重复渲染） */}
      {hideHeader ? null : (
        <SubpageHeader
          title="附近奇遇"
          testId="nearby-topbar"
          backTestId="nearby-back-home"
          stickyTopClass={embedded ? 'top-[47px]' : 'top-0'}
          onBack={() => onNavigate({ type: 'open-profile', section: 'data' })}
        />
      )}

      <div
        className={
          embedded
            ? 'flex flex-1 flex-col gap-3 px-4 pb-6 pt-3'
            : 'mx-auto flex w-full max-w-xl flex-1 flex-col gap-3 px-3 pb-4 pt-3'
        }
      >

      {/* 「跑图雷达 | 赛季奇遇」双模式分段滑块（置于正文最上方，随正文自然滚动，不塞进顶栏） */}
      <div className="flex justify-center" data-testid="nearby-mode-switcher">
        <div
          role="group"
          aria-label="切换模式"
          className="flex h-9 w-full max-w-[240px] items-center gap-0.5 rounded-full border border-[color-mix(in_srgb,var(--color-line-soft)_80%,transparent)] bg-[color-mix(in_srgb,var(--color-surface)_88%,transparent)] p-0.5 shadow-xs"
        >
          <button
            type="button"
            aria-pressed={!isBattleMode}
            data-testid="nearby-mode-nearby"
            onClick={() => setCaptureFocus('nearby')}
            className={`h-8 flex-1 rounded-full px-3 text-caption transition-all ${
              !isBattleMode
                ? 'bg-accent-soft font-semibold text-accent-strong shadow-sm'
                : 'font-medium text-ink-muted'
            }`}
          >
            跑图雷达
          </button>
          <button
            type="button"
            aria-pressed={isBattleMode}
            data-testid="nearby-mode-battle"
            onClick={() => setCaptureFocus('battle')}
            className={`h-8 flex-1 rounded-full px-3 text-caption transition-all ${
              isBattleMode
                ? 'bg-accent-soft font-semibold text-accent-strong shadow-sm'
                : 'font-medium text-ink-muted'
            }`}
          >
            赛季奇遇
          </button>
        </div>
      </div>

      {/* 「精灵出现提醒」独立摘要卡片 */}
      <NearbyAlertSummaryCard
        onAdjust={openSettings}
        testId="nearby-alert-summary-card"
        adjustTestId="nearby-alert-adjust"
      />

      {/* 行内异常提示（只在出错时轻巧出现） */}
      {error || captureError || flow.error ? (
        <div
          role="alert"
          className="rounded-2xl border border-danger-line bg-danger-soft px-3.5 py-2 text-caption text-danger"
        >
          {error || captureError || flow.error}
        </div>
      ) : null}

      {/* 等待登录密钥提示 */}
      {capturing && progress && !progress.analysis.hasKey ? (
        <div
          className="rounded-2xl border border-warn-line bg-warn-soft px-3.5 py-2 text-caption text-warn"
          data-testid="nearby-waiting-key"
        >
          还没拿到登录密钥：请退出到登录界面后重新登录一次，登录后将自动刷新。
        </div>
      ) : null}

      {/* 稀有强提醒浮条 */}
      {alert ? (
        <div
          className="rounded-2xl border border-danger-line bg-danger-soft px-3.5 py-2.5 shadow-card"
          data-testid="nearby-alert"
          role="alert"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 space-y-0.5">
              <p className="text-body font-semibold text-danger">{alert.title}</p>
              {alert.lines.map((line) => (
                <p key={line} className="text-caption text-danger">{line}</p>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setAlert(null)}
              className="shrink-0 rounded-lg px-2 py-0.5 text-caption font-medium text-danger"
              aria-label="关闭提示"
            >
              关闭
            </button>
          </div>
        </div>
      ) : null}

      {/* 2. 主内容区：双模式彻底隔离 */}
      <div className="flex-1 space-y-3">
        {isBattleMode ? (
          /* ===== 模式 B：赛季奇遇（居中收藏级大主角卡片） ===== */
          <div className="py-1" data-testid="nearby-battle-view">
            <NearbyBattleCard
              encounter={encounter}
              history={encounterHistory}
              onOpenSettings={() => setSettingsOpen(true)}
            />
          </div>
        ) : (
          /* ===== 模式 A：跑图雷达（大圆角通透画布主角 + 焦点命中卡 + 可折叠普通野生） ===== */
          <div className="space-y-3" data-testid="nearby-radar-view">
            {/* 主角画布卡 */}
            <section
              data-kit="card"
              data-tour="nearby-radar"
              data-testid={showWorldMap ? 'nearby-map' : 'nearby-radar'}
              className="relative overflow-hidden rounded-3xl border border-line-soft/80 bg-surface p-2.5 shadow-card"
            >
              {/* 画布顶部悬浮轻巧工具栏 */}
              <div className="mb-2 flex items-center justify-between gap-2 px-1">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className={`size-2 shrink-0 rounded-full ${
                      capturing ? 'animate-pulse bg-accent' : 'bg-line-strong'
                    }`}
                  />
                  <span className="truncate text-caption font-medium text-ink-soft">
                    {snapshot ? summary : '尚未收到采集数据'}
                  </span>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  {/* 地图 / 雷达轻巧切换内置于画布角落 */}
                  {worldMap ? (
                    <div
                      className="flex items-center rounded-full bg-surface-raised/85 p-0.5"
                      role="group"
                      aria-label="画布切换"
                    >
                      <button
                        type="button"
                        data-testid="nearby-canvas-mode-map"
                        aria-pressed={canvasMode === 'map'}
                        onClick={() => setCanvasMode('map')}
                        className={`rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors ${
                          canvasMode === 'map'
                            ? 'bg-surface text-accent-strong shadow-sm'
                            : 'text-ink-muted'
                        }`}
                      >
                        地图
                      </button>
                      <button
                        type="button"
                        data-testid="nearby-canvas-mode-radar"
                        aria-pressed={canvasMode === 'radar'}
                        onClick={() => setCanvasMode('radar')}
                        className={`rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors ${
                          canvasMode === 'radar'
                            ? 'bg-surface text-accent-strong shadow-sm'
                            : 'text-ink-muted'
                        }`}
                      >
                        雷达
                      </button>
                    </div>
                  ) : null}

                  <button
                    type="button"
                    onClick={safeRefresh}
                    aria-label="刷新"
                    title="刷新"
                    data-testid="nearby-refresh"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-surface-raised/85 text-ink-soft transition-colors active:bg-surface-raised"
                  >
                    <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                      <path d="M21 3v6h-6" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    onClick={() => setFullscreen(true)}
                    aria-label="全屏查看"
                    title="全屏查看"
                    data-testid="nearby-fullscreen-open"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-surface-raised/85 text-ink-soft transition-colors active:bg-surface-raised"
                  >
                    <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3" />
                    </svg>
                  </button>
                </div>
              </div>

              {/* 画布主体 */}
              {hasAny ? (
                showWorldMap && worldMap ? (
                  <MapErrorBoundary>
                    <NearbyMap pets={mapPets} origin={mapSelf} scene={snapshot?.scene ?? null} />
                  </MapErrorBoundary>
                ) : (
                  <NearbyRadar radar={radarView} />
                )
              ) : (
                <div
                  className="relative flex aspect-square w-full flex-col items-center justify-center gap-3 overflow-hidden rounded-2xl bg-surface-sunken/50 p-6 text-center"
                  data-testid="nearby-empty-canvas"
                >
                  {/* 克制柔和的同心雷达底纹，避免大面积纯白死空 */}
                  <svg
                    viewBox="0 0 300 300"
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 h-full w-full"
                  >
                    <defs>
                      <radialGradient id="nearby-empty-radar-glow" cx="50%" cy="50%" r="50%">
                        <stop offset="0%" stopColor="var(--color-accent)" stopOpacity="0.1" />
                        <stop offset="65%" stopColor="var(--color-accent)" stopOpacity="0.035" />
                        <stop offset="100%" stopColor="var(--color-accent)" stopOpacity="0" />
                      </radialGradient>
                    </defs>
                    <circle cx="150" cy="150" r="134" fill="url(#nearby-empty-radar-glow)" />
                    <circle
                      cx="150"
                      cy="150"
                      r="128"
                      fill="none"
                      stroke="var(--color-line-strong)"
                      strokeOpacity="0.32"
                    />
                    <circle
                      cx="150"
                      cy="150"
                      r="96"
                      fill="none"
                      stroke="var(--color-line-strong)"
                      strokeOpacity="0.28"
                      strokeDasharray="3 5"
                    />
                    <circle
                      cx="150"
                      cy="150"
                      r="64"
                      fill="none"
                      stroke="var(--color-line-strong)"
                      strokeOpacity="0.24"
                      strokeDasharray="3 5"
                    />
                    <circle
                      cx="150"
                      cy="150"
                      r="32"
                      fill="none"
                      stroke="var(--color-accent)"
                      strokeOpacity="0.22"
                    />
                    <line
                      x1="150"
                      y1="22"
                      x2="150"
                      y2="278"
                      stroke="var(--color-line-strong)"
                      strokeOpacity="0.18"
                    />
                    <line
                      x1="22"
                      y1="150"
                      x2="278"
                      y2="150"
                      stroke="var(--color-line-strong)"
                      strokeOpacity="0.18"
                    />
                  </svg>

                  <div className="relative flex size-14 items-center justify-center rounded-full bg-surface/85 shadow-sm">
                    <span className="absolute inset-1.5 rounded-full border border-dashed border-accent-line/80" />
                    <span className="size-2.5 rounded-full bg-accent/85" />
                  </div>
                  <div className="relative space-y-1">
                    <p className="text-title font-semibold text-ink-strong">还没有附近精灵数据</p>
                    <p className="text-caption text-ink-muted">
                      {captureSupported
                        ? '点下方悬浮胶囊开启持续采集，进入野外后地图将实时刷新'
                        : '在「我的」采集卡开启采集后进入野外场景，地图将实时刷新'}
                    </p>
                  </div>
                  {!captureSupported && !capturing ? (
                    <button
                      type="button"
                      onClick={() => onNavigate({ type: 'open-profile', section: 'data' })}
                      className="relative min-h-8 rounded-full bg-accent px-4 text-caption font-semibold text-on-accent"
                    >
                      去开始采集
                    </button>
                  ) : null}
                </div>
              )}

              {/* 画布底角轻巧说明 */}
              {hasAny ? (
                <div className="mt-1.5 flex items-center justify-between gap-2 px-1.5 text-[11px] text-ink-faint">
                  <span className="truncate">
                    {showWorldMap
                      ? `${worldMap?.name ?? '野外地图'} · 拖动缩放`
                      : selfSource === 'packet'
                        ? '雷达 115m · 自身真实坐标'
                        : '雷达 115m · 估算中心'}
                  </span>
                  <span className="shrink-0 tabular-nums">
                    {snapshot ? `更新于 ${timeText(snapshot.updatedAt)}` : ''}
                  </span>
                </div>
              ) : null}
            </section>

            {/* 指定精灵等待/命中状态胶囊（仅「仅看指定精灵」时显示；计时独立小组件，不重绘雷达列表） */}
            {filter === 'target' ? (
              <TargetWaitTimer
                targetCount={targets.length}
                present={targetPresent}
                waiting={targetWaiting}
                onManage={openSettings}
              />
            ) : null}

            {/* 焦点命中卡区 */}
            {focusRows.length > 0 ? (
              <section className="space-y-2" data-testid="nearby-tier-focus" aria-label="焦点命中">
                <div className="flex items-center justify-between px-1">
                  <h2 className="text-caption font-semibold text-ink-strong">
                    {`焦点命中 · ${focusRows.length} 只`}
                  </h2>
                  <span className="text-[11px] text-ink-faint">离开视野保留 10 分钟</span>
                </div>
                <div className="space-y-2">
                  {focusRows.map((row) => (
                    <NearbyRowItem
                      key={row.key}
                      row={row}
                      isTarget={rowHits.get(row.pet) === true}
                      point={pointByKey.get(row.key)}
                      open={expandedKey === row.key}
                      onToggle={toggleExpanded}
                    />
                  ))}
                </div>
              </section>
            ) : null}

            {/* 普通野生流（视觉弱化 + 可折叠） */}
            {normalRows.length > 0 ? (
              <section
                className="rounded-2xl bg-surface/90 px-3 py-2 shadow-card"
                data-testid="nearby-tier-normal"
                aria-label="普通野生"
              >
                <button
                  type="button"
                  aria-expanded={normalExpanded}
                  data-testid="nearby-normal-toggle"
                  onClick={() => setNormalExpanded((prev) => !prev)}
                  className="flex min-h-7 w-full items-center justify-between gap-2 text-left"
                >
                  <span className="text-caption font-medium text-ink-muted">
                    {`普通野生 · ${normalRows.length} 只`}
                  </span>
                  <span className="text-caption text-ink-faint">
                    {normalExpanded ? '收起 ⌃' : '展开 ⌄'}
                  </span>
                </button>
                {normalExpanded ? (
                  <div className="mt-2 space-y-1.5">
                    {normalRows.map((row) => (
                      <NearbyRowItem
                        key={row.key}
                        row={row}
                        isTarget={rowHits.get(row.pet) === true}
                        point={pointByKey.get(row.key)}
                        open={expandedKey === row.key}
                        onToggle={toggleExpanded}
                      />
                    ))}
                  </div>
                ) : null}
              </section>
            ) : null}

            {/* 有快照但筛选后无结果时的克制提示 */}
            {hasAny && filtered.length === 0 ? (
              <p
                data-testid="nearby-empty-list"
                className="rounded-2xl bg-surface/90 px-4 py-3 text-center text-caption text-ink-muted shadow-card"
              >
                {filter === 'target'
                  ? `指定精灵的 ${targets.length} 只都不在视野内，进入附近后将自动高亮`
                  : filter === 'rare'
                    ? '当前视野内暂无稀有精灵，可在「精灵出现提醒」调整显示范围'
                    : '附近暂时没有精灵'}
              </p>
            ) : null}
          </div>
        )}
      </div>

      {/* 3. 底部单手悬浮胶囊条：一键启停采集 + 悬浮球/小窗开关 */}
      <div className="sticky bottom-3 z-30 flex justify-center pb-[env(safe-area-inset-bottom)] pointer-events-none">
        <div
          data-testid="nearby-bottom-capsule"
          className="pointer-events-auto grid auto-cols-[112px] grid-flow-col gap-1.5 rounded-full bg-surface/95 p-1.5 shadow-[0_8px_24px_rgb(15_23_42/0.12)] ring-1 ring-line-soft backdrop-blur-md"
        >
          {captureSupported ? (
            <button
              type="button"
              onClick={toggleCapture}
              disabled={captureToggling}
              data-testid="nearby-capture-toggle"
              className={`${capsuleBtnClass} disabled:opacity-60 ${
                captureBusy
                  ? 'bg-danger-soft text-danger'
                  : 'bg-accent text-on-accent shadow-sm'
              }`}
            >
              <span
                aria-hidden="true"
                className={`${capsuleDotClass} ${
                  captureBusy ? 'animate-pulse bg-danger-strong' : 'bg-on-accent/90'
                }`}
              />
              <span>{captureBusy ? '停止采集' : '开始采集'}</span>
            </button>
          ) : (
            <span
              data-testid="nearby-capture-readonly"
              className={`${capsuleBtnClass} text-ink-soft`}
            >
              <span
                aria-hidden="true"
                className={`${capsuleDotClass} ${capturing ? 'animate-pulse bg-accent' : 'bg-line-strong'}`}
              />
              <span>{capturing ? '采集中' : '未采集'}</span>
            </span>
          )}

          {/* 安卓壳悬浮球显隐按钮 */}
          {orbHidden !== null ? (
            <button
              type="button"
              onClick={() => { void toggleOrbHidden(); }}
              data-testid="nearby-orb-toggle"
              aria-pressed={!orbHidden}
              className={`${capsuleBtnClass} ${
                !orbHidden
                  ? 'bg-accent-soft text-accent-strong'
                  : 'bg-surface-raised text-ink-muted'
              }`}
            >
              <span
                aria-hidden="true"
                className={`${capsuleDotClass} ${!orbHidden ? 'bg-accent' : 'bg-line-strong'}`}
              />
              <span style={orbHidden ? { transform: 'translateX(4px)' } : undefined}>
                {orbHidden ? '显示悬浮球' : '悬浮球已开'}
              </span>
            </button>
          ) : null}

          {/* 桌面壳悬浮小窗显隐按钮 */}
          {overlaySupported ? (
            <button
              type="button"
              onClick={() => {
                if (overlayVisible) {
                  overlayShown.current = false;
                  setOverlayVisible(false);
                  void hideNearbyOverlay();
                } else {
                  overlayShown.current = true;
                  setOverlayVisible(true);
                  void showNearbyOverlay();
                }
              }}
              data-testid="nearby-overlay-toggle"
              aria-pressed={overlayVisible}
              className={`${capsuleBtnClass} ${
                overlayVisible
                  ? 'bg-accent-soft text-accent-strong'
                  : 'bg-surface-raised text-ink-muted'
              }`}
            >
              <span
                aria-hidden="true"
                className={`${capsuleDotClass} ${overlayVisible ? 'bg-accent' : 'bg-line-strong'}`}
              />
              <span>{overlayVisible ? '隐藏小窗' : '悬浮小窗'}</span>
            </button>
          ) : null}
        </div>
      </div>

      {/* 4. 全屏视图（主题自适应，不写死黑白底色） */}
      </div>
      {fullscreen ? (
        <div
          className="fixed inset-0 z-[70] flex flex-col bg-page text-ink"
          data-testid="nearby-fullscreen-view"
        >
          <div
            data-mat="appbar"
            className="flex shrink-0 items-center justify-between gap-2 border-b border-line bg-surface/90 px-3 py-2.5 backdrop-blur-md"
          >
            <div className="min-w-0">
              <p className="truncate text-body font-semibold text-ink-strong">
                {`附近精灵 · ${capturing ? '采集中' : '已停止'}`}
              </p>
              <p className="truncate text-caption text-ink-muted">
                {`${summary}${snapshot ? ` · 更新于 ${timeText(snapshot.updatedAt)}` : ''}`}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {(['map', 'list'] as FullscreenView[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setFullscreenView(mode)}
                  aria-pressed={fullscreenView === mode}
                  data-testid={`nearby-fullscreen-view-${mode}`}
                  className={`min-h-8 rounded-full px-3 text-caption font-semibold transition-colors ${
                    fullscreenView === mode
                      ? 'bg-accent text-on-accent'
                      : 'border border-line bg-surface-sunken text-ink-soft'
                  }`}
                >
                  {mode === 'map' ? '画布' : '列表'}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setFullscreen(false)}
                className="min-h-8 rounded-full border border-line bg-surface-sunken px-3 text-caption font-semibold text-ink"
                aria-label="退出全屏"
                data-testid="nearby-fullscreen-close"
              >
                关闭
              </button>
            </div>
          </div>

          {fullscreenView === 'map' ? (
            <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden p-2">
              <div className="flex h-full w-full items-center justify-center overflow-hidden rounded-3xl border border-line bg-surface shadow-card">
                {showWorldMap && worldMap ? (
                  <MapErrorBoundary className="h-full w-full">
                    <NearbyMap
                      pets={mapPets}
                      origin={mapSelf}
                      scene={snapshot?.scene ?? null}
                      className="h-full w-full"
                    />
                  </MapErrorBoundary>
                ) : (
                  <NearbyRadar radar={radarView} className="h-full w-full max-w-[min(100%,100vh)]" />
                )}
              </div>
            </div>
          ) : (
            <div
              className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3"
              data-testid="nearby-fullscreen-list"
            >
              <p className="px-1 text-caption text-ink-muted">
                {filter === 'target'
                  ? `按价值排序 · 指定精灵 ${targets.length} 只`
                  : `按价值排序 · 共 ${fullscreenRows.length} 只`}
              </p>
              {fullscreenRows.length === 0 ? (
                <p className="rounded-2xl border border-line bg-surface px-4 py-3 text-caption text-ink-muted">
                  {filter === 'target' ? `指定精灵的 ${targets.length} 只都不在视野内` : '附近暂时没有精灵'}
                </p>
              ) : (
                <div className="space-y-2">
                  {fullscreenRows.map((row) => (
                    <NearbyRowItem
                      key={row.key}
                      row={row}
                      isTarget={rowHits.get(row.pet) === true}
                      point={pointByKey.get(row.key)}
                      open={expandedKey === row.key}
                      onToggle={toggleExpanded}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      ) : null}

      {/* 5. 统一「筛选与提醒」底部抽屉 */}
      <NearbySettingsSheet
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        desktopOverlayVisible={overlayVisible}
        overlayClickThrough={overlayClickThrough}
        onToggleClickThrough={() => { void toggleOverlayClickThrough(); }}
      />

      {/* 6. 悬浮窗权限引导弹窗 */}
      <ModalSurface
        open={overlayPrompt}
        title="开启战斗悬浮球"
        onClose={() => setOverlayPrompt(false)}
        testId="overlay-permission-dialog"
        footer={(
          <div className="flex gap-2">
            <button
              type="button"
              onClick={startWithoutOverlay}
              className="min-h-[40px] flex-1 rounded-xl border border-line bg-surface-sunken text-sm font-medium text-ink-soft"
            >
              先不用悬浮球
            </button>
            <button
              type="button"
              onClick={grantOverlayPermission}
              className="min-h-[40px] flex-1 rounded-xl bg-accent text-sm font-semibold text-on-accent"
            >
              去开启权限
            </button>
          </div>
        )}
      >
        <div className="space-y-2 px-4 py-3 text-sm text-ink-soft">
          <p>战斗悬浮球要浮在游戏上方，需要系统「显示在其他应用上层」权限，否则进了游戏看不到球。</p>
          <p className="text-caption text-ink-muted">开启后返回会自动开始采集；不开也能采集，只是没有悬浮球。</p>
        </div>
      </ModalSurface>
    </div>
  );
}
