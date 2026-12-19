import { useImportOutcome } from './importOutcomeStore';
import { isEavonOffline } from '../shared/eavonOffline';

export interface ImportOutcomeNoticeProps {
  /** 去身份卡里开同步 / 处理云端更新（没有登录入口时只展示文字） */
  onOpenSync?: () => void;
}

/**
 * 导入结果的一行提示（2026-11-29 Phase 1.5，原型 `identity-notice`）。
 *
 * 原型是一行 11px 细提示（`.notice`：accent-soft 底 + accent-line 描边 + 6px/8px 内边距），
 * 挂在身份卡里。文案只讲事实 + 给动作，不写「为什么不会更新」这类免责句。
 *
 * 2026-12-08 S35 小组下线：原来第三行「小组未更新 / 去小组查看」与「待结单」整块删除
 * （结单走的是需求中心，随小组认领一起下线）；现在只报「本机 / 私有云」两阶段。
 */
type NoticeTone = 'success' | 'warn' | 'error' | 'info';

const TONE_CLASS: Record<NoticeTone, string> = {
  success: 'border border-accent-line bg-accent-soft text-accent-strong',
  warn: 'border border-warn-line bg-warn-soft text-warn',
  error: 'border border-danger-line bg-danger-soft text-danger',
  info: 'border border-line bg-surface-sunken text-ink-soft',
};

const LINE =
  'flex items-center gap-s2 rounded-tile px-s2 py-1.5 text-meta leading-snug';

function NoticeLine({
  tone,
  text,
  action,
  testId,
}: {
  tone: NoticeTone;
  text: string;
  action?: { label: string; onClick: () => void; testId?: string };
  testId?: string;
}) {
  return (
    <div className={`${LINE} ${TONE_CLASS[tone]}`} data-testid={testId}>
      <span className="min-w-0 flex-1">{text}</span>
      {action ? (
        <button
          type="button"
          onClick={action.onClick}
          data-testid={action.testId}
          className="shrink-0 rounded-sm px-1 py-0.5 text-meta font-semibold underline-offset-2 transition-colors hover:underline active:bg-surface-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          {action.label}
        </button>
      ) : null}
    </div>
  );
}

/** 导入的两阶段分别反馈（2026-10-24）：本机 / 私有云。 */
export function ImportOutcomeNotice({ onOpenSync }: ImportOutcomeNoticeProps = {}) {
  const outcome = useImportOutcome();
  if (outcome.local === 'idle') return null;

  const local: { tone: NoticeTone; text: string } =
    outcome.local === 'importing'
      ? { tone: 'info', text: '正在保存到本机' }
      : outcome.local === 'failed'
        ? {
            tone: 'error',
            text: `导入失败${outcome.message ? ` · ${outcome.message}` : ''}`,
          }
        : {
            // 成功态只报事实（2026-11-29 用户要求）：不再拼文件名或解析过程说明。
            tone: 'success',
            text: '已保存到本机',
          };
  const cloud = {
    'not-enabled': { tone: 'info' as NoticeTone, text: '未开启私有同步', action: '去开启' },
    syncing: { tone: 'info' as NoticeTone, text: '正在同步私有云', action: null },
    synced: { tone: 'success' as NoticeTone, text: '私有云已同步', action: null },
    failed: { tone: 'warn' as NoticeTone, text: '私有云同步失败', action: '去处理' },
    conflict: { tone: 'warn' as NoticeTone, text: '云端有更新', action: '去处理' },
  }[outcome.cloud];
  // 离线自持包没有私有云同步：只显示本机那一行（已保存 / 失败 / 正在保存），不渲染「未开启私有同步」
  const offline = isEavonOffline();

  return (
    <div className="mt-s2 space-y-s1" data-testid="import-outcome">
      <NoticeLine tone={local.tone} text={local.text} testId="import-outcome-local" />
      {offline ? null : (
        <NoticeLine
          tone={cloud.tone}
          text={cloud.text}
          action={
            cloud.action && onOpenSync
              ? { label: cloud.action, onClick: onOpenSync, testId: 'import-outcome-sync' }
              : undefined
          }
        />
      )}
    </div>
  );
}
