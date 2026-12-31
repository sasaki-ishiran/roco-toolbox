import { useEffect, useRef, useState } from 'react';
import type { AccountSnapshot } from '../../../domain/parseBackup';
import {
  collectorAction,
  isDesktopShell,
  readCollectorState,
  startCollectorCapture,
  type CollectorState,
} from '../../../collector/nativeCollector';
import { markCaptureOrigin } from '../../../collector/captureOriginStore';
import {
  beginCaptureRun,
  endCaptureRun,
  readCaptureRun,
  reconcileCaptureRunWithCollector,
  useCaptureRun,
  type CaptureRunKind,
} from '../../../collector/liveCaptureStore';
import { requestAutoImport, useAutoImport } from '../../../collector/autoImportFlow';
import {
  formatCaptureStamp,
  recordCaptureImport,
  removeCaptureHistory,
  useCaptureHistory,
} from '../../../collector/captureHistoryStore';
import { setCaptureFocus, useCaptureFocus } from '../../../collector/captureFocusStore';
import { useNearbyCardStats } from '../useNearbyCardStats';
import {
  closeRowPanel,
  openRowPanel,
  readProfilePanels,
  toggleRowPanel,
  useProfilePanels,
} from '../profilePanelStore';
import type { SectionProps } from '../types';
import { CaptureHistoryPanel } from './CaptureHistoryPanel';
import { LiveCapturePanel, SingleCapturePanel, useCollectorState } from './CapturePanels';
import { NearbyFilterSummary } from './NearbyFilterSummary';

const CHIP =
  'inline-flex min-h-5 shrink-0 items-center rounded-chip border border-line bg-surface-sunken px-1.5 text-caption font-semibold text-ink-muted';
const CHIP_ON =
  'inline-flex min-h-5 shrink-0 items-center rounded-chip border border-accent-line bg-accent-soft px-1.5 text-caption font-semibold text-accent-strong';
const BTN_PRIMARY =
  'inline-flex min-h-8 items-center justify-center rounded-tile border border-accent-line bg-accent-soft px-3 text-meta font-semibold text-accent-strong shadow-sm transition-colors active:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60';
const BTN_WARN =
  'inline-flex min-h-8 items-center justify-center rounded-tile border border-warn-line bg-warn-soft px-3 text-meta font-semibold text-warn transition-colors active:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-warn';
const CARD_PANEL = 'mt-2.5 rounded-card border border-line bg-surface p-s3 shadow-card';
const SEG_BASE =
  'min-h-6 rounded-full px-2.5 py-0.5 text-caption transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';
const SEG_ON = `${SEG_BASE} bg-surface font-semibold text-accent-strong shadow-card`;
const SEG_OFF = `${SEG_BASE} text-ink-muted`;

const latestSnapshot = (snapshots: readonly AccountSnapshot[]): AccountSnapshot | null =>
  snapshots.reduce<AccountSnapshot | null>(
    (latest, snapshot) =>
      latest == null || snapshot.importedAt > latest.importedAt ? snapshot : latest,
    null,
  );

type SingleState = 'idle' | 'running' | 'degraded' | 'error';
type SingleRestState = Exclude<SingleState, 'running'>;

const openRunPanel = (kind: CaptureRunKind): void => {
  openRowPanel(kind === 'live' ? 'live' : 'single');
};

function syncRunWithShell(
  next: CollectorState | null,
  observedAt: number,
  keepRunning: boolean,
): void {
  const result = reconcileCaptureRunWithCollector(next, { observedAt, keepRunning });
  if (result === 'adopted') {
    const current = readCaptureRun();
    if (current) openRunPanel(current.kind);
    return;
  }
  if (result !== 'cleared') return;
  const row = readProfilePanels().row;
  if (row === 'live') openRowPanel('summary');
  else if (row === 'single') openRowPanel('history');
}

/**
 * 首页中段 · 数据采集独立卡（2026-12-31 精简去重）：
 * - 专注单次采集 + 战斗/跑图持续采集切换 + 附近雷达/历史入口 + 卡下就地展开面板与壳状态对账；
 * - 精灵/蛋仓/集市等实时状态摘要已并入下方「核心常用」图标卡片，避免首页入口重复。
 */
