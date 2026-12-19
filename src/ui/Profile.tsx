import type { NavigationIntent, ProfileSection } from './navigation';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { appUpdateSnapshot, checkAppUpdate, hasAppUpdateShell, installAppUpdateBridge, seedAppUpdate, subscribeAppUpdate } from '../collector/appUpdate';
import { readAccountId, subscribeSession } from '../api/session';
import { AccountPanel } from './AccountPanel';
import { useAccountName } from './accountMe';
import { collectAvatarCandidates } from './avatarCandidates';
import { Nearby } from './Nearby';
import { NearbyErrorBoundary } from './NearbyErrorBoundary';
import { ProfileAvatarPicker } from './ProfileAvatarPicker';
import { ProfileHome } from './profile/ProfileHome';
import { PointsDetail } from './profile/points/PointsDetail';
import { useProfileTodos } from './profile/useProfileTodos';
import { pricedEggIdsOf } from './market/tradable';
import { marketStore } from './market/marketStore';
import type { ProfilePageContext } from './profile/types';
import { useProfileAvatar } from './useProfileAvatar';
import { ModalSurface } from './primitives/ModalSurface';
import { ServerAddressPanel, serverBridge } from './ServerAddressPanel';
import { serverEnvOf } from './serverEnv';
import { StateNotice } from './primitives/StateNotice';
import { setSyncConflict, useSyncFeedback } from './syncNoticeStore';
import { useSnapshots } from './useSnapshots';
import { isEavonOffline } from '../shared/eavonOffline';

export type ProfileDataView = 'import' | 'nearby';

export interface ProfileProps {
  section: ProfileSection;
  onNavigate: (intent: NavigationIntent) => void;
  /** 重播「先导入一次」的首启引导（入门卡上的「教程」按钮） */
  onStartTour?: () => void;
  /** 「游戏数据」里的二级视图：导入 / 附近（附近不再是独立页签，2026-11-21） */
  dataView?: ProfileDataView;
}

/** 内测入口：2 秒内连点版本号 5 次，打开「服务器地址」面板（不自动切站） */
const VERSION_TAPS = 5;
const TAP_WINDOW_MS = 2000;

/**
 * 「我的」。
 *
 * 2026-11-28 重排（RUI-01/03/04/05）：首页不再是一个大组件，而是由
 * `src/ui/profile/recipes.ts` 的配方决定放哪些区块；二级分区（小组 / 身份 / 游戏数据）
 * 仍是本文件里的子视图。
 * 2026-11-29 我的页 Phase 1：首屏换成卡片版（身份 → 蛋仓/小组 → 采集/附近 → 设置），
 * 采集历史与附近筛选摘要在卡片下展开。
 * 2026-11-29 Phase 1.5：按确认原型 v2 收敛——旧「本机采集 / 私有同步」两块从页面移除，
 * 同步进身份卡、采集进采集卡；无数据也常驻卡片；页面底色 / 卡片规格对齐原型。
 * 2026-12-08 S35：小组下线——「我的 · 小组」二级分区整页删除，`ProfileSection` 不再有 groups。
 */
