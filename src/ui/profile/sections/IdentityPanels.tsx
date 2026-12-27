import { useState } from 'react';
import { track } from '../../../api/analytics';
import { errorText, logoutAccount, signIn, signUp } from '../../../api/session';
import { applySnapshot, downloadSnapshot, syncNow, uploadSnapshot } from '../../../api/sync';
import { useBattleTarget } from '../../../collector/battleTargetStore';
import { accountKeyOf, type AccountSnapshot } from '../../../domain/parseBackup';
import { useNearbyFilter } from '../../../nearby/nearbyFilterStore';
import { removeSnapshot, saveSnapshot } from '../../../storage/snapshots';
import { refreshSnapshots } from '../../../storage/snapshotStore';
import type { ProfilePageContext } from '../types';
import {
  closeIdentityPanel,
  requestSingleCollect,
  showIdentityPanel,
} from '../profilePanelStore';
import { setRoleNote, useRoleNotes } from '../roleNotesStore';

/**
 * 身份卡下方的六个面板（原型 `FORMS`，2026-11-29 Phase 1.5）。
 *
 * 逐字段照抄 `docs/preview/我的页-仿真v2-可标注-2026-11-29.html` 的 FORMS：
 *   login / register / guide / sync（四行清单）/ switch（账号列表）/ roles（我的角色）。
 * 数据全部来自现有能力：登录注册走 session、同步走 syncNow、退出走 logoutAccount、
 * 角色列表就是本机快照；站内没有按 UID 查角色名的接口，所以只保留手动添加。
 */

const TITLE = 'text-body font-semibold text-ink-strong';
const META = 'mt-s1 text-meta leading-relaxed text-ink-muted';
const FIELD_LABEL = 'mb-0.5 block text-caption text-ink-muted';
const INPUT =
  'min-h-[34px] w-full rounded-tile border border-line px-s2 text-body text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent-line';
const ACTIONS = 'mt-auto flex gap-s2 pt-s3';
const BTN =
  'inline-flex min-h-9 flex-1 items-center justify-center rounded-tile border px-s2 text-body font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';
// 2026-12-14 设计检查：白字按钮底色改 accent-strong（emerald-700）
const BTN_PRIMARY = `${BTN} border-accent-strong bg-accent-strong text-on-accent active:bg-accent-strong`;
const BTN_GHOST = `${BTN} border-line bg-surface text-ink-muted font-medium active:bg-surface-sunken`;
const ROW = 'flex min-h-[38px] items-center gap-s2 border-t border-line-soft text-meta text-ink-soft first:border-t-0';
const CHIP_ON = 'inline-flex min-h-5 shrink-0 items-center rounded-chip border border-accent-line bg-accent-soft px-1.5 text-caption font-semibold text-accent-strong';
const CHIP_OFF = 'inline-flex min-h-5 shrink-0 items-center rounded-chip border border-line bg-surface px-1.5 text-caption font-semibold text-ink-muted';
const ERROR = 'mt-s2 text-caption text-danger';

const pad2 = (value: number): string => String(value).padStart(2, '0');

