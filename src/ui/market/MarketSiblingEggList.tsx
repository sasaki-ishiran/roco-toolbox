import { useState } from 'react';
import { GREEN_NEST_ICON } from '../../domain/petIcons';
import type { WorkflowEgg } from '../../shared/eggWorkflow';
import { EggArt } from '../plan/EggStockPanel';
import type { BuyerRow } from './marketBuyerModel';

/**
 * 同类型的其他蛋（2027-01-01 蛋详情定稿）：从价格小标签条改为简略蛋列表。
 *
 * - 每行一只蛋（不是卖家），顺序由调用方沿用 siblingsOf（可买价升 → 自己的上架 → 已被下单）；
 * - 行内只留买蛋必要信息：蛋名、价格、性格/体型/声音（缺失写 —）、绿窝/放心买、
 *   身高/体重、卖家名 + 好评率（或新卖家）、自己上架/已被下单状态；
 * - 获取时间、标注来源、成交笔数、在售数、常在时段、卖家说明、查在线都不在行内，
 *   选中该蛋后在上方蛋详情/卖家卡里看；
 * - 默认最多 3 只，超过时给「查看全部 N 只同类型蛋」。
 */
export interface MarketSiblingEggItem {
  row: BuyerRow;
  /** 售价（分）；free 为 true 时不显示数字，只写「免费送」。 */
  price: number;
  free: boolean;
  /** 好评率摘要：`好评率 98%` / `新卖家 · 暂无评价`。 */
  trustLabel: string;
}

export interface MarketSiblingEggListProps {
  /** 不含当前选中的蛋（同类型其他蛋）。 */
  items: readonly MarketSiblingEggItem[];
  currentId: string;
  onSelect: (eggId: string) => void;
  limit?: number;
}

function heightTextOf(egg: WorkflowEgg): string {
  return typeof egg.heightCm === 'number' && Number.isFinite(egg.heightCm)
    ? `${(egg.heightCm / 100).toFixed(2)} m`
    : '—';
}

function weightTextOf(egg: WorkflowEgg): string {
  return typeof egg.weightGrams === 'number' && Number.isFinite(egg.weightGrams)
    ? `${(egg.weightGrams / 1000).toFixed(2)} kg`
    : '—';
}

export function MarketSiblingEggList({
  items,
  currentId,
  onSelect,
  limit = 3,
}: MarketSiblingEggListProps) {
  const [expanded, setExpanded] = useState(false);
  if (items.length === 0) return null;
  const visible = expanded ? items : items.slice(0, limit);
  const allActive = items.every((item) => item.row.status === 'active');
  const note = `${items.length} 只${allActive && items.length > 1 ? ' · 价格从低到高' : ''}`;
  return (
    <section
      className="mp1-sec mp1-sib-sec"
      data-ann="sibling-list"
      data-testid="sibling-list"
      data-current-id={currentId}
      aria-label={`${items[0]?.row.species ?? ''}同类型的其他蛋`}
    >
      <div className="mp1-sec-head">
        <h3>同类型的其他蛋</h3>
        <span className="mp1-sec-note" data-testid="sibling-list-note">{note}</span>
      </div>
      <div className="mp1-sib-list">
        {visible.map(({ row, price, free, trustLabel }) => {
          const nature = row.nature.trim();
          const body = row.body.trim();
          const voice = row.voice.trim();
          const priceText = free ? '免费送' : `${price} 分`;
          const statusText = row.status === 'own'
            ? '，我的上架'
            : row.status === 'ordered'
              ? '，已被下单'
              : '';
          return (
            <button
              key={row.id}
              type="button"
              className="mp1-sib-row"
              data-testid={`sib-${row.id}`}
              aria-label={`切换到 ${row.species}，${priceText}，卖家 ${row.seller}${statusText}`}
              onClick={() => onSelect(row.id)}
            >
              <span className="mp1-sib-egg">
                <EggArt eggGameId={row.eggGameId} name={row.species} size={30} />
              </span>
              <span className="mp1-sib-row-main">
                <span className="mp1-sib-head">
                  <span className="mp1-sib-name">{row.species}</span>
                  <span className="mp1-sib-seller" data-testid={`sib-${row.id}-seller`}>
                    {`卖家 ${row.seller} · ${trustLabel}`}
                  </span>
                  <span
                    className={`mp1-sib-price${free ? ' mp1-free' : ''}`}
                    data-testid={`sib-${row.id}-price`}
                  >
                    {free ? '免费送' : <><b>{price}</b>{' '}分</>}
                  </span>
                </span>
                <span className="mp1-sib-attrs">
                  <span
                    className={`mp1-sib-chip mp1-sib-c-nature${nature ? '' : ' mp1-missing'}`}
                    data-testid={`sib-${row.id}-nature`}
                  >
                    {`性格 ${nature || '—'}`}
                  </span>
                  <span
                    className={`mp1-sib-chip mp1-sib-c-body${body ? '' : ' mp1-missing'}`}
                    data-testid={`sib-${row.id}-body`}
                  >
                    {`体型 ${body || '—'}`}
                  </span>
                  <span
                    className={`mp1-sib-chip mp1-sib-c-voice${voice ? '' : ' mp1-missing'}`}
                    data-testid={`sib-${row.id}-voice`}
                  >
                    {`声音 ${voice || '—'}`}
                  </span>
                  {row.green ? (
                    <span className="mp1-sib-chip mp1-sib-c-green" data-testid={`sib-${row.id}-green`}>
                      <img src={GREEN_NEST_ICON} alt="" />绿窝
                    </span>
                  ) : null}
                  {row.system ? (
                    <span className="mp1-sib-chip mp1-sib-c-sys" data-testid={`sib-${row.id}-system`}>
                      放心买
                    </span>
                  ) : null}
                  {row.status === 'own' ? (
                    <span className="mp1-sib-chip mp1-sib-c-own" data-testid={`sib-${row.id}-own`}>
                      我的上架
                    </span>
                  ) : null}
                  {row.status === 'ordered' ? (
                    <span className="mp1-sib-chip mp1-sib-c-ordered" data-testid={`sib-${row.id}-ordered`}>
                      已被下单
                    </span>
                  ) : null}
                </span>
                <span className="mp1-sib-size">
                  <span>{`身高 ${heightTextOf(row.egg)}`}</span>
                  <span>{`体重 ${weightTextOf(row.egg)}`}</span>
                </span>
              </span>
              <span className="mp1-sib-switch" aria-hidden="true">切换 ›</span>
            </button>
          );
        })}
      </div>
      {items.length > limit ? (
        <button
          type="button"
          className="mp1-sib-more"
          data-testid="sibling-list-more"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? '收起同类型蛋' : `查看全部 ${items.length} 只同类型蛋`}
        </button>
      ) : null}
    </section>
  );
}
