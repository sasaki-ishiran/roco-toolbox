import type { ReactNode } from 'react';
import type { AccountSnapshot } from '../domain/parseBackup';
import type { ProfileAvatarPet } from '../api/profileAvatar';
import { ProfileAvatar } from './ProfileAvatar';

/**
 * 「我的」页身份卡（2026-11-29 我的页 Phase 1.5，按原型 v2 修订版重做）。
 *
 * 原型：`docs/preview/我的页-仿真v2-可标注-2026-11-29.html` 的 `identity-card`
 * （头像 32px + 账号名；角色 chips 一行，前两个 + `+N 账号 ▾`；右侧 同步/切换账号 或 注册/登录）。
 * 2026-11-29 用户标注删掉了「上次采集」chip 与名字下的副行；等级本机快照里没有，
 * chip 只写昵称，UID 在卡下展开的角色列表里看。
 *
 * 这一卡只回答两个事实：谁在用（登录态）、本机有哪些游戏角色；动作全部交给上层。
 */
export interface ProfileHeaderProps {
  snapshots: readonly AccountSnapshot[];
  /** 已登录的账号 id（null = 本机模式） */
  accountId: string | null;
  /** 账号名（用户名）；没有就写「已登录」 */
  accountName?: string | null;
  /** 自定义头像（2026-11-28）；null/不传 = 用户名首字 */
  avatar?: ProfileAvatarPet | null;
  /** 点头像：打开换头像弹层（未登录时由上层决定是提示还是开弹层） */
  onAvatarClick?: () => void;
  /** 点名字：进「我的身份」二级分区 */
  onGoIdentity: () => void;
  /** 未登录：注册 / 登录（都在卡下就地展开） */
  onRegister: () => void;
  onLogin: () => void;
  /** 已登录：同步 / 切换账号（都在卡下就地展开） */
  onSync: () => void;
  onSwitchAccount: () => void;
  /** 角色超过 2 个时点「+N 账号 ▾」展开完整列表 */
  onOpenRoles: () => void;
  /** 当前展开的动作（aria-expanded 与按下态） */
  activeAction?: 'register' | 'login' | 'sync' | 'switch' | 'roles' | null;
  /**
   * 卡内一行提示（原型 `identity-notice`：导入结果等）。
   * 2026-11-29 Phase 1.5：导入结果提示收进身份卡内部，不再夹在两组卡片之间。
   */
  notice?: ReactNode;
  /**
   * 离线自持包（VITE_EAVON_OFFLINE=1）：纯本机模式，没有登录 / 注册 / 同步 / 切换账号。
   * 为 true 时名字只写「本机模式」，右侧动作按钮组整体不渲染，名字与头像都不可点；
   * 角色 chips 与展开的角色面板（RolesPanel）照旧保留。默认 false，现有行为不变。
   */
  localOnly?: boolean;
}

// 2026-12-16：按钮尺寸恢复设计原值（min-h-touch = 32px）；竖屏、横屏一致，撤销 12-14 的 44px 触区增高
const BTN =
  'inline-flex min-h-touch shrink-0 items-center justify-center rounded-tile px-s2 text-meta font-semibold transition-colors active:bg-surface-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';
/** 原型 `.btn`：白底 + 绿色字描边；`.btn.primary`：绿底白字 */
const BTN_SOFT = `${BTN} border border-accent-line bg-surface text-accent-strong`;
// 2026-12-14 设计检查：白字按钮底色改 accent-strong（emerald-700）
const BTN_PRIMARY = `${BTN} border border-accent-strong bg-accent-strong text-on-accent active:bg-accent-strong`;
const BTN_ACTIVE = ' ring-2 ring-accent-line';

/** 角色 chip：原型 `.role-chip`（10px、米白底、行内昵称）。 */
const ROLE_CHIP =
  'inline-flex min-h-5 items-center gap-0.5 rounded-chip border border-line bg-surface px-1.5 text-caption text-ink-soft';

