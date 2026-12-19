import { useEffect, useRef, useState } from 'react';
import type { CaptureAnalysis } from '../../../collector/captureProgress';
import { useCaptureProgress } from '../../../collector/useCaptureProgress';
import { observeCollectorState } from '../../../collector/captureOriginStore';
import {
  readCollectorState,
  type CollectorState,
} from '../../../collector/nativeCollector';
import type { AutoImportState } from '../../../collector/autoImportFlow';
import {
  projectCaptureProgress,
  type CaptureProgressView,
  type CaptureStage,
} from './captureProgressView';
import { PanelCollapseButton } from './PanelCollapseButton';
import { useNearbyCardStats } from '../useNearbyCardStats';
import type { ProfilePageContext } from '../types';

/**
 * 采集卡 / 附近卡下方的就地实时面板（2026-11-29 Phase 1.5 第三轮）。
 *
 * 原型：`startSingle` 的进度面板（阶段 + 百分比 + 进度条 + 角色/背包/蛋仓三项检查 +
 * 四阶段指示）与 `liveHTML` 的实时面板（模式 + 文件大小 + 三项检查 + 停止并保存）。
 * 这里只用现有采集桥的真实状态渲染；网页版没有桥时由外层标成「网页版只查看」。
 */

/** 身份卡 / 采集卡共用的状态 chip 样式。 */
const CHIP =
  'inline-flex min-h-5 shrink-0 items-center rounded-chip border border-line bg-surface px-1.5 text-caption font-semibold text-ink-muted';
const CHIP_ON =
  'inline-flex min-h-5 shrink-0 items-center rounded-chip border border-accent-line bg-accent-soft px-1.5 text-caption font-semibold text-accent-strong';

const STAGES: readonly CaptureStage[] = ['collect', 'save', 'import', 'sync'];
/** 三项检查与 `CaptureProgressView.checks` 的键一一对应（顺序同 `analysisChecks`）。 */
const CHECK_KEYS = ['role', 'bag', 'egg'] as const;
const STAGE_TEXT: Record<CaptureStage, string> = {
  collect: '采集数据',
  save: '保存到本机',
  import: '导入解析',
  sync: '私有同步',
};

const pad2 = (value: number): string => String(value).padStart(2, '0');
const clockText = (ms = Date.now()): string => {
  const date = new Date(ms);
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
};

/**
 * 采集桥状态轮询：只在面板打开时跑（页面收起后不占 CPU）。
 * 读到新状态就交给 `observeCollectorState` 绑定采集归属 / 会话。
 */
