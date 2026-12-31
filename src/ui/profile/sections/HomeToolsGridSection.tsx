import { useState, type ReactNode } from 'react';
import { analyticsEnabled, setAnalyticsEnabled, storedApiBase } from '../../../api/analytics';
import { isDiagnosticExportHost, shareLatestCapture } from '../../../collector/diagnosticCaptureExport';
import { SPONSOR_CONFIG, type SponsorChannelId } from '../../../data/sponsorConfig';
import { clearLocalData } from '../../clearLocalData';
import { ImportPanel } from '../../ImportPanel';
import { setNestCardLayout, useNestCardLayout } from '../../nestCardLayoutStore';
import { Button } from '../../primitives/Button';
import { ModalSurface } from '../../primitives/ModalSurface';
import { readPageTurnMode, setPageTurnMode, type PageTurnMode } from '../../scrollPageTurnPreference';
import {
  MATERIALS,
  MOTIONS,
  MOTION_CATEGORIES,
  MOTION_COMPONENTS,
  THEMES,
  effectiveMotion,
  getMaterial,
  getMaterialScope,
  getMotion,
  getMotionComponents,
  getTheme,
  materialScopeLabel,
  materialScopeOptions,
  setMaterial,
  setMotion,
  setMotionComponent,
  setMotionPreset,
  setTheme,
  themeSurface,
  toggleMaterialScope,
  type MaterialId,
  type MaterialScope,
  type MaterialScopeId,
  type MotionComponentId,
  type MotionId,
  type ThemeId,
} from '../../theme/themeStore';
import { useLandscape } from '../../useWideLandscape';
import type { SectionProps } from '../types';
import { ServerAddressEditor } from './ServerAddressEditor';

const NEST_LAYOUT_OPTIONS: ReadonlyArray<{ id: 'flat' | 'stack'; name: string; desc: string }> = [
  { id: 'flat', name: '平铺', desc: '卡片各自独立排列，一屏看到更多' },
  { id: 'stack', name: '堆叠', desc: '滚动时卡片层叠吸附，一次聚焦一张' },
];

const PAGE_TURN_OPTIONS: ReadonlyArray<{ id: PageTurnMode; name: string; desc: string }> = [
  { id: 'scroll', name: '滚动翻页', desc: '左右滑动翻页，整页轻量滑入过渡' },
  { id: 'blinds', name: '百叶切换', desc: '整页快速滑入切换，不逐张翻面' },
  { id: 'off', name: '关闭', desc: '用底部按钮直接翻页，不播翻页效果' },
];

const SVG_CLS = 'size-5';

function AppearanceIcon() {
  return (
    <svg viewBox="0 0 24 24" className={SVG_CLS} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 3.5a8.5 8.5 0 1 0 0 17h1.5a2 2 0 0 0 1.4-3.4 1.6 1.6 0 0 1 1.1-2.7H18a3.5 3.5 0 0 0 3.5-3.5A8.5 8.5 0 0 0 12 3.5Z" />
      <circle cx="8" cy="10" r="1" fill="currentColor" stroke="none" />
      <circle cx="11.5" cy="7.5" r="1" fill="currentColor" stroke="none" />
      <circle cx="15.5" cy="9.5" r="1" fill="currentColor" stroke="none" />
    </svg>
  );
}

function BackupIcon() {
  return (
    <svg viewBox="0 0 24 24" className={SVG_CLS} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <ellipse cx="12" cy="6.5" rx="7" ry="2.8" />
      <path d="M5 6.5v5c0 1.55 3.13 2.8 7 2.8s7-1.25 7-2.8v-5" />
      <path d="M5 11.5v5c0 1.55 3.13 2.8 7 2.8s7-1.25 7-2.8v-5" />
    </svg>
  );
}

function AccountIcon() {
  return (
    <svg viewBox="0 0 24 24" className={SVG_CLS} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <circle cx="12" cy="8.5" r="3.5" />
      <path d="M5.5 19a6.5 6.5 0 0 1 13 0" />
    </svg>
  );
}

