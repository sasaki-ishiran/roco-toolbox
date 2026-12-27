import { useEffect, useRef, useState } from 'react';
import { track } from '../../../api/analytics';
import {
  createBotPointsBindCode,
  fetchBotPointsBinding,
  unbindBotPoints,
  type BotPointsBindCode,
} from '../../../api/botPoints';
import { marketErrorText } from '../../market/marketServerModel';

const BTN =
  'inline-flex min-h-8 w-full items-center justify-center rounded-tile border border-accent bg-accent px-s2 text-meta font-semibold text-on-accent transition-colors active:opacity-80 disabled:opacity-60';
const BTN_GHOST =
  'inline-flex min-h-6 shrink-0 items-center justify-center rounded-md border border-line bg-surface px-2 text-caption font-semibold text-ink-muted transition-colors active:bg-surface-sunken disabled:opacity-60';

interface BindingView {
  bound: boolean;
  qqUserId?: string;
}

function shortQq(qqUserId: string | undefined): string {
  const value = (qqUserId ?? '').trim();
  if (!value) return '';
  return value.length > 6 ? `尾号 ${value.slice(-4)}` : value;
}

function BotPointsBindSectionInner({ accountId }: { accountId: string }) {
  const [binding, setBinding] = useState<BindingView | null>(null);
  const [code, setCode] = useState<BotPointsBindCode | null>(null);
  const [confirmingUnbind, setConfirmingUnbind] = useState(false);
  const [copied, setCopied] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let alive = true;
    setBinding(null);
    setCode(null);
    setConfirmingUnbind(false);
    setCopied(false);
    setError('');
    fetchBotPointsBinding()
      .then((next) => {
        if (!alive) return;
        setBinding(next.bound ? { bound: true, qqUserId: next.qqUserId ?? '' } : { bound: false });
      })
      .catch((failure: unknown) => {
        if (!alive) return;
        setBinding({ bound: false });
        setError(marketErrorText(failure));
      });
    return () => {
      alive = false;
    };
  }, [accountId]);

  useEffect(
    () => () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    },
    [],
  );

  const bound = binding?.bound === true;
  const command = code ? `rc绑定小布 ${code.code}` : '';

  const generate = () => {
    if (pending) return;
    setPending(true);
    setError('');
    setConfirmingUnbind(false);
    setCopied(false);
    createBotPointsBindCode()
      .then((next) => {
        setCode(next);
        track('bot_bind_code_create');
      })
      .catch((failure: unknown) => setError(marketErrorText(failure)))
      .finally(() => setPending(false));
  };

  const copyCommand = () => {
    if (!command) return;
    const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard;
    if (!clipboard || typeof clipboard.writeText !== 'function') {
      setError('复制失败，请手动选择命令');
      return;
    }
    void clipboard
      .writeText(command)
      .then(() => {
        setError('');
        setCopied(true);
        if (copyTimer.current) clearTimeout(copyTimer.current);
        copyTimer.current = setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => setError('复制失败，请手动选择命令'));
  };

  const unbind = () => {
    if (pending) return;
    if (!confirmingUnbind) {
      setConfirmingUnbind(true);
      return;
    }
    setPending(true);
    setError('');
    unbindBotPoints()
      .then(() => {
        setBinding({ bound: false });
        setCode(null);
        setConfirmingUnbind(false);
        track('bot_unbind');
      })
      .catch((failure: unknown) => setError(marketErrorText(failure)))
      .finally(() => setPending(false));
  };

  const qqTail = shortQq(binding?.qqUserId);

  return (
    <div
      data-testid="profile-bot-points"
      onClick={(event) => event.stopPropagation()}
      className="mt-1.5 flex w-full flex-col items-center"
    >
      {bound ? (
        <div data-testid="bot-points-bound" className="flex flex-col items-center gap-1">
          <p
            data-testid="bot-points-bound-qq"
            className="max-w-full truncate text-caption text-ink-muted"
          >
            已绑小阿布{qqTail ? ` · QQ ${qqTail}` : ''}
          </p>
          <div className="flex items-center justify-center gap-1">
            <button
              type="button"
              data-testid="bot-points-rebind"
              disabled={pending}
              onClick={generate}
              className={BTN_GHOST}
            >
              换绑
            </button>
            <button
              type="button"
              data-testid="bot-points-unbind"
              disabled={pending}
              onClick={unbind}
              className={BTN_GHOST}
            >
              {confirmingUnbind ? '确认解绑' : '解绑'}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex w-full items-center justify-center">
          <button
            type="button"
            data-testid="bot-points-generate"
            disabled={pending}
            onClick={generate}
            className={BTN}
          >
            绑定小阿布
          </button>
        </div>
      )}

      {code ? (
        <div data-testid="bot-points-code-box" className="mt-1 w-full rounded-md bg-accent-soft p-1.5">
          <p
            data-testid="bot-points-code"
            className="text-meta font-semibold tracking-wide text-accent-strong"
          >
            {code.code}
          </p>
          <p className="text-caption text-ink-muted">10 分钟内有效</p>
          <code
            data-testid="bot-points-command"
            className="mt-0.5 block truncate text-caption text-ink"
          >
            {command}
          </code>
          <button
            type="button"
            data-testid="bot-points-copy"
            onClick={copyCommand}
            className={`${BTN_GHOST} mt-1 w-full`}
          >
            {copied ? '已复制' : '复制命令'}
          </button>
        </div>
      ) : null}

      {error ? (
        <p role="alert" data-testid="bot-points-error" className="mt-1 text-center text-caption text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** 「积分」卡片上的小阿布绑定区块；未登录不显示。 */
export function BotPointsBindSection({ accountId }: { accountId: string | null }) {
  if (!accountId) return null;
  return <BotPointsBindSectionInner accountId={accountId} />;
}