export function useCollectorState(active: boolean): CollectorState | null {
  const [state, setState] = useState<CollectorState | null>(null);
  useEffect(() => {
    if (!active) {
      setState(null);
      return;
    }
    let alive = true;
    let reading = false;
    const tick = async () => {
      if (reading) return;
      reading = true;
      try {
        const next = await readCollectorState();
        if (!alive) return;
        setState(next);
        observeCollectorState(next);
      } catch {
        // 读不到就保持上一次状态：不把临时错误画成「采集失败」
      } finally {
        reading = false;
      }
    };
    void tick();
    const timer = window.setInterval(() => {
      if (!document.hidden) void tick();
    }, 1200);
    const onVisible = () => {
      if (!document.hidden) void tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [active]);
  return state;
}

function checkClass(ok: boolean): string {
  return ok ? 'text-accent-strong' : 'text-warn';
}

function analysisChecks(
  analysis: CaptureAnalysis | null,
  roleName: string,
): Array<{ text: string; ok: boolean }> {
  return [
    {
      text: analysis?.hasProfile ? `角色：${roleName}` : '角色：等待登录',
      ok: Boolean(analysis?.hasProfile),
    },
    {
      text: analysis ? `背包：已识别 ${analysis.boxes} 个盒子` : '背包：还没读到',
      ok: Boolean(analysis) && (analysis?.boxes ?? 0) > 0,
    },
    {
      text: analysis?.hasEggInventory
        ? `蛋仓：已识别 ${analysis.eggRecords} 条${analysis.eggInventoryComplete ? ' · 已收齐' : ''}`
        : '蛋仓：等待打开蛋仓',
      ok: Boolean(analysis?.hasEggInventory),
    },
  ];
}

export interface SingleCapturePanelProps {
  ctx: ProfilePageContext;
  state: CollectorState | null;
  flow: AutoImportState;
  /** 没有采集桥（网页版）：只画结构并提示「网页版只查看」，不假装在采 */
  degraded: boolean;
  /** 进度走满时交给外层自动停止 / 导入 */
  onReady: (session: string) => void;
  /** 标题行右侧的「收起」（AC-50：收起键必须在本面板卡片内） */
  onCollapse?: () => void;
  /** 桌面版不会自动停止：给一个手动「停止并保存」出口 */
  onStop?: () => void;
  /** 停止按钮文案：默认「停止并保存」（桌面版）；移动 / 安卓壳传「停止采集」 */
  stopLabel?: string;
}

/** E3 单次采集进行中：阶段名 + 百分比 + 进度条 + 三项检查 + 四阶段。 */
export function SingleCapturePanel({
  ctx,
  state,
  flow,
  degraded,
  onReady,
  onCollapse,
  onStop,
  stopLabel = '停止并保存',
}: SingleCapturePanelProps) {
  const { progress, error: progressError } = useCaptureProgress(state);
  const fired = useRef<string | null>(null);
  /** 上一帧进度视图：投影函数的输入（AC-48 / AC-49，进度只增不减、检查锁定）。 */
  const viewRef = useRef<CaptureProgressView>({ stage: 'collect', pct: 0, checks: {} });
  /** 上一次解析结果：轮询间隙短暂为空时沿用，状态文字不整块闪回「等待」。 */
  const lastAnalysisRef = useRef<CaptureAnalysis | null>(null);
  /** 当前采集会话：换会话就是重新开始采集，这时才允许进度归零。 */
  const sessionRef = useRef<string | null>(null);

  useEffect(() => {
    if (degraded) return;
    if (progress?.stage !== 'ready' || !progress.session) return;
    if (fired.current === progress.session) return;
    fired.current = progress.session;
    onReady(progress.session);
  }, [degraded, progress, onReady]);

  /* 角色名取当前账号（ctx.accountName），不要拿「第一个导入过的快照」——
     快照顺序跟导入历史走、跟这次采集无关，会把石岚的号显示成昭序（2026-12-05 用户反馈）。 */
  const roleName = captureRoleName(ctx);

  // 阶段以自动导入流程为准，采集阶段从解析进度推：数字是阶段进度，不是假字节百分比
  const flowStage: CaptureStage | null =
    flow.stage === 'stopping'
      ? 'save'
      : flow.stage === 'importing'
        ? 'import'
        : flow.stage === 'syncing'
          ? 'sync'
          : flow.stage === 'done'
            ? 'sync'
            : null;

  const liveAnalysis = progress?.analysis ?? null;
  // 采集桥 / 解析进度给出的真实会话：换会话 = 重新开始采集，这时才允许进度归零
  const captureSession = state?.fileId || progress?.session || null;
  const restart = captureSession != null && sessionRef.current !== captureSession;
  if (restart) {
    sessionRef.current = captureSession;
    lastAnalysisRef.current = null;
  }
  if (liveAnalysis) lastAnalysisRef.current = liveAnalysis;
  // 解析结果短暂为空时沿用上一次，状态文字不闪回「等待登录 / 还没读到」
  const analysis = liveAnalysis ?? lastAnalysisRef.current;

  /**
   * 上一轮自动导入走完会一直停在 done：只有流程会话对得上这一轮采集才算数，
   * 否则新一次采集开头会直接画成 100% / 私有同步（进度条一上来就满格）。
   * 中途重开面板时还没读到会话，就只认还在跑的流程（done 不算）。
   */
  const trackedSession = captureSession ?? sessionRef.current;
  const flowActive =
    flowStage != null &&
    flow.session != null &&
    (flow.session === trackedSession || (trackedSession == null && flow.stage !== 'done'));

  let targetStage: CaptureStage = 'collect';
  let targetPct = 0;
  if (flowActive) {
    targetStage = flowStage;
    targetPct = flowStage === 'save' ? 70 : flowStage === 'import' ? 82 : flow.stage === 'done' ? 100 : 92;
  } else if (progress) {
    switch (progress.stage) {
      case 'ready':
        targetPct = 70;
        break;
      case 'stabilizing':
        targetPct = 60;
        break;
      case 'collecting':
        targetPct = 40;
        break;
      default:
        targetPct = 8;
        break;
    }
  }

  /**
   * 界面不直接画这一帧的查表值，而是交给投影函数跟上一帧取较后者：
   * 采集轮询会回退（ready → collecting），停止保存时解析结果还会短暂变空，
   * 直接画就会出现进度条 60→40 跳、三项检查一闪一闪（用户实机反馈）。
   * 投影是幂等的，重复渲染（StrictMode）不会累积副作用。
   */
  let view = viewRef.current;
  if (restart) view = projectCaptureProgress(view, { restart: true });
  view = projectCaptureProgress(view, {
    stage: targetStage,
    targetPct,
    checks: {
      role: Boolean(liveAnalysis?.hasProfile),
      bag: (liveAnalysis?.boxes ?? 0) > 0,
      egg: Boolean(liveAnalysis?.hasEggInventory),
    },
  });
  viewRef.current = view;
  const activeIndex = STAGES.indexOf(view.stage);

  return (
    <div data-testid="profile-single-progress">
      <div className={`${STAGES.length ? 'flex items-center justify-between gap-s2 text-meta font-semibold' : ''}`}>
        <span className="min-w-0 truncate text-ink-strong">{STAGE_TEXT[view.stage]}</span>
        <span className="flex shrink-0 items-center gap-s1">
          <span className="tabular-nums text-accent-strong">{view.pct}%</span>
          {onCollapse ? <PanelCollapseButton onClick={onCollapse} /> : null}
        </span>
      </div>
      <div className="mt-s2 h-1.5 overflow-hidden rounded-pill bg-surface-sunken" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={view.pct}>
        <i className="block h-full rounded-pill bg-accent transition-[width] duration-300" style={{ width: `${view.pct}%` }} />
      </div>
      {degraded ? (
        <p className="mt-s1 text-caption leading-relaxed text-warn" data-testid="profile-collect-degraded">
          网页版只查看：真正的采集进度在桌面版 / 安卓版里显示。
        </p>
      ) : null}
      <div className="mt-s1 grid gap-0.5 text-caption" data-testid="profile-single-checks">
        {analysisChecks(analysis, roleName).map((check, index) => {
          // 颜色只认锁定的检查结果：本次已达成的不因轮询缺失闪回黄色
          const ok = view.checks[CHECK_KEYS[index]] ?? check.ok;
          return (
            <div key={check.text} className={checkClass(ok)}>
              {check.text}
            </div>
          );
        })}
      </div>
      <div className="mt-s2 flex flex-wrap items-center gap-x-1 gap-y-0.5 text-caption text-ink-muted" data-testid="profile-single-stages">
        {STAGES.map((stage, index) => (
          <span key={stage} className="inline-flex items-center gap-1">
            {index > 0 ? <span className="text-ink-faint">›</span> : null}
            <span
              className={`inline-flex items-center gap-1 ${
                index < activeIndex ? 'text-accent-strong' : index === activeIndex ? 'font-semibold text-accent-strong' : ''
              }`}
            >
              <i
                className={`inline-block size-1.5 rounded-full ${
                  index <= activeIndex ? 'bg-accent' : 'bg-line-strong'
                }`}
              />
              {STAGE_TEXT[stage]}
            </span>
          </span>
        ))}
      </div>
      {progressError ? <p className="mt-s1 text-caption text-warn">{progressError}</p> : null}
      {flow.error || flow.completionError ? (
        <p className="mt-s1 text-caption text-warn">{flow.error ?? flow.completionError}</p>
      ) : null}
      {onStop ? (
        <div className="mt-s2 flex gap-s2">
          <button
            type="button"
            onClick={onStop}
            data-testid="profile-single-stop"
            className="inline-flex min-h-8 flex-1 items-center justify-center rounded-tile border border-warn-line bg-warn-soft px-2 text-caption font-semibold text-warn"
          >
            {stopLabel}
          </button>
        </div>
      ) : null}
    </div>
  );
}

export interface LiveCapturePanelProps {
  /** 当前采集模式：战斗 / 跑图 */
  mode: 'battle' | 'nearby';
  state: CollectorState | null;
  degraded: boolean;
  onStop: () => void;
  /** 标题行右侧的「收起」（AC-50：收起键必须在本面板卡片内） */
  onCollapse?: () => void;
}

/** E4 持续采集进行中：持续采集中 · 模式 + MiB + 三项检查 + 停止并保存。 */
export function LiveCapturePanel({ mode, state, degraded, onStop, onCollapse }: LiveCapturePanelProps) {
  const stats = useNearbyCardStats();
  const sizeMiB = (state?.bytes ?? 0) / (1024 * 1024);
  const battle = mode === 'battle';
  const updated = stats.updatedAt ? clockText(stats.updatedAt) : '—';
  const lastEncounter = stats.encounter?.guardName ?? '还没有';
  const checks = battle
    ? [
        { text: `本场命中：${stats.hit ? 1 : 0} 只`, ok: stats.hit },
        { text: `最近一场：${lastEncounter}`, ok: Boolean(stats.encounter) },
        { text: `对手/守卫：${stats.encounter ? '已识别' : '等待'}` , ok: Boolean(stats.encounter) },
      ]
    : [
        { text: `附近精灵：${stats.pets} 只`, ok: stats.pets > 0 },
        { text: `稀有：${stats.rare} 只 · 目标命中：${stats.hit ? 1 : 0}`, ok: stats.rare > 0 || stats.hit },
        { text: `更新于 ${updated}`, ok: stats.updatedAt != null },
      ];

  return (
    <div data-testid="profile-live-progress">
      <div className="flex items-center justify-between gap-s2 text-meta font-semibold">
        <span className="flex min-w-0 items-center gap-s1">
          <span className="size-[7px] shrink-0 animate-pulse rounded-full bg-accent" aria-hidden />
          <span className="truncate text-ink-strong">持续采集中 · {battle ? '战斗' : '跑图'}</span>
        </span>
        <span className="flex shrink-0 items-center gap-s1">
          <span className={state ? CHIP_ON : CHIP} data-testid="profile-live-size">
            {sizeMiB.toFixed(1)} MiB
          </span>
          {onCollapse ? <PanelCollapseButton onClick={onCollapse} /> : null}
        </span>
      </div>
      {degraded ? (
        <p className="mt-s1 text-caption leading-relaxed text-warn">网页版只查看：真正的采集在桌面版 / 安卓版里执行。</p>
      ) : null}
      <div className="mt-s2 grid gap-0.5 text-caption" data-testid="profile-live-checks">
        {checks.map((check) => (
          <div key={check.text} className={checkClass(check.ok)}>
            {check.text}
          </div>
        ))}
      </div>
      <div className="mt-s2 flex gap-s2">
        <button
          type="button"
          onClick={onStop}
          data-testid="profile-live-stop"
          className="inline-flex min-h-8 flex-1 items-center justify-center rounded-tile border border-warn-line bg-warn-soft px-2 text-meta font-semibold text-warn"
        >
          停止并保存
        </button>
      </div>
    </div>
  );
}

/**
 * 采集卡「角色：X」取哪个名字（2026-12-05 用户反馈：采石岚显示昭序）。
 * 以当前账号为准；快照顺序跟导入历史走、跟这次采集无关，只能当兜底。
 */
export function captureRoleName(ctx: Pick<ProfilePageContext, 'accountName' | 'snapshots'>): string {
  return ctx.accountName ?? ctx.snapshots.find((item) => item.importedAt)?.accountName ?? '本机角色';
}