function GuideIcon() {
  return (
    <svg viewBox="0 0 24 24" className={SVG_CLS} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M9.8 9.4a2.3 2.3 0 0 1 4.4.8c0 1.4-2.2 1.8-2.2 3.2" />
      <circle cx="12" cy="16.8" r="0.9" fill="currentColor" stroke="none" />
    </svg>
  );
}

function AboutIcon() {
  return (
    <svg viewBox="0 0 24 24" className={SVG_CLS} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v5" />
      <circle cx="12" cy="8" r="0.9" fill="currentColor" stroke="none" />
    </svg>
  );
}

function SponsorIcon() {
  return (
    <svg viewBox="0 0 24 24" className={SVG_CLS} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 19.2s-6.8-4.35-8.4-8.2A4.8 4.8 0 0 1 12 6.6a4.8 4.8 0 0 1 8.4 4.4c-1.6 3.85-8.4 8.2-8.4 8.2Z" />
    </svg>
  );
}

type AppearanceTab = 'theme' | 'material' | 'motion';

function ToolTile({
  testId,
  label,
  icon,
  dot = false,
  onClick,
}: {
  testId: string;
  label: string;
  icon: ReactNode;
  dot?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      disabled={!onClick}
      className="relative flex min-h-[76px] min-w-0 flex-col items-center justify-center gap-1.5 rounded-tile border border-line-soft bg-surface-sunken/50 px-1 py-2 text-center transition-colors active:bg-surface-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
    >
      {dot ? (
        <span
          aria-label="有新版本"
          className="absolute right-2 top-2 inline-block size-2 rounded-full bg-accent"
        />
      ) : null}
      <span
        aria-hidden
        className="flex size-9 shrink-0 items-center justify-center rounded-tile bg-surface text-ink-strong shadow-sm"
      >
        {icon}
      </span>
      <span className="w-full truncate text-[11px] font-medium leading-tight text-ink sm:text-xs">
        {label}
      </span>
    </button>
  );
}

/**
 * 首页「工具与设置」3×2 图标宫格（纯 App 系统项，与游戏玩法清晰分离）：
 * 外观材质 / 数据备份 / 账号管理 / 使用教程 / 版本与关于 / 支持小布。
 */