export function HomeStatusWidget({ ctx }: SectionProps) {
  const panels = useProfilePanels();
  const row = panels.row;
  const history = useCaptureHistory();
  const flow = useAutoImport();
  const focus = useCaptureFocus();
  const stats = useNearbyCardStats();
  const run = useCaptureRun();
  const liveRunning = run?.kind === 'live';
  const singleRunning = run?.kind === 'single';

  const [singleRest, setSingleRest] = useState<SingleRestState>('idle');
  const single: SingleState = singleRunning ? 'running' : singleRest;
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const sawFlowRun = useRef(false);
  const handledRequest = useRef(0);
  const degradedTimer = useRef<number | null>(null);
  const startingRef = useRef(false);
  const flowBusy = ['stopping', 'importing', 'syncing'].includes(flow.stage);
  const flowBusyRef = useRef(flowBusy);
  flowBusyRef.current = flowBusy;

  const state = useCollectorState(single === 'running' || liveRunning);
  const hasBridge = typeof window !== 'undefined' && window.RocoCapture != null;
  const latest = history[0] ?? null;
  const snapshot = latestSnapshot(ctx.snapshots);
  const latestOk = latest ? latest.status === 'ok' : false;
  const collectStatus =
    single === 'running'
      ? '采集中'
      : liveRunning
        ? '持续采集中'
        : latestOk || snapshot
          ? '已同步'
          : '待采集';
  const statusChip = collectStatus === '待采集' ? CHIP : CHIP_ON;
  const targets = ctx.todos.nearbyTargets;

  useEffect(() => {
    return () => {
      if (degradedTimer.current != null) window.clearTimeout(degradedTimer.current);
    };
  }, []);

  useEffect(() => {
    const current = readCaptureRun();
    if (current) openRunPanel(current.kind);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let alive = true;
    const check = async () => {
      const observedAt = Date.now();
      let next: CollectorState | null = null;
      try {
        next = await readCollectorState();
      } catch {
        return;
      }
      if (!alive) return;
      syncRunWithShell(next, observedAt, flowBusyRef.current);
    };
    void check();
    const onVisible = () => {
      if (!document.hidden) void check();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, []);

  useEffect(() => {
    if (!state) return;
    syncRunWithShell(state, Date.now(), flowBusyRef.current);
  }, [state]);

  useEffect(() => {
    if (hasBridge) return;
    return () => {
      if (readCaptureRun() != null) endCaptureRun();
    };
  }, [hasBridge]);

  const adoptRunningShell = async (): Promise<boolean> => {
    if (!hasBridge) return false;
    try {
      const current = await readCollectorState();
      if (current && (current.phase === 'capturing' || current.phase === 'starting')) {
        syncRunWithShell(current, Date.now(), flowBusyRef.current);
        return true;
      }
    } catch {
      // 忽略
    }
    return false;
  };

  const startSingle = async () => {
    if (singleRunning || liveRunning || startingRef.current) return;
    startingRef.current = true;
    try {
      setNotice('');
      sawFlowRun.current = false;
      setSingleRest('idle');
      if (hasBridge && (await adoptRunningShell())) return;
      beginCaptureRun('single');
      openRowPanel('single');
      if (!hasBridge) {
        if (degradedTimer.current != null) window.clearTimeout(degradedTimer.current);
        degradedTimer.current = window.setTimeout(() => {
          endCaptureRun();
          setSingleRest('degraded');
        }, 2500);
        return;
      }
      try {
        markCaptureOrigin('profile');
        await startCollectorCapture('full');
      } catch (cause) {
        endCaptureRun();
        setSingleRest('error');
        setNotice(cause instanceof Error ? cause.message : '无法开始采集，请重试');
      }
    } finally {
      startingRef.current = false;
    }
  };

  const startLive = async () => {
    if (singleRunning || liveRunning || startingRef.current) return;
    startingRef.current = true;
    try {
      setNotice('');
      setSavedAt(null);
      if (hasBridge && (await adoptRunningShell())) return;
      beginCaptureRun('live');
      openRowPanel('live');
      markCaptureOrigin('nearby');
      if (!hasBridge) return;
      try {
        await startCollectorCapture('battle');
      } catch (cause) {
        endCaptureRun();
        setNotice(cause instanceof Error ? cause.message : '无法开始采集，请重试');
        openRowPanel('summary');
      }
    } finally {
      startingRef.current = false;
    }
  };

  const stopLive = async () => {
    if (!liveRunning) return;
    endCaptureRun();
    const at = new Date();
    const stamp = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
    openRowPanel('summary');
    if (!hasBridge) {
      setNotice('网页版只查看：本页没有开始真实采集');
      return;
    }
    setSavedAt(stamp);
    try {
      await collectorAction('stopCapture');
    } catch {
      // 忽略
    }
    let sizeMiB: number | null = null;
    try {
      const current = await readCollectorState();
      const file = current?.files[0];
      if (file && Number.isFinite(file.size) && file.size > 0) {
        sizeMiB = Math.round((file.size / (1024 * 1024)) * 10) / 10;
      }
    } catch {
      sizeMiB = null;
    }
    recordCaptureImport({ kind: '持续', status: 'partial', sizeMiB, addedRoles: null });
  };

  const stopSingleManual = async () => {
    endCaptureRun();
    setSingleRest('idle');
    if (!hasBridge) return;
    try {
      await collectorAction('stopCapture');
    } catch {
      // 忽略
    }
    openRowPanel('history');
  };

  useEffect(() => {
    if (panels.collectRequest === 0 || panels.collectRequest === handledRequest.current) return;
    handledRequest.current = panels.collectRequest;
    void startSingle();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panels.collectRequest]);

  useEffect(() => {
    if (single === 'running' && ['stopping', 'importing', 'syncing'].includes(flow.stage)) {
      sawFlowRun.current = true;
    }
  }, [flow.stage, single]);

  useEffect(() => {
    if (single !== 'running' || !sawFlowRun.current) return;
    if (flow.stage === 'done') {
      endCaptureRun();
      setSingleRest('idle');
      setSavedAt(
        `${String(new Date().getHours()).padStart(2, '0')}:${String(new Date().getMinutes()).padStart(2, '0')}`,
      );
      openRowPanel('history');
    } else if (flow.stage === 'failed') {
      endCaptureRun();
      setSingleRest('error');
      setNotice(flow.completionError ?? '导入没有完成，到采集历史里重新导入');
    }
  }, [flow.stage, flow.completionError, single]);

  const lastStamp = latest
    ? formatCaptureStamp(latest.at)
    : snapshot && Number.isFinite(Date.parse(snapshot.importedAt))
      ? formatCaptureStamp(snapshot.importedAt)
      : null;

  return (
    <section
      data-section="status-widget"
      data-testid="home-status-widget"
      className="flex flex-col"
    >
      {/* 数据采集卡（单次采集 + 战斗/跑图持续采集 + 附近雷达/历史入口） */}
      <div>
        <div
          data-kit="card"
          data-testid="profile-collect-card"
          data-tour="profile-collect-card"
          className="rounded-card border border-line bg-surface p-s3 shadow-card"
        >
          {/* 顶行：标题 + 采集状态 + 历史与附近雷达快捷链接 */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="truncate text-body font-semibold text-ink-strong">数据采集</span>
              <span data-testid="profile-collect-status" className={statusChip}>
                {collectStatus}
              </span>
              {lastStamp ? (
                <span className="hidden truncate text-caption text-ink-muted sm:inline">
                  {lastStamp}
                </span>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                data-testid="profile-collect-history"
                aria-expanded={row === 'history'}
                onClick={() => toggleRowPanel('history')}
                className="inline-flex min-h-6 items-center rounded-sm text-caption text-ink-muted transition-colors active:bg-surface-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                历史 {history.length} ›
              </button>
              <button
                type="button"
                data-testid="profile-nearby-more"
                data-tour="profile-nearby-card"
                onClick={ctx.onGoNearby}
                className="inline-flex min-h-6 items-center rounded-sm text-caption font-medium text-accent-strong transition-colors active:bg-surface-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                附近雷达 ›
              </button>
            </div>
          </div>

          {/* 采集操作条：单次采集 + 战斗/跑图切换 + 持续采集 */}
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <span
              data-testid="profile-collect-single"
              className="min-w-0 flex-1"
              onClick={() => void startSingle()}
            >
              <button
                type="button"
                data-testid="profile-entry-collect"
                disabled={single === 'running'}
                aria-expanded={row === 'single'}
                onClick={(event) => {
                  event.stopPropagation();
                  void startSingle();
                }}
                className={`${BTN_PRIMARY} w-full`}
              >
                {single === 'running' ? '采集中…' : '单次采集'}
              </button>
            </span>

            <div
              className="flex shrink-0 items-center gap-0.5 rounded-full bg-surface-sunken p-0.5"
              role="group"
              aria-label="持续采集模式"
            >
              <button
                type="button"
                data-testid="profile-nearby-mode-battle"
                aria-pressed={focus === 'battle'}
                onClick={() => setCaptureFocus('battle')}
                className={focus === 'battle' ? SEG_ON : SEG_OFF}
              >
                战斗
              </button>
              <button
                type="button"
                data-testid="profile-nearby-mode-nearby"
                aria-pressed={focus === 'nearby'}
                onClick={() => setCaptureFocus('nearby')}
                className={focus === 'nearby' ? SEG_ON : SEG_OFF}
              >
                跑图
              </button>
            </div>

            <span
              data-testid="profile-collect-live"
              data-tour="profile-collect-live"
              className="min-w-0 flex-1"
              onClick={() => {
                if (liveRunning) void stopLive();
                else void startLive();
              }}
            >
              <button
                type="button"
                data-testid="profile-nearby-live"
                disabled={single === 'running'}
                onClick={(event) => {
                  event.stopPropagation();
                  if (liveRunning) void stopLive();
                  else void startLive();
                }}
                className={`${liveRunning ? BTN_WARN : BTN_PRIMARY} w-full`}
              >
                {liveRunning ? '停止' : '持续采集'}
              </button>
            </span>
          </div>

          {/* 附近活跃提示（仅当检测到附近精灵或有蹲守目标时显示一行极简摘要） */}
          {stats.pets > 0 || stats.rare > 0 || targets > 0 ? (
            <div className="mt-2 flex items-center justify-between gap-2 border-t border-line-soft pt-1.5 text-caption text-ink-muted">
              <span className="truncate">
                附近 {focus === 'battle' ? (stats.hit ? 1 : 0) : stats.pets} 只 · 稀有 {stats.rare} · 目标 {targets}
              </span>
              <button
                type="button"
                onClick={() => toggleRowPanel('summary')}
                className="shrink-0 text-ink-soft active:text-accent-strong"
              >
                筛选摘要 ›
              </button>
            </div>
          ) : null}
        </div>

        {notice ? (
          <p className="mt-s1 text-caption leading-relaxed text-warn" data-testid="profile-collect-notice">
            {notice}
          </p>
        ) : null}

        {row ? (
          <div data-testid="profile-collect-inline-panel" data-panel={row} className="mt-2.5">
            {row === 'history' ? (
              <CaptureHistoryPanel
                entries={history}
                snapshot={snapshot}
                onDelete={removeCaptureHistory}
                onCollapse={closeRowPanel}
                onReimport={() => openRowPanel('single')}
                onGoDashboard={ctx.onGoDashboard}
              />
            ) : null}

            {row === 'summary' ? (
              <>
                {savedAt && !liveRunning ? (
                  <div
                    className="mb-s1 flex items-center gap-s1 text-meta font-semibold text-accent-strong"
                    data-testid="profile-live-saved"
                  >
                    ✓ 上一次已保存 · {savedAt}
                  </div>
                ) : null}
                <NearbyFilterSummary targets={targets} onGoNearby={ctx.onGoNearby} onCollapse={closeRowPanel} />
              </>
            ) : null}

            {row === 'single' ? (
              <div data-testid="profile-collect" className={CARD_PANEL}>
                <SingleCapturePanel
                  ctx={ctx}
                  state={state}
                  flow={flow}
                  degraded={!hasBridge && single !== 'running'}
                  onReady={(session) => {
                    requestAutoImport(session);
                  }}
                  onCollapse={closeRowPanel}
                  onStop={
                    single === 'running' || isDesktopShell()
                      ? () => void stopSingleManual()
                      : undefined
                  }
                  stopLabel={isDesktopShell() ? '停止并保存' : '停止采集'}
                />
              </div>
            ) : null}

            {row === 'live' ? (
              <div className={CARD_PANEL}>
                <LiveCapturePanel
                  mode={focus}
                  state={state}
                  degraded={!hasBridge}
                  onStop={() => void stopLive()}
                  onCollapse={closeRowPanel}
                />
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}