export function ProfileHeader({
  snapshots,
  accountId,
  accountName,
  avatar = null,
  onAvatarClick,
  onGoIdentity,
  onRegister,
  onLogin,
  onSync,
  onSwitchAccount,
  onOpenRoles,
  activeAction = null,
  notice = null,
  localOnly = false,
}: ProfileHeaderProps) {
  // 离线包没有登录态：即便本机残留旧账号 id，也按纯本机模式展示（不露「已登录」也不露登录动作）
  const loggedIn = !localOnly && accountId != null && accountId !== '';
  const nameText = localOnly ? '本机模式' : loggedIn ? accountName || '已登录' : '本机模式 · 未登录';
  // 默认头像的底色：用户名优先，老账号（没有用户名）用账号 id，未登录用中性色
  const colorSeed = loggedIn ? accountName || accountId : null;
  const visibleRoles = snapshots.slice(0, 2);
  const more = snapshots.length > 2 ? snapshots.length - 2 : 0;

  const btn = (base: string, action: NonNullable<ProfileHeaderProps['activeAction']>) =>
    `${base}${activeAction === action ? BTN_ACTIVE : ''}`;

  return (
    <section
      data-testid="profile-header"
      data-tour="profile-identity"
      data-logged-in={loggedIn ? 'true' : 'false'}
      className="rounded-card border border-line bg-surface p-s3 shadow-card"
    >
      <div className="flex items-center gap-s2">
        <ProfileAvatar
          testId="profile-header-avatar"
          avatar={avatar}
          name={nameText}
          colorSeed={colorSeed}
          size={48}
          onClick={localOnly ? undefined : onAvatarClick}
        />
        {localOnly ? (
          // 离线包名字不可点：不打开「我的身份」，保留 testid 与文字样式
          <span className="min-w-0 flex-1 text-left">
            <span
              className="block truncate text-body font-semibold leading-tight text-ink-strong"
              data-testid="profile-header-name"
            >
              {nameText}
            </span>
          </span>
        ) : (
          <button
            type="button"
            onClick={onGoIdentity}
            data-testid="profile-header-identity"
            aria-label="我的身份"
            // 2026-12-18 视觉基准 v3：账号名按钮补 min-h-6（24px 触区），字号与布局不变，不回到 44px
            className="inline-flex min-h-6 min-w-0 flex-1 items-center text-left"
          >
            <span
              className="block truncate text-body font-semibold leading-tight text-ink-strong"
              data-testid="profile-header-name"
            >
              {nameText}
            </span>
          </button>
        )}
        {localOnly ? null : (
          <div className="flex shrink-0 gap-s1">
            {loggedIn ? (
              <>
                <button
                  type="button"
                  onClick={onSync}
                  aria-expanded={activeAction === 'sync'}
                  data-testid="profile-header-sync"
                  className={btn(BTN_SOFT, 'sync')}
                >
                  同步
                </button>
                <button
                  type="button"
                  onClick={onSwitchAccount}
                  aria-expanded={activeAction === 'switch'}
                  data-testid="profile-header-switch"
                  className={btn(BTN_PRIMARY, 'switch')}
                >
                  切换账号
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onRegister}
                  aria-expanded={activeAction === 'register'}
                  data-testid="profile-header-register"
                  className={btn(BTN_SOFT, 'register')}
                >
                  注册
                </button>
                <button
                  type="button"
                  onClick={onLogin}
                  aria-expanded={activeAction === 'login'}
                  data-testid="profile-header-action"
                  className={btn(BTN_PRIMARY, 'login')}
                >
                  登录
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* 角色：卡内直接列出前两个，超过 2 个给「+N 账号 ▾」（点开看完整列表） */}
      <div
        data-testid="profile-header-roles"
        className="mt-s2 flex flex-wrap items-center gap-s1"
      >
        {visibleRoles.length === 0 ? (
          <span className={ROLE_CHIP}>暂无角色</span>
        ) : (
          visibleRoles.map((role) => (
            <button
              key={`${role.gameId}-${role.accountName}`}
              type="button"
              onClick={onOpenRoles}
              aria-expanded={activeAction === 'roles'}
              data-testid="profile-role-chip"
              className={`${ROLE_CHIP} cursor-pointer transition-colors active:bg-surface-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent${
                activeAction === 'roles' ? ' border-accent-line bg-accent-soft text-accent-strong' : ''
              }`}
            >
              {role.accountName}
            </button>
          ))
        )}
        {more > 0 ? (
          <button
            type="button"
            onClick={onOpenRoles}
            aria-expanded={activeAction === 'roles'}
            data-testid="profile-header-more-roles"
            className={`${ROLE_CHIP} cursor-pointer transition-colors active:bg-surface-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent${
              activeAction === 'roles' ? ' border-accent-line bg-accent-soft text-accent-strong' : ''
            }`}
          >
            +{more} 账号{' '}
            <span aria-hidden className="text-ink-faint">
              ▾
            </span>
          </button>
        ) : null}
      </div>

      {/* 卡内提示（原型 identity-notice）：导入结果等一行事实，跟在角色行下面 */}
      {notice}
    </section>
  );
}
