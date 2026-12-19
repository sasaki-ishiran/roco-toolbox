import { useState } from 'react';
import { ImportOutcomeNotice } from '../../ImportOutcomeNotice';
import { ProfileHeader } from '../../ProfileHeader';
import type { SectionProps } from '../types';
import { toggleIdentityPanel, useProfilePanels } from '../profilePanelStore';
import {
  CredentialPanel,
  GuidePanel,
  RolesPanel,
  SwitchPanel,
  SyncPanel,
} from './IdentityPanels';
import { isEavonOffline } from '../../../shared/eavonOffline';

/**
 * 身份区块（2026-11-29 Phase 1.5 第三轮，按原型 v2 逐条复刻）。
 *
 * 原型 `identity-card` + 卡下整宽展开区（`.expand[data-exp="account"]`）：
 * - 卡面：头像 / 账号名 / 前两个角色 chip（每个都可点）/ 同步·切换账号（或注册·登录）；
 * - 卡下：六个动作面板之一（登录 / 注册 / 采集引导 / 同步四行 / 切换账号 / 我的角色），
 *   与采集/附近卡的展开区互斥（`profilePanelStore`）。
 *
 * 面板容器 testid 固定为 `profile-identity-panel`（验收钩子）。
 */
export function IdentitySection({ ctx }: SectionProps) {
  const panels = useProfilePanels();
  // 离线自持包没有登录 / 同步：身份动作面板一律忽略（即便 profilePanelStore 里残留 action），
  // 只保留角色 chips 展开的「我的角色」面板（RolesPanel）。
  const localOnly = isEavonOffline();
  const storedAction = panels.identity;
  const action = !localOnly || storedAction === 'roles' ? storedAction : null;
  const [notice, setNotice] = useState<string | null>(null);

  const openIdentity = (kind: Parameters<typeof toggleIdentityPanel>[0]) => {
    if (localOnly && kind !== 'roles') return;
    setNotice(null);
    toggleIdentityPanel(kind);
  };

  const activeAction =
    action === 'sync' || action === 'switch' || action === 'roles' || action === 'login' || action === 'register'
      ? action
      : null;

  return (
    <div data-section="identity">
      <ProfileHeader
        snapshots={ctx.snapshots}
        accountId={ctx.accountId}
        accountName={ctx.accountName}
        avatar={ctx.avatar}
        localOnly={localOnly}
        onAvatarClick={localOnly ? undefined : ctx.onOpenAvatar}
        onGoIdentity={localOnly ? () => undefined : ctx.onGoIdentity}
        onRegister={() => openIdentity('register')}
        onLogin={() => openIdentity('login')}
        onSync={() => openIdentity('sync')}
        onSwitchAccount={() => openIdentity('switch')}
        onOpenRoles={() => openIdentity('roles')}
        activeAction={activeAction}
        notice={
          <>
            {notice ? (
              <p
                role="status"
                data-testid="profile-identity-notice"
                className="mt-s2 rounded-tile border border-accent-line bg-accent-soft px-2 py-1.5 text-caption leading-snug text-accent-strong"
              >
                {notice}
              </p>
            ) : null}
            <ImportOutcomeNotice onOpenSync={localOnly ? undefined : () => openIdentity('sync')} />
          </>
        }
      />

      {action ? (
        <div
          data-testid="profile-identity-panel"
          data-panel={action}
          className={`mt-2.5 flex flex-col rounded-card border border-line bg-surface p-s3 shadow-card ${
            // 原型里同步（四行清单）与切换账号（账号列表）行高一致、来回点不跳：
            // 两个列表面板给同一最小高度，底部动作贴底；其余表单按内容自然高
            action === 'sync' || action === 'switch' ? 'min-h-[17rem]' : ''
          }`}
        >
          {!localOnly && (action === 'login' || action === 'register') ? (
            <CredentialPanel mode={action} ctx={ctx} onNotice={setNotice} />
          ) : null}
          {!localOnly && action === 'guide' ? <GuidePanel /> : null}
          {!localOnly && action === 'sync' ? <SyncPanel ctx={ctx} onNotice={setNotice} /> : null}
          {!localOnly && action === 'switch' ? <SwitchPanel ctx={ctx} onNotice={setNotice} /> : null}
          {action === 'roles' ? <RolesPanel ctx={ctx} onNotice={setNotice} /> : null}
        </div>
      ) : null}

      {ctx.avatarNotice ? (
        <p
          role="status"
          data-testid="profile-avatar-notice"
          className={`mt-s1 text-caption ${
            ctx.avatarNotice.tone === 'error' ? 'text-danger' : 'text-ink-muted'
          }`}
        >
          {ctx.avatarNotice.text}
        </p>
      ) : null}
    </div>
  );
}