/** 原型时间戳口径：`MM/DD HH:mm`（月日 + 时:分）。 */
function stamp(ms: number): string {
  const date = new Date(ms);
  return `${pad2(date.getMonth() + 1)}/${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function clock(ms: number): string {
  const date = new Date(ms);
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

const latestSnapshot = (snapshots: readonly AccountSnapshot[]): AccountSnapshot | null =>
  snapshots.reduce<AccountSnapshot | null>(
    (latest, item) => (latest == null || item.importedAt > latest.importedAt ? item : latest),
    null,
  );

interface PanelProps {
  ctx: ProfilePageContext;
  /** 面板里成功后的结果：写成身份卡内一行细提示（原型 identity-notice） */
  onNotice: (text: string) => void;
}

function FormTitle({ children }: { children: React.ReactNode }) {
  return <h3 className={`${TITLE} mb-s2`}>{children}</h3>;
}

/* ------------------------------------------------------------------ *
 * D1 / D2 登录 / 注册
 * ------------------------------------------------------------------ */
export function CredentialPanel({ mode, onNotice }: { mode: 'login' | 'register' } & PanelProps) {
  const [account, setAccount] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const focus = mode === 'login' ? '登录' : '注册';

  const submit = async () => {
    if (busy) return;
    const name = account.trim();
    if (name.length < 3 || name.length > 16) {
      setError('账号需为 3–16 位字母、数字、下划线或中文');
      return;
    }
    if (password.length < 8 || password.length > 32) {
      setError('密码需为 8–32 位');
      return;
    }
    setBusy(true);
    setError('');
    try {
      if (mode === 'register') {
        try {
          const created = await signUp(name, password);
          track('account_create');
          await uploadSnapshot();
          onNotice(`已注册 ${created || name} · 采集一次后角色会自动出现`);
        } catch (cause) {
          setError(errorText(cause));
          return;
        }
        // 原型：注册成功后直接进采集引导，不一步到位加角色
        showIdentityPanel('guide');
        return;
      }
      await signIn(name, password);
      track('account_recover');
      const cloud = await downloadSnapshot();
      if (cloud) {
        await applySnapshot(cloud.snapshot, cloud.meta);
        track('sync_download', { version: cloud.meta.version, restored: true });
        onNotice(`已登录 ${name}，正在刷新…`);
      } else {
        await uploadSnapshot();
        onNotice(`已登录 ${name} · 本机数据已作为第一份上传`);
      }
      closeIdentityPanel();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-testid={`profile-identity-form-${mode}`}>
      <FormTitle>{focus}</FormTitle>
      <div className="mb-s2">
        <label className={FIELD_LABEL} htmlFor={`profile-account-${mode}`}>
          账号
        </label>
        <input
          id={`profile-account-${mode}`}
          value={account}
          onChange={(event) => setAccount(event.target.value)}
          placeholder="用户名"
          autoComplete="username"
          data-testid="account-username-input"
          className={INPUT}
        />
      </div>
      <div>
        <label className={FIELD_LABEL} htmlFor={`profile-password-${mode}`}>
          密码
        </label>
        <input
          id={`profile-password-${mode}`}
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          placeholder="8–32 位"
          autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
          data-testid="account-password-input"
          className={INPUT}
        />
      </div>
      {error ? <p className={ERROR}>{error}</p> : null}
      <div className={ACTIONS}>
        <button
          type="button"
          disabled={busy}
          onClick={() => void submit()}
          data-testid={mode === 'register' ? 'account-register' : 'account-login'}
          className={`${BTN_PRIMARY} disabled:opacity-60`}
        >
          {busy ? `${focus}中…` : focus}
        </button>
        <button type="button" onClick={closeIdentityPanel} className={BTN_GHOST} data-testid="profile-form-cancel">
          取消
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * D3 采集引导（注册后）
 * ------------------------------------------------------------------ */
export function GuidePanel() {
  return (
    <div data-testid="profile-identity-form-guide">
      <FormTitle>还差一步：采集一次</FormTitle>
      <p className={`${META} mb-s2`}>角色数据要采集一次才会出现，不是填完就有。</p>
      <div className={ACTIONS}>
        <button
          type="button"
          onClick={requestSingleCollect}
          data-testid="profile-guide-start"
          className={BTN_PRIMARY}
        >
          开始采集
        </button>
        <button type="button" onClick={closeIdentityPanel} className={BTN_GHOST}>
          稍后
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * D4 同步（四行清单）
 * ------------------------------------------------------------------ */
export function SyncPanel({ ctx, onNotice }: PanelProps) {
  const filter = useNearbyFilter();
  const battleTarget = useBattleTarget();
  const [syncedAt, setSyncedAt] = useState<number | null>(ctx.todos.syncedAt ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const latest = latestSnapshot(ctx.snapshots);
  const conditions = [
    ...battleTarget.natures,
    ...battleTarget.bodies,
    ...battleTarget.voices,
    battleTarget.gender,
  ].filter((value) => value !== '').length;
  const synced = syncedAt != null;

  const rows: Array<{ label: string; value: string }> = [
    { label: '账号与角色', value: `${ctx.accountName ?? '本机'} · ${ctx.snapshots.length} 个角色` },
    {
      label: '目标与筛选',
      value: `范围 ${filter === 'target' ? '目标档' : '全部'} · ${conditions} 项条件 · 目标 ${ctx.todos.nearbyTargets} 只`,
    },
    { label: '悬浮窗设置', value: '面板开关 · 位置' },
    {
      label: '本机快照',
      value: `背包 ${latest?.pets.length ?? 0} 个盒子 · 蛋仓 ${latest?.eggs.length ?? 0} 条`,
    },
  ];

  const run = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await syncNow();
      if (!result.ok) {
        setError('云端刚被别的设备改过，再点一次「立即同步」即可。');
        return;
      }
      track('sync_now', { added: result.added.length, updated: result.updated.length });
      const now = Date.now();
      setSyncedAt(now);
      onNotice(`已同步 · ${clock(now)}`);
      closeIdentityPanel();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-testid="profile-identity-form-sync" className="flex h-full flex-1 flex-col">
      <FormTitle>同步（本机 → 云端）</FormTitle>
      <p className="mb-s1 text-meta text-ink-muted">上次同步：{syncedAt == null ? '还没同步过' : stamp(syncedAt)}</p>
      <div>
        {rows.map((row) => (
          <div key={row.label} className={ROW}>
            <span className="shrink-0 text-ink-soft">{row.label}</span>
            <span className="min-w-0 flex-1 truncate text-right text-ink-muted">{row.value}</span>
            <span className={synced ? CHIP_ON : CHIP_OFF} data-testid={`profile-sync-chip-${row.label}`}>
              {synced ? '已同步' : '待同步'}
            </span>
          </div>
        ))}
      </div>
      {error ? <p className={ERROR}>{error}</p> : null}
      <div className={ACTIONS}>
        <button
          type="button"
          disabled={busy}
          onClick={() => void run()}
          data-testid="account-sync"
          className={`${BTN_PRIMARY} disabled:opacity-60`}
        >
          {busy ? '同步中…' : '立即同步'}
        </button>
        <button type="button" onClick={closeIdentityPanel} className={BTN_GHOST}>
          收起
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * D5 切换账号（账号列表 + 退出登录）
 * ------------------------------------------------------------------ */
export function SwitchPanel({ ctx, onNotice }: PanelProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const logout = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await logoutAccount();
      onNotice('已退出登录（本机数据保留）');
      closeIdentityPanel();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-testid="profile-identity-form-switch" className="flex h-full flex-1 flex-col">
      <FormTitle>切换账号</FormTitle>
      <div className="flex flex-col gap-s1">
        <div
          className="flex min-h-[38px] items-center gap-s2 rounded-tile border border-line px-s2 text-meta text-ink-soft"
          data-testid="profile-account-row"
        >
          <span className="min-w-0 flex-1 truncate">{ctx.accountName ?? '本机'}</span>
          <span className="shrink-0 text-ink-muted">{ctx.snapshots.length} 个角色</span>
          <span className={CHIP_ON}>当前</span>
        </div>
      </div>
      {error ? <p className={ERROR}>{error}</p> : null}
      <div className="mt-auto pt-s3">
        <button
          type="button"
          disabled={busy}
          onClick={() => void logout()}
          data-testid="account-logout"
          className={`${BTN_GHOST} w-full disabled:opacity-60`}
        >
          {busy ? '退出中…' : '退出登录'}
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * D6 我的角色（点任意角色 chip 也进这里）
 * ------------------------------------------------------------------ */
export function RolesPanel({ ctx, onNotice }: PanelProps) {
  const notes = useRoleNotes();
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState('');
  const [helpOpen, setHelpOpen] = useState(false);
  const [uid, setUid] = useState('');
  const [noteDraft, setNoteDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const save = (gameId: number) => {
    setRoleNote(gameId, draft);
    setEditing(null);
    setDraft('');
  };

  const remove = async (role: AccountSnapshot) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await removeSnapshot(accountKeyOf(role));
      await refreshSnapshots();
      onNotice(`已删除角色 ${role.accountName}`);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  };

  /**
   * 手动添加角色（2026-11-29 用户确认保留）：
   * 站内没有按 UID 查角色名的接口，昵称统一用「角色 N」，不伪造等级；
   * 备注只写本机 localStorage（与「备注 / 改备注」同一份）。
   */
  const addRole = async () => {
    if (busy) return;
    const value = uid.trim();
    if (!/^\d{9}$/.test(value)) {
      setError('UID 要填 9 位数字');
      return;
    }
    const gameId = Number(value);
    if (ctx.snapshots.some((role) => role.gameId === gameId)) {
      setError('这个 UID 已经在角色列表里了');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const now = new Date().toISOString();
      await saveSnapshot({
        accountName: `角色 ${ctx.snapshots.length + 1}`,
        gameId,
        exportedAt: now,
        importedAt: now,
        pets: [],
        eggs: [],
      });
      if (noteDraft.trim()) setRoleNote(gameId, noteDraft);
      await refreshSnapshots();
      setUid('');
      setNoteDraft('');
      onNotice(`已添加角色 UID ${value}`);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-testid="profile-role-detail">
      <FormTitle>我的角色（{ctx.snapshots.length}）</FormTitle>
      <p className={`${META.replace('mt-s1', 'mb-s2')}`}>
        角色通过登录对应账号完成一次采集后添加；同一账号在不同设备的角色会自动云同步。
      </p>
      <div>
        {ctx.snapshots.length === 0 ? (
          <div className={`${ROW} text-ink-faint`}>还没有角色 · 采集一次后自动添加</div>
        ) : (
          ctx.snapshots.map((role, index) => {
            const note = notes[String(role.gameId)] ?? '';
            const isEditing = editing === index;
            return (
              <div
                key={`${role.gameId}-${index}`}
                className={`${ROW} flex-wrap`}
                data-testid={`profile-role-row-${index}`}
              >
                <span className="min-w-0 flex-1 truncate">
                  {note ? (
                    <>
                      {note} <span className="text-ink-faint">（{role.accountName}）</span>
                    </>
                  ) : (
                    role.accountName
                  )}{' '}
                  <span className="text-ink-faint">UID {role.gameId}</span>
                </span>
                {isEditing ? (
                  <>
                    <input
                      value={draft}
                      onChange={(event) => setDraft(event.target.value)}
                      placeholder="备注名"
                      aria-label={`${role.accountName} 备注名`}
                      className="min-h-6 w-20 rounded-chip border border-line px-1.5 text-caption"
                    />
                    <button
                      type="button"
                      onClick={() => save(role.gameId)}
                      className="inline-flex min-h-6 items-center rounded-chip border border-accent-line bg-accent-soft px-1.5 text-caption font-semibold text-accent-strong"
                    >
                      存
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setEditing(index);
                      setDraft(note);
                    }}
                    className="inline-flex min-h-6 shrink-0 items-center rounded-chip border border-line bg-surface px-1.5 text-caption text-ink-muted"
                  >
                    {note ? '改备注' : '备注'}
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void remove(role)}
                  className="inline-flex min-h-6 shrink-0 items-center rounded-chip border border-danger-line bg-surface px-1.5 text-caption text-danger disabled:opacity-60"
                >
                  删除
                </button>
              </div>
            );
          })
        )}
      </div>

      <div className="mt-s2 border-t border-line-soft pt-s2">
        <div className="flex items-center gap-s1">
          <span className="text-meta font-semibold text-ink-strong">添加角色</span>
          <button
            type="button"
            aria-label="添加角色怎么用"
            aria-expanded={helpOpen}
            onClick={() => setHelpOpen((value) => !value)}
            className="flex size-[18px] items-center justify-center rounded-full border border-line bg-surface text-caption font-bold text-ink-muted"
          >
            ?
          </button>
        </div>
        {helpOpen ? (
          <p className="mt-s1 rounded-tile bg-surface-sunken px-s2 py-s1 text-caption leading-relaxed text-ink-muted">
            用于恢复已删除的角色。删除后同一账号的云同步不会再自动加回，除非你在这里手动添加，或再采集导入。
          </p>
        ) : null}
        <div className="mt-s2">
          <label className={FIELD_LABEL} htmlFor="profile-role-uid">
            UID
          </label>
          <input
            id="profile-role-uid"
            value={uid}
            inputMode="numeric"
            onChange={(event) => setUid(event.target.value)}
            placeholder="9 位数字"
            className={INPUT}
          />
        </div>
        <div className="mt-s2">
          <label className={FIELD_LABEL} htmlFor="profile-role-note">
            备注名（可选）
          </label>
          <input
            id="profile-role-note"
            value={noteDraft}
            onChange={(event) => setNoteDraft(event.target.value)}
            placeholder="方便自己认，例如「大号」"
            className={INPUT}
          />
        </div>
        {error ? <p className={ERROR}>{error}</p> : null}
        <div className={ACTIONS}>
          <button
            type="button"
            disabled={busy}
            onClick={() => void addRole()}
            className={`${BTN_PRIMARY} disabled:opacity-60`}
          >
            添加角色
          </button>
          <button type="button" onClick={closeIdentityPanel} className={BTN_GHOST}>
            收起
          </button>
        </div>
      </div>
    </div>
  );
}