export function HomeToolsGridSection({ ctx, hostname }: SectionProps & { hostname?: string }) {
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [appearanceTab, setAppearanceTab] = useState<AppearanceTab>('theme');
  const [backupOpen, setBackupOpen] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  const [serverOpen, setServerOpen] = useState(false);
  const [sponsorOpen, setSponsorOpen] = useState(false);
  const [sponsorChannel, setSponsorChannel] = useState<SponsorChannelId>(
    SPONSOR_CONFIG.channels[0]?.id ?? 'qq-group',
  );
  const [failedQrIds, setFailedQrIds] = useState<Partial<Record<SponsorChannelId, boolean>>>({});

  const landscape = useLandscape();
  const [theme, setThemeId] = useState<ThemeId>(() => getTheme());
  const [material, setMaterialId] = useState<MaterialId>(() => getMaterial());
  const [materialScope, setMaterialScopeState] = useState<MaterialScope>(() => getMaterialScope());
  const [motion, setMotionId] = useState<MotionId>(() => getMotion());
  const [motionComponents, setMotionComponentsState] = useState(() => getMotionComponents());
  const [pageTurnMode, setPageTurnModeState] = useState<PageTurnMode>(() => readPageTurnMode());
  const nestLayout = useNestCardLayout();

  const [analyticsOn, setAnalyticsOn] = useState(() => analyticsEnabled());
  const [clearing, setClearing] = useState(false);
  const [exportingCapture, setExportingCapture] = useState(false);
  const [exportMessage, setExportMessage] = useState('');

  const showServerAddress = import.meta.env.VITE_ANNOTATOR === '1';
  const showCaptureExport = isDiagnosticExportHost(
    hostname ?? (typeof window === 'undefined' ? '' : window.location.hostname),
  );

  const motionAllOff = motion === 'off';
  const reduceOn = effectiveMotion('full') === 'soft';

  const toggleScope = (id: MaterialScopeId) => {
    setMaterialScopeState(toggleMaterialScope(id));
  };

  const toggleMotionComponent = (id: MotionComponentId) => {
    if (motionAllOff) return;
    const next = motion === 'full' ? false : !motionComponents[id];
    if (motion === 'full') {
      setMotion('custom');
      setMotionId('custom');
    }
    setMotionComponent(id, next);
    setMotionComponentsState(getMotionComponents());
  };

  const exportLatestCapture = async () => {
    setExportingCapture(true);
    setExportMessage('');
    try {
      const result = await shareLatestCapture();
      setExportMessage(result.message);
    } finally {
      setExportingCapture(false);
    }
  };

  const confirmClear = async () => {
    setClearing(true);
    try {
      await clearLocalData();
    } finally {
      setClearing(false);
      setClearOpen(false);
    }
  };

  return (
    <section data-section="tools-grid" data-testid="home-tools-grid-section">
      <div
        data-kit="card"
        data-testid="profile-settings-list"
        data-tour="profile-settings-list"
        className="rounded-card border border-line bg-surface p-s3 shadow-card"
      >
        <h2 className="text-body font-semibold text-ink-strong">工具与设置</h2>
        <div className="mt-2.5 grid grid-cols-3 gap-2" data-testid="home-tools-grid">
          <ToolTile
            testId="home-tool-appearance"
            label="外观材质"
            icon={<AppearanceIcon />}
            onClick={() => setAppearanceOpen(true)}
          />
          <ToolTile
            testId="profile-settings-more"
            label="数据备份"
            icon={<BackupIcon />}
            onClick={() => setBackupOpen(true)}
          />
          <ToolTile
            testId="home-tool-account"
            label="账号管理"
            icon={<AccountIcon />}
            onClick={ctx.onGoIdentity}
          />
          <ToolTile
            testId="profile-guide"
            label="使用教程"
            icon={<GuideIcon />}
            onClick={ctx.onStartTour}
          />
          <ToolTile
            testId="home-tool-about"
            label="版本与关于"
            icon={<AboutIcon />}
            dot={Boolean(ctx.hasAppUpdate)}
            onClick={ctx.onOpenAbout}
          />
          <ToolTile
            testId="home-tool-sponsor"
            label={SPONSOR_CONFIG.title}
            icon={<SponsorIcon />}
            onClick={() => setSponsorOpen(true)}
          />
        </div>
      </div>

      {/* 外观与动效设置弹窗（整合画风 / 材质 / 动效） */}
      <ModalSurface
        open={appearanceOpen}
        title="外观与动效"
        onClose={() => setAppearanceOpen(false)}
        testId="appearance-dialog"
        closeTestId="appearance-close"
        panelClassName="max-w-md sm:max-w-xl"
      >
        <div className="p-s4 sm:p-5">
          <div
            role="tablist"
            aria-label="外观设置分类"
            className="mb-s3 grid grid-cols-3 gap-1 rounded-tile bg-surface-sunken p-1"
          >
            {(
              [
                { id: 'theme', label: '外观画风' },
                { id: 'material', label: '材质范围' },
                { id: 'motion', label: '动效布局' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={appearanceTab === tab.id}
                data-testid={`appearance-tab-${tab.id}`}
                onClick={() => setAppearanceTab(tab.id)}
                className={`min-h-8 rounded-lg text-meta font-semibold transition-colors ${
                  appearanceTab === tab.id
                    ? 'bg-surface text-accent-strong shadow-card'
                    : 'text-ink-muted active:text-ink'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {appearanceTab === 'theme' ? (
            <div data-testid="theme-options">
              <p className="mb-s3 text-meta text-ink-muted">全站生效，选完立刻可见。</p>
              <div
                data-testid="theme-grid"
                className={`grid gap-2 ${landscape ? 'grid-cols-3' : 'grid-cols-2'}`}
              >
                {THEMES.map((option) => {
                  const selected = option.id === theme;
                  const surface = themeSurface(option.swatch[0]);
                  return (
                    <button
                      key={option.id}
                      type="button"
                      data-testid={`theme-option-${option.id}`}
                      aria-pressed={selected}
                      onClick={() => {
                        setTheme(option.id);
                        setThemeId(option.id);
                      }}
                      className={`relative flex aspect-[3/1] min-h-0 flex-col justify-center gap-0.5 overflow-hidden rounded-tile border text-left transition-colors ${
                        landscape ? 'px-[9px] py-1.5' : 'px-2.5 py-2'
                      }`}
                      style={{
                        backgroundColor: option.swatch[0],
                        borderColor: surface.edge,
                        color: surface.fg,
                      }}
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="min-w-0 flex-none truncate text-[12.5px] font-semibold leading-tight">
                          {option.name}
                        </span>
                        <span aria-hidden className="flex flex-none gap-0.5">
                          {option.swatch.map((color) => (
                            <span
                              key={color}
                              className={`block rounded-[4px] border ${
                                landscape ? 'h-[11px] w-[11px]' : 'h-[13px] w-[13px]'
                              }`}
                              style={{ backgroundColor: color, borderColor: surface.edge }}
                            />
                          ))}
                        </span>
                      </span>
                      <span
                        className={`block truncate leading-tight ${
                          landscape ? 'text-[9.5px]' : 'text-[10px]'
                        }`}
                        style={{ color: surface.fgMuted }}
                      >
                        {option.desc}
                      </span>
                      {selected ? (
                        <span
                          aria-hidden
                          className="absolute bottom-2 right-2.5 h-1.5 w-1.5 rounded-full"
                          style={{ backgroundColor: option.swatch[2] }}
                        />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {appearanceTab === 'material' ? (
            <div data-testid="material-options">
              <p className="mb-s3 text-meta text-ink-muted">全站生效，选完立刻可见。</p>
              <div className="flex flex-col gap-2">
                {MATERIALS.map((option) => {
                  const selected = option.id === material;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      data-testid={`material-option-${option.id}`}
                      data-selected={selected ? 'true' : 'false'}
                      aria-pressed={selected}
                      onClick={() => {
                        setMaterial(option.id);
                        setMaterialId(option.id);
                      }}
                      className={`flex min-h-[44px] w-full items-center gap-s2 rounded-tile border px-s3 py-2 text-left transition-colors ${
                        selected
                          ? 'border-accent-line bg-accent-soft text-accent-strong'
                          : 'border-line bg-surface text-ink active:bg-surface-sunken'
                      }`}
                    >
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="text-body font-semibold leading-tight">{option.name}</span>
                        <span className="text-meta text-ink-muted">{option.desc}</span>
                      </span>
                      {selected ? (
                        <span aria-hidden className="shrink-0 text-meta font-semibold">
                          已选
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>

              <div className="mt-s4 border-t border-line-soft pt-s3" data-testid="material-scope">
                <div className="mb-s2 flex items-center justify-between gap-s2">
                  <p className="text-body font-semibold text-ink">材质应用范围</p>
                  <span data-testid="material-joined-summary" className="shrink-0 text-meta text-ink-muted">
                    {materialScopeLabel(materialScope, material)}
                  </span>
                </div>
                <p className="mb-s2 text-meta text-ink-muted">
                  内容层不参与毛玻璃 / 液态玻璃，保持实心原样；弹窗自带背景虚化，仅材质「无」时关闭。
                </p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {materialScopeOptions(material).map((item) => {
                    const applied = materialScope[item.id];
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="switch"
                        aria-checked={applied}
                        data-testid={`material-scope-${item.id}`}
                        data-joined={applied ? 'true' : 'false'}
                        onClick={() => toggleScope(item.id)}
                        className={`flex min-h-[44px] items-center justify-between gap-s2 rounded-tile border px-s3 py-2 text-left transition-colors ${
                          applied
                            ? 'border-accent-line bg-accent-soft text-accent-strong'
                            : 'border-line bg-surface text-ink active:bg-surface-sunken'
                        }`}
                      >
                        <span className="min-w-0 truncate text-body">{item.name}</span>
                        <span className="shrink-0 text-meta">{applied ? '应用' : '不应用'}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : null}

          {appearanceTab === 'motion' ? (
            <div data-testid="motion-options">
              <p className="mb-s3 text-meta text-ink-muted">全站生效，选完立刻可见。</p>
              {reduceOn ? (
                <p
                  data-testid="motion-reduce-note"
                  className="mb-s3 rounded-tile border border-line-soft bg-surface-sunken px-s3 py-s2 text-meta text-ink-muted"
                >
                  系统已开启「减少动态效果」：选「完整」或「自定义」时按「轻柔」节奏生效；选「关闭」保持关闭。
                </p>
              ) : null}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {MOTIONS.map((option) => {
                  const selected = option.id === motion;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      data-testid={`motion-option-${option.id}`}
                      data-selected={selected ? 'true' : 'false'}
                      aria-pressed={selected}
                      onClick={() => {
                        setMotionPreset(option.id);
                        setMotionId(option.id);
                        setMotionComponentsState(getMotionComponents());
                      }}
                      className={`flex min-h-[44px] w-full items-center gap-s2 rounded-tile border px-s3 py-2 text-left transition-colors ${
                        selected
                          ? 'border-accent-line bg-accent-soft text-accent-strong'
                          : 'border-line bg-surface text-ink active:bg-surface-sunken'
                      }`}
                    >
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="text-body font-semibold leading-tight">{option.name}</span>
                        <span className="text-meta text-ink-muted">{option.desc}</span>
                      </span>
                      {selected ? (
                        <span aria-hidden className="shrink-0 text-meta font-semibold">
                          已选
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>

              <div className="mt-s4 border-t border-line-soft pt-s3" data-testid="nest-layout-options">
                <p className="mb-1 text-meta font-semibold text-ink">看板配窝卡布局</p>
                <p className="mb-s2 text-meta text-ink-muted">看板页生效：种公推荐与母本缺口的配窝卡片。</p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {NEST_LAYOUT_OPTIONS.map((option) => {
                    const selected = nestLayout === option.id;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        data-testid={`nest-layout-option-${option.id}`}
                        data-selected={selected ? 'true' : 'false'}
                        aria-pressed={selected}
                        onClick={() => setNestCardLayout(option.id)}
                        className={`flex min-h-[44px] w-full items-center gap-s2 rounded-tile border px-s3 py-2 text-left transition-colors ${
                          selected
                            ? 'border-accent-line bg-accent-soft text-accent-strong'
                            : 'border-line bg-surface text-ink active:bg-surface-sunken'
                        }`}
                      >
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="text-body font-semibold leading-tight">{option.name}</span>
                          <span className="text-meta text-ink-muted">{option.desc}</span>
                        </span>
                        {selected ? (
                          <span aria-hidden className="shrink-0 text-meta font-semibold">
                            已选
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="mt-s4 border-t border-line-soft pt-s3" data-testid="page-turn-options">
                <p className="mb-s2 text-meta font-semibold text-ink">翻页效果</p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {PAGE_TURN_OPTIONS.map((option) => {
                    const selected = option.id === pageTurnMode;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        data-testid={`page-turn-option-${option.id}`}
                        data-selected={selected ? 'true' : 'false'}
                        aria-pressed={selected}
                        onClick={() => {
                          setPageTurnMode(option.id);
                          setPageTurnModeState(option.id);
                        }}
                        className={`flex min-h-[44px] w-full items-center gap-s2 rounded-tile border px-s3 py-2 text-left transition-colors ${
                          selected
                            ? 'border-accent-line bg-accent-soft text-accent-strong'
                            : 'border-line bg-surface text-ink active:bg-surface-sunken'
                        }`}
                      >
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="text-body font-semibold leading-tight">{option.name}</span>
                          <span className="text-meta text-ink-muted">{option.desc}</span>
                        </span>
                        {selected ? (
                          <span aria-hidden className="shrink-0 text-meta font-semibold">
                            已选
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="mt-s4 border-t border-line-soft pt-s3" data-testid="motion-components">
                <p className="mb-1 text-meta font-semibold text-ink">组件动效</p>
                <p className="mb-s2 text-meta text-ink-muted" data-testid="motion-components-hint">
                  {motionAllOff
                    ? '总档已关闭：组件动效全部停用，切回「完整」或「自定义」后按下方开关生效。'
                    : motion === 'full'
                      ? '完整档全部开启；关掉任意一项会自动切到「自定义」。'
                      : '自定义：关掉哪一项就只停哪一项，其余照常。'}
                </p>
                <div className="flex flex-col gap-s3" data-testid="motion-component-grid">
                  {MOTION_CATEGORIES.map((category) => {
                    const items = MOTION_COMPONENTS.filter((c) => c.category === category.id);
                    if (items.length === 0) return null;
                    return (
                      <section
                        key={category.id}
                        data-testid={`motion-component-group-${category.id}`}
                        aria-label={`${category.name}动效`}
                      >
                        <p className="mb-1.5 flex items-baseline gap-s2">
                          <span className="text-meta font-semibold text-ink">{category.name}</span>
                          <span className="text-meta text-ink-muted">{category.desc}</span>
                        </p>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {items.map((item) => {
                            const checked =
                              !motionAllOff && (motion === 'full' ? true : motionComponents[item.id]);
                            return (
                              <button
                                key={item.id}
                                type="button"
                                role="switch"
                                aria-checked={checked}
                                aria-label={`${item.name}动效`}
                                data-testid={`motion-component-${item.id}`}
                                data-state={checked ? 'on' : 'off'}
                                disabled={motionAllOff}
                                onClick={() => toggleMotionComponent(item.id)}
                                className={`flex min-h-[44px] w-full items-center gap-s2 rounded-tile border px-s3 py-2 text-left ${
                                  checked
                                    ? 'border-accent-line bg-accent-soft text-accent-strong'
                                    : 'border-line bg-surface text-ink'
                                } ${motionAllOff ? 'opacity-60' : 'active:bg-surface-sunken'}`}
                              >
                                <span className="flex min-w-0 flex-1 flex-col">
                                  <span className="text-body font-semibold leading-tight">{item.name}</span>
                                  <span className="text-meta text-ink-muted">{item.desc}</span>
                                </span>
                                <span
                                  aria-hidden="true"
                                  data-testid={`motion-component-track-${item.id}`}
                                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors ${
                                    checked
                                      ? 'border-accent-line bg-accent-strong'
                                      : 'border-line bg-surface-sunken'
                                  }`}
                                >
                                  <span
                                    className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                                      checked ? 'translate-x-[22px]' : 'translate-x-[2px]'
                                    }`}
                                  />
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </section>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </ModalSurface>

      {/* 数据备份、隐私统计与清空本机数据弹窗 */}
      <ModalSurface
        open={backupOpen}
        title="数据备份与管理"
        onClose={() => setBackupOpen(false)}
        testId="profile-settings-dialog"
        closeTestId="profile-settings-close"
      >
        <div className="space-y-4 p-s4">
          <ImportPanel />

          {showServerAddress ? (
            <div className="flex items-center justify-between gap-s2 border-t border-line-soft pt-3">
              <div className="min-w-0">
                <p className="text-body font-medium text-ink">服务器地址</p>
                <p className="text-meta text-ink-muted">{storedApiBase() ? '自定义' : '默认'}</p>
              </div>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setServerOpen(true)}
                data-testid="profile-settings-server"
              >
                配置
              </Button>
            </div>
          ) : null}

          {showCaptureExport ? (
            <div
              data-testid="diagnostic-capture-export"
              className="rounded-card border border-dashed border-line bg-surface-sunken px-s3 py-s2"
            >
              <div className="flex items-center justify-between gap-s2">
                <div className="min-w-0">
                  <p className="text-body text-ink">导出最近一次采集原包</p>
                  <p className="text-meta text-ink-muted">诊断 · 仅测试站</p>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  busy={exportingCapture}
                  onClick={() => void exportLatestCapture()}
                  data-testid="diagnostic-export-capture"
                >
                  导出
                </Button>
              </div>
              {exportMessage ? (
                <p className="mt-s1 break-all text-meta text-ink-muted" data-testid="diagnostic-export-message">
                  {exportMessage}
                </p>
              ) : null}
            </div>
          ) : null}

          <div
            className="flex min-h-[44px] items-center justify-between gap-s2 border-t border-line-soft pt-3"
            data-testid="settings-analytics"
          >
            <span className="text-body text-ink">使用统计</span>
            <button
              type="button"
              role="switch"
              aria-checked={analyticsOn}
              aria-label="使用统计"
              data-testid="analytics-toggle"
              onClick={() => {
                const next = !analyticsOn;
                setAnalyticsEnabled(next);
                setAnalyticsOn(next);
              }}
              className="rounded-tile border border-line bg-surface px-2.5 py-1 text-meta text-ink-muted transition-colors active:bg-surface-sunken"
            >
              {analyticsOn ? '已开启' : '已关闭'}
            </button>
          </div>

          <div className="flex items-center justify-between gap-s2 border-t border-line-soft pt-3">
            <div className="min-w-0">
              <p className="text-body font-medium text-danger">清空本机数据</p>
              <p className="text-meta text-ink-muted">清空本机快照与缓存，不可撤销</p>
            </div>
            <Button
              size="sm"
              variant="danger"
              onClick={() => setClearOpen(true)}
              data-testid="profile-settings-clear"
            >
              清空
            </Button>
          </div>
        </div>
      </ModalSurface>

      <ModalSurface
        open={clearOpen}
        title="清空本机数据"
        onClose={() => {
          if (!clearing) setClearOpen(false);
        }}
        testId="clear-local-dialog"
        closeTestId="clear-local-close"
        footer={
          <div className="flex justify-end gap-s2">
            <Button
              variant="secondary"
              disabled={clearing}
              onClick={() => setClearOpen(false)}
              data-testid="clear-local-cancel"
            >
              取消
            </Button>
            <Button
              variant="danger"
              busy={clearing}
              onClick={() => void confirmClear()}
              data-testid="clear-local-confirm"
            >
              确认清空
            </Button>
          </div>
        }
      >
        <div className="space-y-s3 p-s4 text-body text-ink" data-testid="clear-local-body">
          <p>
            清空本机的账号快照，以及由它派生的筛选、计划、「已换到」、本次新增等缓存。
          </p>
          <p>
            云端那份还在：重新登录同一账号，点身份卡上的「同步 · 立即同步」就能拉回来。
            <strong className="font-semibold"> 不想丢数据，请先同步一次。</strong>
          </p>
          <p className="rounded-tile border border-rose-200 bg-rose-50 px-s3 py-s2 text-rose-700">
            此操作不可撤销。
          </p>
        </div>
      </ModalSurface>

      {showServerAddress && serverOpen ? (
        <ServerAddressEditor open onClose={() => setServerOpen(false)} />
      ) : null}

      {/* 支持小布 / 赞助开发弹窗 */}
      <ModalSurface
        open={sponsorOpen}
        title={SPONSOR_CONFIG.title}
        onClose={() => setSponsorOpen(false)}
        testId="sponsor-dialog"
        closeTestId="sponsor-close"
        panelClassName="max-w-md"
      >
        {(() => {
          const activeChannel =
            SPONSOR_CONFIG.channels.find((channel) => channel.id === sponsorChannel) ??
            SPONSOR_CONFIG.channels[0];
          const qrFailed = Boolean(activeChannel && failedQrIds[activeChannel.id]);
          return (
            <div className="space-y-4 p-s4">
              <div className="rounded-tile border border-line-soft bg-surface-sunken/70 p-s3">
                <p className="text-body leading-relaxed text-ink">{SPONSOR_CONFIG.intro}</p>
                <p className="mt-1.5 text-caption text-ink-muted">{SPONSOR_CONFIG.promise}</p>
              </div>

              {SPONSOR_CONFIG.channels.length > 0 && activeChannel ? (
                <div>
                  {SPONSOR_CONFIG.channels.length > 1 ? (
                    <div
                      role="tablist"
                      aria-label="切换渠道"
                      className="mb-s3 grid grid-cols-2 gap-1 rounded-tile bg-surface-sunken p-1"
                    >
                      {SPONSOR_CONFIG.channels.map((channel) => {
                        const selected = channel.id === activeChannel.id;
                        return (
                          <button
                            key={channel.id}
                            type="button"
                            role="tab"
                            aria-selected={selected}
                            data-testid={`sponsor-tab-${channel.id}`}
                            onClick={() => setSponsorChannel(channel.id)}
                            className={`min-h-8 rounded-lg text-meta font-semibold transition-colors ${
                              selected
                                ? 'bg-surface text-accent-strong shadow-card'
                                : 'text-ink-muted active:text-ink'
                            }`}
                          >
                            {channel.label}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}

                  <div className="flex flex-col items-center rounded-tile border border-line-soft bg-surface-sunken/40 p-s4 text-center">
                    {qrFailed ? (
                      <div
                        data-testid="sponsor-qr-placeholder"
                        className="flex size-48 flex-col items-center justify-center gap-2 rounded-tile border border-dashed border-line bg-surface px-4 text-center"
                      >
                        <span
                          aria-hidden
                          className="flex size-10 items-center justify-center rounded-full bg-accent-soft text-accent-strong"
                        >
                          <SponsorIcon />
                        </span>
                        <p className="text-meta font-semibold text-ink-strong">
                          {activeChannel.placeholderTitle}
                        </p>
                        <p className="text-caption leading-relaxed text-ink-muted">
                          {activeChannel.placeholderDesc}
                        </p>
                      </div>
                    ) : (
                      <div className="flex w-56 max-w-full items-center justify-center overflow-hidden rounded-tile border border-line bg-white p-1.5 shadow-sm">
                        <img
                          key={activeChannel.id}
                          src={
                            activeChannel.qrImage.startsWith('/') ||
                            activeChannel.qrImage.startsWith('http')
                              ? activeChannel.qrImage
                              : `${import.meta.env.BASE_URL}${activeChannel.qrImage}`
                          }
                          alt={`${activeChannel.label}二维码`}
                          data-testid="sponsor-qr-image"
                          onError={() =>
                            setFailedQrIds((prev) =>
                              prev[activeChannel.id]
                                ? prev
                                : { ...prev, [activeChannel.id]: true },
                            )
                          }
                          className="h-auto max-h-72 w-full object-contain"
                        />
                      </div>
                    )}
                    <p className="mt-2.5 text-caption text-ink-muted">{activeChannel.hint}</p>
                  </div>
                </div>
              ) : null}

              <div
                data-testid="sponsor-thanks"
                className="border-t border-line-soft pt-3"
              >
                {SPONSOR_CONFIG.supporters.length > 0 ? (
                  <>
                    <p className="text-meta font-semibold text-ink-strong">特别鸣谢</p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {SPONSOR_CONFIG.supporters.map((supporter) => (
                        <span
                          key={`${supporter.name}-${supporter.note ?? ''}`}
                          className="inline-flex items-center gap-1 rounded-chip border border-line-soft bg-surface-sunken px-2 py-0.5 text-caption text-ink"
                        >
                          <span>{supporter.name}</span>
                          {supporter.note ? (
                            <span className="text-ink-muted">· {supporter.note}</span>
                          ) : null}
                        </span>
                      ))}
                    </div>
                  </>
                ) : SPONSOR_CONFIG.emptySupportersText ? (
                  <>
                    <p className="text-meta font-semibold text-ink-strong">特别鸣谢</p>
                    <p className="mt-1 text-caption leading-relaxed text-ink-muted">
                      {SPONSOR_CONFIG.emptySupportersText}
                    </p>
                  </>
                ) : null}
                <p className="text-caption text-ink-soft">{SPONSOR_CONFIG.footerNote}</p>
              </div>
            </div>
          );
        })()}
      </ModalSurface>
    </section>
  );
}
