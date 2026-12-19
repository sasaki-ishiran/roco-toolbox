import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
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
  captureResultText,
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

/**
 * 采集 / 附近（2026-11-29 Phase 1.5 第三轮，按原型 v2 逐条复刻）。
 *
 * 一行两个组件卡（`.pair`，10px 间距，等高、底部按钮同一水平线），两张卡常驻：
 * - 采集卡：「采集」+ 状态 chip + 上次 / 最近结果 + 「历史 N 条 ›」+「单次采集」；
 * - 附近卡：「附近精灵」+「完整列表 ›」+ 大数字 + 稀有/目标 + 战斗/跑图分段 +「持续采集」。
 *
 * 点卡片正文在两张卡**下方整宽**展开（同一位置、互斥）：
 * 历史列表 / 附近筛选摘要；点「单次采集」→ 就地展开进度面板（不跳页）；
 * 点「持续采集」→ 就地展开实时面板并开始采集；再点按钮 = 停止并保存。
 * 没有采集桥（网页版）时按钮不跳页，展开区写清「网页版只查看」。
 */

const CARD =
  'h-full min-h-[104px] cursor-pointer text-left transition-colors active:bg-surface-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';
const CHIP = 'inline-flex min-h-5 shrink-0 items-center rounded-chip border border-line bg-surface px-1.5 text-caption font-semibold text-ink-muted';
const CHIP_ON = 'inline-flex min-h-5 shrink-0 items-center rounded-chip border border-accent-line bg-accent-soft px-1.5 text-caption font-semibold text-accent-strong';
// 2026-12-16：单次 / 持续采集按钮高度恢复原值（min-h-8 = 32px），撤销 12-14 的 44px 触区增高
const BTN_WIDE =
  'inline-flex min-h-8 w-full items-center justify-center rounded-tile border border-accent-line bg-surface px-s2 text-meta font-semibold text-accent-strong transition-colors active:bg-surface-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60';
const BTN_WARN =
  'inline-flex min-h-8 w-full items-center justify-center rounded-tile border border-warn-line bg-warn-soft px-s2 text-meta font-semibold text-warn transition-colors active:bg-warn-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-warn';
const CARD_PANEL = 'mt-2.5 rounded-card border border-line bg-surface p-s3 shadow-card';
// 2026-12-18 视觉基准 v3：战斗 / 跑图小分段保持 py-1 与字号，只补 min-h-6 让触区 ≥24px（不回到 44px）
const SEG_BASE = 'flex-1 min-h-6 rounded-sm py-1 text-caption transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';
const SEG_ON = `${SEG_BASE} bg-surface font-semibold text-accent-strong shadow-card`;
const SEG_OFF = `${SEG_BASE} text-ink-muted`;

const stampOf = (value: string): string => {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return '时间未知';
  return formatCaptureStamp(value);
};

const latestSnapshot = (snapshots: readonly AccountSnapshot[]): AccountSnapshot | null =>
  snapshots.reduce<AccountSnapshot | null>(
    (latest, snapshot) =>
      latest == null || snapshot.importedAt > latest.importedAt ? snapshot : latest,
    null,
  );

/** 整卡可点时补键盘：只认落在卡片本身上的 Enter / 空格（内部按钮自己处理）。 */
const activateOnKey = (action: () => void) => (event: KeyboardEvent<HTMLDivElement>) => {
  if (event.target !== event.currentTarget) return;
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  action();
};

type SingleState = 'idle' | 'running' | 'degraded' | 'error';
/** 单次采集在跑以外的本地状态（在跑与否以模块级运行态为准，见 liveCaptureStore）。 */
type SingleRestState = Exclude<SingleState, 'running'>;

/** 恢复运行态时把展开区摆回对应进度面板（互动面板互斥，只能开一块）。 */
const openRunPanel = (kind: CaptureRunKind): void => {
  openRowPanel(kind === 'live' ? 'live' : 'single');
};

/**
 * 与真实采集状态对账（挂载 / 轮询 / 回到前台）。
 *
 * - 壳在采而网页没记 → 认领回运行态并恢复进度面板（清缓存 / 热重启后不会「点持续采集 → 采集正在进行中」）；
 * - 壳已停而网页还记着 → 清掉运行态并把进度面板换成结果（避免「壳已停、网页还显示停止」）。
 * 读不到壳状态（网页版 / 临时读失败）时不动，交给组件自己的「只查看」假状态。
 */