export function Profile({
  section,
  onNavigate,
  onStartTour,
  dataView = 'import',
}: ProfileProps) {
  // 离线自持包没有登录 / 身份 / 积分：任何非 data 分区都按「我的 · 数据」渲染（ProfileHome / Nearby），
  // 不渲染身份卡 / AccountPanel / 积分明细，也不打开「我的身份」「我的积分」弹窗。
  const localOnly = isEavonOffline();
  const activeSection: ProfileSection = localOnly ? 'data' : section;
  // 导入后的自动上传冲突仍以 syncNoticeStore 为准，交给 AccountPanel 二选一
  const { conflict: autoConflict } = useSyncFeedback();
  // 入门卡只在「本机还没有任何导入数据」时出现：导入过一次就不再打扰（2026-11-01）
  const { snapshots, loaded } = useSnapshots();
  // 登录态（本机模式 / 已登录）：概览卡与蛋仓入口都要用；只读，不在这里做登录
  const accountId = useSyncExternalStore(subscribeSession, readAccountId, () => null);
  // 用户名：与账号面板共用一份 /api/me 缓存（2026-11-28 RUI P1-02），读不到就退回「已登录」
  const accountName = useAccountName(accountId);
  // 头像（2026-11-28）：A 图鉴精灵 + 云端；点头像直接换
  const avatarState = useProfileAvatar(accountId);
  const avatarCandidates = useMemo(() => collectAvatarCandidates(snapshots), [snapshots]);
  // 在售价唯一口径：本机市场价 + 蛋仓快照（与集市「我的货架」入口共用，2026-12-07 标注 3/5）
  const market = marketStore.use();
  const pricedEggIds = useMemo(() => pricedEggIdsOf(market.prices), [market.prices]);
  // 首屏待办数字（2026-11-28 用户口径：待认领 / 待确认 / 附近目标；收集进度归看板）
  const todos = useProfileTodos(accountId, pricedEggIds);
  const [avatarPickerOpen, setAvatarPickerOpen] = useState(false);
  useEffect(() => {
    if (!accountId) setAvatarPickerOpen(false);
  }, [accountId]);
  // 更新入口（1.3.6）：壳负责检查 / 下载 / 安装，这里只显示状态与触发
  const update = useSyncExternalStore(subscribeAppUpdate, appUpdateSnapshot);
  const [updateSupported] = useState(hasAppUpdateShell);
  useEffect(() => {
    installAppUpdateBridge();
    seedAppUpdate();
  }, []);
  // 「服务器地址」只在内测壳里存在：浏览器没有 RocoServer，连点也不会开
  const [serverPanelOpen, setServerPanelOpen] = useState(false);
  // 2026-12-08 标注：我的积分 / 我的身份 改成悬浮窗，不再切二级页
  const [pointsOpen, setPointsOpen] = useState(false);
  const [identityOpen, setIdentityOpen] = useState(false);
  const versionTaps = useRef<number[]>([]);
  /**
   * 采集入口（头像弹层的「去导入」等）：递增请求号，采集卡收到就展开本机采集面板。
   * 2026-11-29 Phase 1.5：页面上不再有独立的「本机采集」区块可滚，采集能力收进采集卡。
   */
  const [collectorRequest, setCollectorRequest] = useState(0);
  const openCollector = () => setCollectorRequest((count) => count + 1);
  /** 换头像：未登录只提示，不给弹层入口（2026-11-28） */
  const openAvatarPicker = () => {
    // 离线自持包没有头像云端 / 登录，头像点击本就已禁用：这里直接不开弹层、也不提示登录
    if (localOnly) return;
    if (!accountId) {
      avatarState.showNotice('登录后才能设置头像');
      return;
    }
    setAvatarPickerOpen(true);
  };
  const closeAvatarPicker = () => setAvatarPickerOpen(false);
  const goImportFromAvatar = () => {
    setAvatarPickerOpen(false);
    openCollector();
  };
  // 2026-11-29 Phase 1.5：同步能力按原型回到身份卡（`同步` → 卡下展开账号面板的「立即同步」），
  // 不再有独立的「私有同步」卡；对应账号面板在本页身份分区里仍可直达。

  const onVersionTap = () => {
    // 浏览器没有壳：没有服务器地址面板可开
    if (!serverBridge()) return;
    const now = Date.now();
    versionTaps.current = [...versionTaps.current, now].filter((at) => now - at < TAP_WINDOW_MS);
    if (versionTaps.current.length < VERSION_TAPS) return;
    versionTaps.current = [];
    // 只打开面板，不自动探活 / 不自动切站：切站由用户在面板里点按钮或保存触发（2026-12-07）
    setServerPanelOpen(true);
  };

  const env = serverEnvOf(typeof window === 'undefined' ? '' : window.location.hostname);
  const envMeta = {
    test: { label: '内测', cls: 'border-orange-200 bg-orange-50 text-orange-600' },
    prod: { label: '正式', cls: 'border-slate-200 bg-slate-100 text-slate-500' },
    // 2026-12-14 设计检查：sky-600 配 sky-50 仅 3.84:1，改语义 info（sky-700）
    custom: { label: '自定义', cls: 'border-sky-200 bg-sky-50 text-info' },
  }[env];
  // 环境角标不再单独占右上角（2026-11-21）：跟着版本信息走——有更新入口时在「检查更新」卡里，
  // 浏览器（没有壳）挂在底部版本号行上，两处只出现一份。
  const envBadge = (
    <span
      data-testid="env-badge"
      data-env={env}
      className={`shrink-0 rounded-full border px-2 py-0.5 text-meta font-semibold tracking-wide ${envMeta.cls}`}
    >
      {envMeta.label}
    </span>
  );

  const goSection = (next: ProfileSection) => onNavigate({ type: 'open-profile', section: next });
  const backToProfile = () => goSection('data');
  /** 首页区块共享的只读数据 + 回调（区块之间不互相 import）。 */
  const pageCtx: ProfilePageContext = {
    loaded,
    snapshots,
    accountId,
    accountName,
    avatar: avatarState.avatar,
    avatarNotice: avatarState.notice,
    todos,
    onOpenAvatar: openAvatarPicker,
    collectorRequest,
    onGoEggStock: () => onNavigate({ type: 'open-egg-stock' }),
    onGoPoints: () => setPointsOpen(true),
    onGoShelf: () => onNavigate({ type: 'open-market', view: 'mine' }),
    onGoOrders: () => onNavigate({ type: 'open-market', view: 'orders' }),
    onGoIdentity: localOnly ? () => undefined : () => setIdentityOpen(true),
    onGoNearby: () => onNavigate({ type: 'tab', page: 'nearby' }),
    // 采集历史（2026-11-29 我的页 Phase 1）：看看板真跳；「重新导入」在本页就地打开采集面板
    onGoDashboard: () => onNavigate({ type: 'tab', page: 'dashboard' }),
    onStartTour,
    autoConflict,
    onAutoConflictHandled: () => setSyncConflict(null),
  };
  /** 二级分区（小组 / 我的身份）左上角的返回行；就是回到「我的」首页（数据视图）。 */
  const backRow = (
    <button
      type="button"
      onClick={backToProfile}
      data-testid="profile-section-data"
      className="flex min-h-[44px] w-full items-center gap-1 px-1 text-left text-body font-medium text-emerald-700 transition-colors active:bg-surface-sunken"
    >
      ‹ 返回我的
    </button>
  );

  return (
    // 原型页面壳（2026-11-29 第三轮用户要求全站白底）：背景 #ffffff、左右 16px /
    // 上 12px / 下 20px、区块间距 10px（`gap-2.5`）
    <main
      className="mx-auto min-h-dvh max-w-md space-y-2.5 bg-surface px-4 pb-5 pt-3"
      data-testid="profile-page"
    >
      {/* 切 section 的淡入（2026-11-28 FX1 ④）：120ms 只做透明度，不做位移——位移会和滚动打架。
          key 跟着 section 换，等于换一个容器让动画重播；容器本身沿用原来的 space-y-3，不改版式。 */}
      <div key={activeSection} data-testid="profile-section-fade" className="profile-section-fade space-y-2.5">
      {activeSection === 'data' && dataView === 'nearby' ? (
        <>
          {backRow}
          <NearbyErrorBoundary>
            <Nearby embedded onNavigate={onNavigate} />
          </NearbyErrorBoundary>
        </>
      ) : null}

      {activeSection === 'data' && dataView === 'import' ? <ProfileHome ctx={pageCtx} /> : null}

      {activeSection === 'points' ? <PointsDetail accountId={accountId} onBack={backToProfile} /> : null}

      {activeSection === 'identity' ? (
        <>
          {backRow}
          <StateNotice
            kind="unknown"
            title="我的身份"
            description="用来跨设备同步同一份数据。游戏账号（UID）是游戏里的角色，在「游戏数据」里单独管理。"
            testId="profile-identity-intro"
          />
          <AccountPanel
            section="identity"
            autoConflict={autoConflict}
            onAutoConflictHandled={() => setSyncConflict(null)}
          />
        </>
      ) : null}
      </div>

      {/* 更新入口只属于「我的」主页（data / import）；积分明细等二级页不渲染（2026-12-07 标注 1）。 */}
      {updateSupported && activeSection === 'data' && dataView === 'import' ? (
        <section className="flex items-center justify-between gap-2 rounded-2xl bg-white p-4 shadow-sm" data-testid="app-update-card">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <p className="text-body font-semibold text-slate-800">检查更新</p>
              {envBadge}
            </div>
            <p className="text-xs text-slate-500">当前版本 {update.current || '—'}</p>
            {update.state === 'available' ? (
              <p className="text-xs text-emerald-700">发现新版本 {update.latest}</p>
            ) : update.state === 'latest' ? (
              <p className="text-xs text-slate-400">已是最新版本</p>
            ) : update.state === 'failed' ? (
              <p className="text-xs text-rose-600">{update.message ?? '检查失败，请稍后重试'}</p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => { checkAppUpdate(); }}
            disabled={update.state === 'checking'}
            data-testid="app-update-button"
            className="min-h-[28px] shrink-0 rounded-lg border border-slate-200 px-2 text-xs text-slate-600 transition-colors active:bg-surface-sunken disabled:text-slate-300"
          >
            {update.state === 'available' ? '更新' : update.state === 'checking' ? '检查中' : '检查'}
          </button>
        </section>
      ) : null}

      {/* 构建时间（原顶栏版本标记）：排障时确认「拿到的是不是最新一版」。
          原型 `version` 是一行居中事实：`版本 … · 自定义`，环境角标跟在同一行。 */}
      <div
        className="flex flex-wrap items-center justify-center gap-1 rounded-tile px-s3 pt-1 transition-colors active:bg-surface-sunken"
        data-testid="app-version"
        onClick={onVersionTap}
      >
        {/* 2026-12-14 设计检查：版本号 / 分隔符原 ink-faint 对比 2.56:1 */}
        <span className="text-caption text-ink-muted">版本 {__APP_BUILD__}</span>
        {updateSupported ? null : (
          <>
            <span aria-hidden className="text-caption text-ink-muted">
              ·
            </span>
            {envBadge}
          </>
        )}
      </div>

      {activeSection === 'data' && dataView === 'import' && !localOnly ? (
        <ProfileAvatarPicker
          open={avatarPickerOpen}
          current={avatarState.avatar}
          candidates={avatarCandidates}
          displayName={accountName || '已登录'}
          colorSeed={accountId ? accountName || accountId : null}
          busy={avatarState.busy}
          onPick={(next) => {
            setAvatarPickerOpen(false);
            void avatarState.choose(next);
          }}
          onClose={closeAvatarPicker}
          onGoImport={goImportFromAvatar}
        />
      ) : null}

      {serverPanelOpen ? (
        <ServerAddressPanel onClose={() => setServerPanelOpen(false)} />
      ) : null}

      {identityOpen && !localOnly ? (
        <ModalSurface open title="我的身份" onClose={() => setIdentityOpen(false)} size="md">
          <div className="p-3">
            <AccountPanel
              section="identity"
              autoConflict={autoConflict}
              onAutoConflictHandled={() => setSyncConflict(null)}
            />
          </div>
        </ModalSurface>
      ) : null}

      {pointsOpen && !localOnly ? (
        <ModalSurface open title="我的积分" onClose={() => setPointsOpen(false)} size="lg">
          <div className="p-3">
            <PointsDetail accountId={accountId} />
          </div>
        </ModalSurface>
      ) : null}

    </main>
  );
}
