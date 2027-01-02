import { useCallback, useState } from 'react';
import { track } from '../api/analytics';
import { toggleRareAlert, useRareAlert } from '../collector/rareAlertStore';
import { isBattleTargetEmpty, useBattleTarget } from '../collector/battleTargetStore';
import { useCaptureFocus } from '../collector/captureFocusStore';
import { isDesktopShell } from '../collector/nativeCollector';
import { isLastEnabledNearbyOverlayPanel, setNearbyOverlayPanels, useNearbyOverlayPanelsManual } from '../nearby/overlayPanels';
import { resolveDesktopOverlayPanels, resolveOverlayPanels } from '../nearby/overlayMode';
import { useNearbyTargets } from '../nearby/nearbyTargetStore';
import { hasNearbyOverlayShell } from '../nearby/overlayBridge';
import { isDesktopOverlaySupported } from '../collector/desktopOverlay';
import { useRustBridgeReady } from './useRustBridgeReady';

function scrollToTestId(testId: string) {
  document.querySelector(`[data-testid="${testId}"]`)?.scrollIntoView({ block: 'center' });
}

function RowButton({ children, onClick, testId }: { children: string; onClick: () => void; testId: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={testId}
      className="min-h-8 shrink-0 rounded-full px-2.5 text-caption font-medium text-accent-strong transition-colors active:bg-surface-sunken"
    >
      {children} ›
    </button>
  );
}

export interface NearbyAlertCardProps {
  onManageTargets?: () => void;
  onManageBattle?: () => void;
  /** 仅用于测试或特定场景指定初始展开态；默认折叠 */
  defaultOpen?: boolean;
}

/**
 * 强提醒摘要卡（保留独立导出以兼容埋点与复用，新版 Nearby 主页已统一收进右上角抽屉）。
 */
export function NearbyAlertCard({
  onManageTargets,
  onManageBattle,
  defaultOpen = false,
}: NearbyAlertCardProps = {}) {
  const [open, setOpen] = useState(defaultOpen);
  const rareAlert = useRareAlert();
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
  const anyActive = rareAlert || targets.length > 0 || battleSet;

  const summaryParts = [
    rareAlert ? '稀有提醒开' : '稀有提醒关',
    targets.length > 0 ? `蹲守 ${targets.length} 只` : null,
    battleSet ? '战斗目标已设' : null,
  ].filter(Boolean);

  const manageTargets = useCallback(() => {
    track('nearby_alert_action', { action: 'manage_targets' });
    setOpen(false);
    if (onManageTargets) {
      onManageTargets();
      return;
    }
    scrollToTestId('nearby-target-row');
    (document.querySelector('[data-testid="nearby-target-edit"]') as HTMLButtonElement | null)?.click();
  }, [onManageTargets]);

  const manageBattle = useCallback(() => {
    track('nearby_alert_action', { action: 'battle_settings' });
    setOpen(false);
    if (onManageBattle) {
      onManageBattle();
      return;
    }
    scrollToTestId('battle-target-editor');
  }, [onManageBattle]);

  return (
    <section
      className="rounded-2xl border border-line bg-surface px-s3 py-2 shadow-card"
      data-testid="nearby-alert-card"
      data-expanded={open ? 'true' : 'false'}
    >
      <div className="flex items-center justify-between gap-s2" data-testid="nearby-alert-summary">
        <div className="flex min-w-0 items-center gap-s2">
          <span
            aria-hidden="true"
            className={`h-2 w-2 shrink-0 rounded-full ${anyActive ? 'bg-accent' : 'bg-line-strong'}`}
          />
          <h2 className="shrink-0 text-meta font-semibold text-ink-strong">强提醒</h2>
          <p className="min-w-0 truncate text-caption text-ink-muted">
            {summaryParts.join(' · ')}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          aria-expanded={open}
          data-testid="nearby-alert-toggle"
          className="min-h-7 shrink-0 rounded-full px-2 text-caption font-medium text-accent-strong transition-colors active:bg-surface-sunken"
        >
          {open ? '收起' : '设置 ›'}
        </button>
      </div>

      {open ? (
        <div className="mt-s2 divide-y divide-line border-t border-line pt-s1" data-testid="nearby-alert-panel">
          <div className="flex items-center justify-between gap-s2 py-s2">
            <div className="min-w-0">
              <p className="text-body text-ink">稀有提醒</p>
              <p className="text-caption text-ink-muted">稀有精灵出现时弹通知、震动</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={rareAlert}
              aria-label="稀有提醒"
              data-testid="nearby-alert-rare"
              onClick={() => toggleRareAlert()}
              className={`min-h-8 shrink-0 rounded-full border px-2.5 text-caption font-medium ${
                rareAlert ? 'border-accent-line bg-accent-soft text-accent-strong' : 'border-line text-ink-muted'
              }`}
            >
              {rareAlert ? '已开启' : '已关闭'}
            </button>
          </div>

          <div className="flex items-center justify-between gap-s2 py-s2">
            <div className="min-w-0">
              <p className="text-body text-ink">蹲守名单</p>
              <p className="text-caption text-ink-muted">{targets.length > 0 ? `已选 ${targets.length} 只` : '还没选目标'}</p>
            </div>
            <RowButton testId="nearby-alert-targets" onClick={manageTargets}>管理</RowButton>
          </div>

          <div className="flex items-center justify-between gap-s2 py-s2">
            <div className="min-w-0">
              <p className="text-body text-ink">战斗目标</p>
              <p className="text-caption text-ink-muted">
                {battleSet ? (desktop ? '已设条件，命中会高亮' : '已设条件，命中会变色') : '还没设条件'}
              </p>
            </div>
            <RowButton testId="nearby-alert-battle" onClick={manageBattle}>设置</RowButton>
          </div>

          {shellSupported ? (
            <div className="flex items-center justify-between gap-s2 py-s2">
              <div className="min-w-0">
                <p className="text-body text-ink">{desktop ? '悬浮窗显示' : '悬浮球显示'}</p>
                <p className="text-caption text-ink-muted">展开后显示哪几块，至少留一项</p>
              </div>
              <div className="flex shrink-0 items-center gap-s1" data-testid="nearby-alert-panels">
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
                      onClick={() => {
                        const next = { ...panels, [key]: !on };
                        if (next.battle || next.nearby) setNearbyOverlayPanels(next);
                      }}
                      className={`min-h-8 rounded-full border px-2.5 text-caption font-medium ${
                        on ? 'border-accent-line bg-accent-soft text-accent-strong' : 'border-line text-ink-muted'
                      } disabled:opacity-60`}
                    >
                      {key === 'battle' ? '战斗' : '跑图'}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