function syncRunWithShell(next: CollectorState | null, observedAt: number, keepRunning: boolean): void {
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

export function CollectNearbySection({ ctx }: SectionProps) {
  const panels = useProfilePanels();
  const row = panels.row;
  const history = useCaptureHistory();
  const flow = useAutoImport();
  const focus = useCaptureFocus();
  const stats = useNearbyCardStats();
  /** 采集运行态：模块级 + localStorage，切页 / 刷新都还认得（R7，2026-11-29）。 */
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
  /** 开始动作重入锁：先问壳状态的 await 期间按钮还能再点，不能连发两次开始。 */
  const startingRef = useRef(false);
  /** 自动停止 / 导入流程还在跑：壳暂时离开 capturing 也要保留运行态，等流程收尾。 */
  const flowBusy = ['stopping', 'importing', 'syncing'].includes(flow.stage);
  const flowBusyRef = useRef(flowBusy);
  flowBusyRef.current = flowBusy;

  const state = useCollectorState(single === 'running' || liveRunning);
  const hasBridge = typeof window !== 'undefined' && window.RocoCapture != null;
  const latest = history[0] ?? null;
  const snapshot = latestSnapshot(ctx.snapshots);
  const latestOk = latest ? latest.status === 'ok' : false;
  const collectStatus = single === 'running' ? '采集中' : latestOk ? '已导入' : '已停止';
  const statusChip = collectStatus === '已停止' ? CHIP : CHIP_ON;

  const lastText = latest
    ? `上次 ${formatCaptureStamp(latest.at)}`
    : snapshot
      ? `上次 ${stampOf(snapshot.importedAt)}`
      : '上次 暂无';
  const resultText = latest ? captureResultText(latest) : '暂无采集记录';

  const targets = ctx.todos.nearbyTargets;
  const nearbyCount = focus === 'battle' ? (stats.hit ? 1 : 0) : stats.pets;

  useEffect(() => {
    // 切走采集 / 附近展开区时清掉「网页版只查看」的临时计时
    return () => {
      if (degradedTimer.current != null) window.clearTimeout(degradedTimer.current);
    };
  }, []);

  // 回到页面：运行态还在就把对应进度面板摆回来（离开前被 resetProfilePanels 收起了）
  useEffect(() => {
    const current = readCaptureRun();
    if (current) openRunPanel(current.kind);
    // 只在挂载时决定一次：之后用户自己收起 / 切面板不被抢
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 挂载 / 回到前台读一次真实采集状态对账：清缓存、热重启后两边状态不会对不上
  useEffect(() => {
    let alive = true;
    const check = async () => {
      const observedAt = Date.now();
      let next: CollectorState | null = null;
      try {
        next = await readCollectorState();
      } catch {
        return; // 读失败不动：临时错误不能画成「采集失败」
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

  // 轮询到的每一步也顺手对账：壳停了（自动停止 / 附近页停的）网页这边立刻跟上
  useEffect(() => {
    if (!state) return;
    syncRunWithShell(state, Date.now(), flowBusyRef.current);
  }, [state]);

  // 网页版只查看：没有真实采集，那份「假运行态」不该跟着用户离开页面（切页回来还在「停止」）
  useEffect(() => {
    if (hasBridge) return;
    return () => {
      if (readCaptureRun() != null) endCaptureRun();
    };
  }, [hasBridge]);

  /**
   * 开始前先问一次壳：已经在采就直接认领回运行态，不再发一次开始。
   * 这是「采集正在进行中」这类壳报错的最后一道保险（网页这边刚挂载、还没读到状态时点得太快）。
   */
  const adoptRunningShell = async (): Promise<boolean> => {
    if (!hasBridge) return false;
    try {
      const current = await readCollectorState();
      if (current && (current.phase === 'capturing' || current.phase === 'starting')) {
        syncRunWithShell(current, Date.now(), flowBusyRef.current);
        return true;
      }
    } catch {
      // 读不到就按原来的开始流程走：startCapture 自己会报错
    }
    return false;
  };

  /** 原型 startSingle：按钮变「采集中…」禁用 + chip 采集中 + 卡下进度面板，不跳页。 */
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
        // 网页版只查看：先把原型进度结构画出来，再落到「只查看」说明，不假装真的在采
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

  /** 原型 startLive：按钮变「停止」+ 卡下实时面板，不跳详情页。 */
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

  /** 再点「停止」= 停止并保存：写一条 `持续 · 大小 MiB` 历史，回到筛选摘要。 */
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
      // 停止失败不吞：下面照样把已知大小写进历史，状态由采集桥下一次轮询纠正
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

  /** 桌面版不会自动停止：手动「停止并保存」后直接回到历史列表。 */
  const stopSingleManual = async () => {
    endCaptureRun();
    setSingleRest('idle');
    if (!hasBridge) return;
    try {
      await collectorAction('stopCapture');
    } catch {
      // 忽略：文件仍留在本机，历史列表可继续操作
    }
    openRowPanel('history');
  };

  // 身份卡采集引导里的「开始采集」：递增请求号 → 这里开始单次采集
  useEffect(() => {
    if (panels.collectRequest === 0 || panels.collectRequest === handledRequest.current) return;
    handledRequest.current = panels.collectRequest;
    void startSingle();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panels.collectRequest]);

  // 自动停止 / 保存 / 导入流程走完：chip 回「已导入」，展开区回到历史列表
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

  const toggleCollectCard = () =>
    singleRunning ? openRowPanel('single') : toggleRowPanel('history');
  const toggleNearbyCard = () =>
    liveRunning ? openRowPanel('live') : toggleRowPanel('summary');

  return (
    <div data-section="collect-nearby">
      <div className="grid grid-cols-2 items-stretch gap-2.5">
        <div
          role="button"
          tabIndex={0}
          aria-label="采集"
          aria-expanded={row === 'history' || row === 'single'}
          data-testid="profile-collect-card"
          data-tour="profile-collect-card"
          onClick={toggleCollectCard}
          onKeyDown={activateOnKey(toggleCollectCard)}
          className={`${CARD} rounded-card border border-line bg-surface p-s3 shadow-card`}
        >
          <div className="flex h-full flex-col">
            <div className="flex items-center gap-s1">
              <span className="min-w-0 flex-1 truncate text-body font-semibold text-ink-strong">采集</span>
              <span data-testid="profile-collect-status" className={statusChip}>
                {collectStatus}
              </span>
            </div>
            <p className="mt-s1 truncate text-meta text-ink-muted" data-testid="profile-collect-last">
              {lastText}
            </p>
            <p
              className="mt-0.5 truncate text-meta text-ink-muted"
              title={resultText}
              data-testid="profile-collect-result"
            >
              {resultText}
            </p>
            <button
              type="button"
              data-testid="profile-collect-history"
              aria-expanded={row === 'history'}
              onClick={(event) => {
                event.stopPropagation();
                toggleRowPanel('history');
              }}
              className="mt-s1 inline-flex min-h-6 items-center self-start rounded-sm text-meta text-ink-soft transition-colors active:bg-surface-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              历史 {history.length} 条 ›
            </button>
            <div className="mt-auto pt-s2">
              <span
                data-testid="profile-collect-single"
                className="block"
                onClick={(event) => {
                  event.stopPropagation();
                  void startSingle();
                }}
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
                  className={`${BTN_WIDE} ${single === 'running' ? 'opacity-60' : ''}`}
                >
                  {single === 'running' ? '采集中…' : '单次采集'}
                </button>
              </span>
            </div>
          </div>
        </div>

        <div
          role="button"
          tabIndex={0}
          aria-label="附近精灵"
          aria-expanded={row === 'summary' || row === 'live'}
          data-testid="profile-nearby-card"
          data-tour="profile-nearby-card"
          onClick={toggleNearbyCard}
          onKeyDown={activateOnKey(toggleNearbyCard)}
          className={`${CARD} rounded-card border border-line bg-surface p-s3 shadow-card`}
        >
          <div className="flex h-full flex-col">
            <div className="flex items-center gap-s1">
              <span className="min-w-0 flex-1 truncate text-body font-semibold text-ink-strong">附近精灵</span>
              <button
                type="button"
                data-testid="profile-nearby-more"
                onClick={(event) => {
                  event.stopPropagation();
                  ctx.onGoNearby();
                }}
                className="inline-flex min-h-6 shrink-0 items-center rounded-sm text-caption font-normal text-ink-muted transition-colors active:bg-surface-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                完整列表 ›
              </button>
            </div>
            <p className="mt-s1 flex items-baseline gap-0.5 text-hero font-bold leading-none text-ink-strong">
              <span data-testid="profile-nearby-count">{nearbyCount}</span>
              <small className="text-meta font-normal text-ink-muted">只</small>
            </p>
            <p className="mt-0.5 truncate text-meta text-ink-muted" data-testid="profile-nearby-meta">
              稀有 {stats.rare} · 目标 {targets} 只
            </p>
            <div className="mt-auto pt-s2">
              <div className="flex gap-0.5 rounded-tile bg-surface-sunken p-0.5" role="group" aria-label="看哪类">
                <button
                  type="button"
                  data-testid="profile-nearby-mode-battle"
                  aria-pressed={focus === 'battle'}
                  onClick={(event) => {
                    event.stopPropagation();
                    setCaptureFocus('battle');
                  }}
                  className={focus === 'battle' ? SEG_ON : SEG_OFF}
                >
                  战斗
                </button>
                <button
                  type="button"
                  data-testid="profile-nearby-mode-nearby"
                  aria-pressed={focus === 'nearby'}
                  onClick={(event) => {
                    event.stopPropagation();
                    setCaptureFocus('nearby');
                  }}
                  className={focus === 'nearby' ? SEG_ON : SEG_OFF}
                >
                  跑图
                </button>
              </div>
              <span
                data-testid="profile-collect-live"
                data-tour="profile-collect-live"
                className="mt-1.5 block"
                onClick={(event) => {
                  event.stopPropagation();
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
                  className={`${liveRunning ? BTN_WARN : BTN_WIDE} ${single === 'running' ? 'opacity-60' : ''}`}
                >
                  {liveRunning ? '停止' : '持续采集'}
                </button>
              </span>
            </div>
          </div>
        </div>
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
                // 单次采集运行中（手机 / 安卓壳 / 网页 / 桌面）都给手动停止出口；
                // 桌面壳保留原行为（面板打开时就有停止按钮，文案仍是「停止并保存」）。
                onStop={single === 'running' || isDesktopShell() ? () => void stopSingleManual() : undefined}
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
  );
}
