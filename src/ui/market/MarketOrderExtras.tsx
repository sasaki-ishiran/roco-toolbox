import { useState } from 'react';
import type { MarketOrder } from '../../domain/market';
import type { MarketActions } from './MarketPage';
import { OnlineStatusBadge } from '../OnlineStatusBadge';
import { Button } from '../primitives/Button';
import { marketErrorText } from './marketServerModel';
import {
  DELIVERY_LIMITS,
  disputeReasonText,
  disputeStatusText,
  ratingLabelOf,
} from './marketUpgradeModel';

type OrderExtraActions = Pick<MarketActions, 'rate' | 'dispute' | 'orderNote'>;

const DISPUTE_REASONS = ['not_received', 'wrong_egg', 'other'] as const;
const RATINGS = ['good', 'neutral', 'bad'] as const;
const QUICK_NOTES = ['我现在可以送，你在吗', '请告诉我你在哪个家园', '已送出，请确认'] as const;

const pad = (value: number): string => String(value).padStart(2, '0');

const timeTextOf = (at: number | null | undefined): string => {
  if (!at) return '';
  const date = new Date(at);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

export interface MarketOrderExtrasProps {
  order: MarketOrder;
  side: 'buy' | 'sell';
  actions?: OrderExtraActions;
  /** 可选：对方游戏数字 UID（买方取卖家蛋快照 UID，卖方取买家收蛋信息中的 UID）。 */
  counterpartyUid?: string | null;
  /** 供测试或调用方注入当前时间（保留位，不参与纯展示）。 */
  now?: number;
}

/**
 * 2026-12-23 订单弹层扩展：买家收蛋信息快照、挂单说明、备注时间线、
 * 卖家快捷备注、买家申诉与评价。新动作都从可选 actions 读取，缺失时不渲染入口。
 */
export function MarketOrderExtras({ order, side, actions, counterpartyUid }: MarketOrderExtrasProps) {
  const [noteDraft, setNoteDraft] = useState('');
  const [noteError, setNoteError] = useState('');
  const [noteNotice, setNoteNotice] = useState('');
  const [disputeReason, setDisputeReason] = useState<'not_received' | 'wrong_egg' | 'other'>('not_received');
  const [disputeStatement, setDisputeStatement] = useState('');
  const [disputeError, setDisputeError] = useState('');
  const [disputeNotice, setDisputeNotice] = useState('');
  const [rating, setRating] = useState<'good' | 'neutral' | 'bad' | null>(null);
  const [ratingNote, setRatingNote] = useState('');
  const [ratingError, setRatingError] = useState('');
  const [ratingNotice, setRatingNotice] = useState('');
  const [pending, setPending] = useState<'note' | 'dispute' | 'rate' | null>(null);

  const notes = [...(order.notes ?? [])].sort((a, b) => a.createdAt - b.createdAt);
  const buyerRole = order.buyerRole?.trim() || '未填写';
  const buyerContact = order.buyerContact?.trim() || '未填写';
  const buyerNote = order.buyerNote?.trim() || '未填写';
  const listingNote = order.listingNote?.trim() || '';
  const canNote = side === 'sell' && typeof actions?.orderNote === 'function';
  const canDispute = side === 'buy' && order.status === 'delivered' && !order.dispute &&
    typeof actions?.dispute === 'function';
  const canRate = side === 'buy' && order.status === 'done' && order.kind !== 'free' &&
    order.price > 0 && !order.rated && typeof actions?.rate === 'function';

  const deliverNote = (raw: string): void => {
    const body = raw.trim();
    if (!body) {
      setNoteNotice('');
      setNoteError('请填写备注');
      return;
    }
    if (body.length > DELIVERY_LIMITS.orderNote) {
      setNoteNotice('');
      setNoteError(`备注最多 ${DELIVERY_LIMITS.orderNote} 字`);
      return;
    }
    if (!actions?.orderNote || pending) return;
    setNoteError('');
    setNoteNotice('');
    try {
      const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard;
      if (clipboard && typeof clipboard.writeText === 'function') {
        void clipboard.writeText(body).catch(() => undefined);
      }
    } catch {
      // 剪贴板不可用时仍继续记入订单
    }
    setPending('note');
    void actions.orderNote(order.id, body)
      .then(() => {
        setNoteNotice('已记入订单并提醒买家');
        setNoteDraft('');
      })
      .catch((failure: unknown) => setNoteError(marketErrorText(failure)))
      .finally(() => setPending(null));
  };

  const submitDispute = (): void => {
    const statement = disputeStatement.trim();
    if (statement.length > DELIVERY_LIMITS.disputeStatement) {
      setDisputeNotice('');
      setDisputeError(`申诉陈述最多 ${DELIVERY_LIMITS.disputeStatement} 字`);
      return;
    }
    if (!actions?.dispute || pending) return;
    setDisputeError('');
    setDisputeNotice('');
    setPending('dispute');
    void actions.dispute(order.id, disputeReason, statement || undefined)
      .then(() => setDisputeNotice('已提交申诉，等待管理员处理'))
      .catch((failure: unknown) => setDisputeError(marketErrorText(failure)))
      .finally(() => setPending(null));
  };

  const submitRating = (): void => {
    const note = ratingNote.trim();
    if (!rating) {
      setRatingNotice('');
      setRatingError('请选择评价');
      return;
    }
    if (note.length > DELIVERY_LIMITS.ratingNote) {
      setRatingNotice('');
      setRatingError(`评价备注最多 ${DELIVERY_LIMITS.ratingNote} 字`);
      return;
    }
    if (!actions?.rate || pending) return;
    setRatingError('');
    setRatingNotice('');
    setPending('rate');
    void actions.rate(order.id, rating, note || undefined)
      .then(() => setRatingNotice('已提交评价'))
      .catch((failure: unknown) => setRatingError(marketErrorText(failure)))
      .finally(() => setPending(null));
  };

  return (
    <div className="flex flex-col gap-2" data-testid="market-order-extras">
      <section className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[11px] leading-4" data-testid="market-order-delivery-info">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <strong className="text-slate-800">买家收蛋信息</strong>
          <OnlineStatusBadge
            uid={counterpartyUid}
            compact
            testId="market-order-online-status"
          />
        </div>
        <dl className="mt-1 flex flex-col gap-0.5">
          <div className="flex gap-1.5">
            <dt className="shrink-0 text-slate-500">收蛋角色</dt>
            <dd className="min-w-0 break-words text-slate-700" data-testid="market-order-buyer-role">{buyerRole}</dd>
          </div>
          <div className="flex gap-1.5">
            <dt className="shrink-0 text-slate-500">联系说明</dt>
            <dd className="min-w-0 break-words text-slate-700" data-testid="market-order-buyer-contact">{buyerContact}</dd>
          </div>
          <div className="flex gap-1.5">
            <dt className="shrink-0 text-slate-500">给卖家留言</dt>
            <dd className="min-w-0 break-words text-slate-700" data-testid="market-order-buyer-note">{buyerNote}</dd>
          </div>
        </dl>
      </section>

      {listingNote ? (
        <section className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[11px] leading-4" data-testid="market-order-listing-note">
          <strong className="block text-slate-800">挂单说明</strong>
          <p className="mt-0.5 break-words text-slate-700">{listingNote}</p>
        </section>
      ) : null}

      {canNote ? (
        <section className="rounded-lg border border-slate-200 bg-white px-2 py-1.5" data-testid="market-order-seller-note">
          <strong className="block text-[11px] text-slate-800">快捷备注</strong>
          <div className="mt-1 flex flex-wrap gap-1">
            {QUICK_NOTES.map((text, index) => (
              <button
                key={text}
                type="button"
                data-testid={`market-order-note-quick-${index}`}
                disabled={pending !== null}
                onClick={() => deliverNote(text)}
                className="min-h-[24px] rounded-md border border-slate-200 bg-slate-50 px-1.5 text-[10.5px] text-slate-700 disabled:opacity-50"
              >
                {text}
              </button>
            ))}
          </div>
          <div className="mt-1 flex items-center gap-1">
            <input
              type="text"
              aria-label="订单备注"
              data-testid="market-order-note-input"
              value={noteDraft}
              placeholder="写给对方的订单备注"
              onChange={(event) => {
                const value = event.target.value;
                setNoteDraft(value);
                setNoteNotice('');
                setNoteError(value.trim().length > DELIVERY_LIMITS.orderNote
                  ? `备注最多 ${DELIVERY_LIMITS.orderNote} 字`
                  : '');
              }}
              className="min-h-[28px] min-w-0 flex-1 rounded-md border border-slate-200 px-1.5 text-[11px] text-slate-700 focus:border-emerald-400 focus:outline-none"
            />
            <Button
              size="sm"
              data-testid="market-order-note-submit"
              disabled={pending !== null}
              onClick={() => deliverNote(noteDraft)}
            >
              记入订单
            </Button>
          </div>
          <div className="mt-0.5 flex items-center justify-between gap-2">
            <span className="text-[10px] text-slate-500">点快捷语或输入后记入订单，同时复制到剪贴板</span>
            <span className="shrink-0 text-[10px] tabular-nums text-slate-500">
              {`${noteDraft.trim().length}/${DELIVERY_LIMITS.orderNote}`}
            </span>
          </div>
          {noteError ? (
            <p role="alert" data-testid="market-order-note-error" className="mt-0.5 text-[10px] text-rose-600">{noteError}</p>
          ) : null}
          {noteNotice ? (
            <p role="status" data-testid="market-order-note-notice" className="mt-0.5 text-[10px] text-emerald-700">{noteNotice}</p>
          ) : null}
        </section>
      ) : null}

      {order.dispute ? (
        <section className="rounded-lg border border-rose-200 bg-rose-50 px-2 py-1.5 text-[11px] leading-4" data-testid="market-order-dispute-view">
          <div className="flex flex-wrap items-center gap-1.5">
            <strong className="text-rose-800">争议进度</strong>
            <span className="rounded bg-white px-1 text-[10px] text-rose-700" data-testid="market-order-dispute-status">
              {disputeStatusText(order.dispute.status)}
            </span>
          </div>
          <p className="mt-0.5 text-slate-700">
            <span className="text-slate-500">原因</span>
            {' · '}
            <span data-testid="market-order-dispute-reason-text">{disputeReasonText(order.dispute.reason)}</span>
          </p>
          {order.dispute.statement ? (
            <p className="mt-0.5 break-words text-slate-700" data-testid="market-order-dispute-statement-text">
              {order.dispute.statement}
            </p>
          ) : null}
          <p className="mt-0.5 tabular-nums text-slate-600">{`发起 ${timeTextOf(order.dispute.createdAt)}`}</p>
          {order.dispute.resolvedAt ? (
            <p className="tabular-nums text-slate-600">{`处理 ${timeTextOf(order.dispute.resolvedAt)}`}</p>
          ) : null}
          {order.dispute.resolutionNote ? (
            <p className="mt-0.5 break-words text-slate-700" data-testid="market-order-dispute-resolution">
              {order.dispute.resolutionNote}
            </p>
          ) : null}
        </section>
      ) : null}

      {canDispute ? (
        <section className="rounded-lg border border-slate-200 bg-white px-2 py-1.5" data-testid="market-order-dispute-form">
          <strong className="block text-[11px] text-slate-800">申请申诉</strong>
          <div className="mt-1 flex flex-wrap gap-2" role="radiogroup" aria-label="申诉原因">
            {DISPUTE_REASONS.map((reason) => (
              <label key={reason} className="flex items-center gap-1 text-[11px] text-slate-700">
                <input
                  type="radio"
                  name={`dispute-reason-${order.id}`}
                  value={reason}
                  data-testid={`market-order-dispute-reason-${reason}`}
                  checked={disputeReason === reason}
                  disabled={pending !== null}
                  onChange={() => setDisputeReason(reason)}
                />
                {disputeReasonText(reason)}
              </label>
            ))}
          </div>
          <textarea
            aria-label="申诉陈述"
            data-testid="market-order-dispute-statement"
            value={disputeStatement}
            rows={2}
            placeholder="写清具体情况（选填）"
            onChange={(event) => {
              const value = event.target.value;
              setDisputeStatement(value);
              setDisputeNotice('');
              setDisputeError(value.trim().length > DELIVERY_LIMITS.disputeStatement
                ? `申诉陈述最多 ${DELIVERY_LIMITS.disputeStatement} 字`
                : '');
            }}
            className="mt-1 w-full resize-none rounded-md border border-slate-200 px-1.5 py-1 text-[11px] text-slate-700 focus:border-emerald-400 focus:outline-none"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] tabular-nums text-slate-500">
              {`${disputeStatement.trim().length}/${DELIVERY_LIMITS.disputeStatement}`}
            </span>
            <Button
              size="sm"
              data-testid="market-order-dispute-submit"
              disabled={pending !== null}
              onClick={submitDispute}
            >
              提交申诉
            </Button>
          </div>
          {disputeError ? (
            <p role="alert" data-testid="market-order-dispute-error" className="mt-0.5 text-[10px] text-rose-600">{disputeError}</p>
          ) : null}
          {disputeNotice ? (
            <p role="status" data-testid="market-order-dispute-notice" className="mt-0.5 text-[10px] text-emerald-700">{disputeNotice}</p>
          ) : null}
        </section>
      ) : null}

      {canRate ? (
        <section className="rounded-lg border border-slate-200 bg-white px-2 py-1.5" data-testid="market-order-rating">
          <strong className="block text-[11px] text-slate-800">评价这次交易</strong>
          <div className="mt-1 flex flex-wrap gap-1">
            {RATINGS.map((value) => (
              <button
                key={value}
                type="button"
                data-testid={`market-order-rate-${value}`}
                aria-pressed={rating === value}
                disabled={pending !== null}
                onClick={() => {
                  setRating(value);
                  setRatingNotice('');
                  setRatingError('');
                }}
                className={`min-h-[24px] rounded-md border px-2 text-[10.5px] disabled:opacity-50 ${
                  rating === value
                    ? 'border-emerald-500 bg-emerald-50 font-semibold text-emerald-700'
                    : 'border-slate-200 bg-white text-slate-600'
                }`}
              >
                {ratingLabelOf(value)}
              </button>
            ))}
          </div>
          <div className="mt-1 flex items-center gap-1">
            <input
              type="text"
              aria-label="评价备注"
              data-testid="market-order-rate-note"
              value={ratingNote}
              placeholder="补充评价（选填）"
              onChange={(event) => {
                const value = event.target.value;
                setRatingNote(value);
                setRatingNotice('');
                setRatingError(value.trim().length > DELIVERY_LIMITS.ratingNote
                  ? `评价备注最多 ${DELIVERY_LIMITS.ratingNote} 字`
                  : '');
              }}
              className="min-h-[28px] min-w-0 flex-1 rounded-md border border-slate-200 px-1.5 text-[11px] text-slate-700 focus:border-emerald-400 focus:outline-none"
            />
            <Button
              size="sm"
              data-testid="market-order-rate-submit"
              disabled={pending !== null}
              onClick={submitRating}
            >
              提交评价
            </Button>
          </div>
          <div className="mt-0.5 flex justify-end">
            <span className="text-[10px] tabular-nums text-slate-500">
              {`${ratingNote.trim().length}/${DELIVERY_LIMITS.ratingNote}`}
            </span>
          </div>
          {ratingError ? (
            <p role="alert" data-testid="market-order-rate-error" className="mt-0.5 text-[10px] text-rose-600">{ratingError}</p>
          ) : null}
          {ratingNotice ? (
            <p role="status" data-testid="market-order-rate-notice" className="mt-0.5 text-[10px] text-emerald-700">{ratingNotice}</p>
          ) : null}
        </section>
      ) : null}

      {notes.length > 0 ? (
        <section className="rounded-lg border border-slate-200 bg-white px-2 py-1.5" data-testid="market-order-notes">
          <strong className="block text-[11px] text-slate-800">订单备注记录</strong>
          <ol className="mt-1 flex flex-col gap-1">
            {notes.map((note) => (
              <li key={note.id} data-testid="market-order-note" className="rounded-md bg-slate-50 px-1.5 py-1 text-[11px] leading-4">
                <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500">
                  <span>{note.authorSide === 'sell' ? '卖家' : '买家'}</span>
                  <span className="tabular-nums">{timeTextOf(note.createdAt)}</span>
                </div>
                <p className="mt-0.5 break-words text-slate-700">{note.body}</p>
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </div>
  );
}
