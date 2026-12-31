import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { track } from '../../api/analytics';
import { SIGN_IN_POINTS } from '../../domain/market';
import type { PetTag } from '../../domain/petFilters';
import {
  GREEN_NEST_ICON,
  bodyMedalIconByLabel,
  voiceMedalIconByLabel,
} from '../../domain/petIcons';
import { allNatureNames, eggGroupNames, species, targetNaturePool } from '../../data/catalog';
import type { EggParentInfo } from '../../shared/eggMatching';
import type { WorkflowEgg } from '../../shared/eggWorkflow';
import { FilterAccordion } from '../FilterAccordion';
import { FilterPanel } from '../primitives/FilterPanel';
import { FilterOptionRow } from '../primitives/FilterOptionRow';
import { NatureFilterPanel } from '../primitives/NatureFilterPanel';
import { PetAvatar } from '../PetAvatar';
import { formatEggObtainedAtFull } from '../plan/eggTime';
import { EggArt } from '../plan/EggStockPanel';
import { useLockBodyScroll } from '../primitives/useLockBodyScroll';
import type { MarketListing } from '../../api/market';
import { marketErrorText } from './marketServerModel';
import { takeMarketIntent } from './marketIntent';
import { SellerProfileSheet } from './SellerProfileSheet';
import { extractGameUid } from '../../api/onlineStatus';
import {
  DELIVERY_LIMITS,
  listingKindOf,
  listingOf,
  priceReferenceText,
  readDeliveryDraft,
  saveDeliveryDraft,
  sellerStatsOf,
  sellerTrustText,
  validateDeliveryDraft,
  type DeliveryDraft,
} from './marketUpgradeModel';
import {
  BUYER_BODY_OPTIONS,
  BUYER_DEADLINE_72H_MS,
  BUYER_SORTS,
  BUYER_VOICE_OPTIONS,
  buyerDeadlineText,
  buyerFilterCount,
  buyerSummaryText,
  buildBuyerGroups,
  buildBuyerRows,
  defaultPickOf,
  emptyBuyerFilters,
  groupPriceRangeText,
  matchesBuyerFilters,
  otherActiveOf,
  sellerActiveCount,
  siblingsOf,
  type BuyerFilters,
  type BuyerGroup,
  type BuyerRow,
  type BuyerSort,
} from './marketBuyerModel';
import type { MarketData } from './marketModel';
import './MarketBuyerP1.css';

/**
 * 集市买方体验 P1（2026-12-21，T-20261220-18）。
 *
 * 按已确认原型 `docs/prototypes/market-buyer-2026-12-20.html` 实现：
 * 逛（2 列买蛋比较卡）→ 看一只（同一底部弹层：蛋信息 / 母本+全部父本平铺 / 底部动作）
 * → 确认购买（同弹层 mode=confirm）→ 下单成功（同弹层 mode=success）。
 *
 * 只读真实 `MarketPage` 的 data / eggs / actions：服务端模式走 `actions.buy` / `actions.signIn`
 * 与 `MarketPane` 的既有服务端通路；本地演示模式（无 actions / 无积分）只读展示并给登录原因。
 * 不出现购物车 / 游客只读 / 卖家口碑 / 订单状态机（D-01..D-04 本版不做）。
 */

export type MarketSheetMode = 'detail' | 'confirm' | 'success';

/** 仅本地预览夹具用：首帧直接落到某个状态（真实 App 不传）。 */
export interface MarketBuyerInitialState {
  collapsed?: boolean;
  query?: string;
  sheetEggId?: string;
  sheetMode?: MarketSheetMode;
}

export interface MarketBuyerActions {
  buy: (
    egg: WorkflowEgg,
    delivery?: { buyerRole: string; buyerContact?: string; buyerNote?: string },
  ) => Promise<void>;
  signIn: () => Promise<void>;
}

export interface MarketBuyerP1Props {
  data: MarketData;
  eggs: readonly WorkflowEgg[];
  me: string;
  now: number;
  /** 服务端可用余额；本地演示/未登录 = null，顶部写「—」且不可购买。 */
  available: number | null;
  settling: number | null;
  signed: boolean;
  loggedIn: boolean;
  busy: boolean;
  actions?: MarketBuyerActions;
  initialState?: MarketBuyerInitialState;
}

interface PurchaseSnapshot {
  species: string;
  price: number;
  deadlineAt: number;
  kind: 'points' | 'free';
}

interface SheetState {
  eggId: string;
  mode: MarketSheetMode;
  purchase?: PurchaseSnapshot;
}

interface DeliveryErrors {
  roleError: string;
  contactError: string;
  noteError: string;
}

const EMPTY_DELIVERY_ERRORS: DeliveryErrors = {
  roleError: '',
  contactError: '',
  noteError: '',
};

function EggWrap({
  eggGameId,
  name,
  green,
  size = 'md',
}: {
  eggGameId: number;
  name: string;
  green: boolean;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}) {
  const px = size === 'sm' ? 30 : size === 'lg' ? 48 : size === 'xl' ? 56 : 36;
  return (
    <span className={`mp1-egg-wrap mp1-${size}`}>
      <EggArt eggGameId={eggGameId} name={name} size={px} />
      {green ? <img className="mp1-nest-mark" src={GREEN_NEST_ICON} alt="绿窝" /> : null}
    </span>
  );
}

/**
 * 比较卡上的奖牌：只画图标，不再把奖牌名重复写一遍（T-20261220-23）。
 * 可读名称保留在 `alt` / `title`；缺失时只留短横占位，不输出奖牌名。
 */
function CompareMedalIcon({ label, testId }: { label: string | null; testId: string }) {
  if (!label) {
    return <span className="mp1-cc-medal mp1-missing" data-testid={testId} aria-label="未记录" title="未记录">—</span>;
  }
  const src = bodyMedalIconByLabel(label) ?? voiceMedalIconByLabel(label);
  return (
    <span className="mp1-cc-medal" data-testid={testId} title={label}>
      {src ? <img src={src} alt={label} /> : <span className="mp1-missing" aria-hidden="true">·</span>}
    </span>
  );
}

/** 详情里的奖牌：图标 + 名称；空值写「未记录」（信息完整保留，供不丢详情信息）。 */
export function DetailMedal({ label, testId }: { label: string | null; testId: string }) {
  if (!label) {
    return (
      <span className={`mp1-info-medal mp1-missing`} data-testid={testId}>
        未记录
      </span>
    );
  }
  const src = bodyMedalIconByLabel(label) ?? voiceMedalIconByLabel(label);
  return (
    <span className="mp1-info-medal" data-testid={testId}>
      {src ? <img src={src} alt="" /> : null}
      {label}
    </span>
  );
}

function CompareCard({
  group,
  kindOf,
  onOpen,
}: {
  group: BuyerGroup;
  kindOf: (eggId: string) => 'points' | 'free';
  onOpen: () => void;
}) {
  const activeRows = group.rows.filter((row) => row.status === 'active');
  const baseRows = activeRows.length > 0 ? activeRows : group.rows;
  const freeRows = activeRows.filter((row) => kindOf(row.id) === 'free');
  const paidRows = baseRows.filter((row) => kindOf(row.id) !== 'free');
  const hasFree = freeRows.length > 0;
  const paidMin = paidRows.length > 0 ? Math.min(...paidRows.map((row) => row.price)) : null;
  const paidMax = paidRows.length > 0 ? Math.max(...paidRows.map((row) => row.price)) : null;
  const paidRange = paidMin == null || paidMax == null
    ? ''
    : paidMin === paidMax
      ? `${paidMin} 分`
      : `${paidMin}–${paidMax} 分`;
  const minText = hasFree
    ? paidRange
      ? `免费送，另有付费 ${paidRange}`
      : '免费送'
    : group.minPrice == null
      ? '暂无可买'
      : `${group.minPrice} 分起，${groupPriceRangeText(group)}`;
  const rangeText = hasFree
    ? paidRange
      ? `另有付费 ${paidRange}`
      : '全部免费送'
    : groupPriceRangeText(group);
  return (
    <button
      type="button"
      className="mp1-compare-card"
      data-testid="compare-card"
      data-species={group.species}
      data-ann={`compare-card-${group.species}`}
      aria-label={`${group.species}，在售 ${group.count} 颗，${minText}。点击看可买的蛋`}
      onClick={onOpen}
    >
      <div className="mp1-cc-head">
        <EggWrap eggGameId={group.eggGameId} name={group.species} green={false} size="sm" />
        <div className="mp1-cc-title">
          <span className="mp1-cc-name">{group.species}</span>
          <span className="mp1-cc-count">在售 {group.count} 颗</span>
        </div>
      </div>
      <div className="mp1-cc-price-row">
        {hasFree ? (
          <span className="mp1-cc-min mp1-cc-free" data-testid="compare-card-free">免费送</span>
        ) : (
          <>
            <span className="mp1-cc-min">{group.minPrice == null ? '—' : group.minPrice}</span>
            {group.minPrice == null ? null : <span className="mp1-cc-unit">{' 分起'}</span>}
          </>
        )}
      </div>
      <div className="mp1-cc-range">{rangeText}</div>
      <div className="mp1-cc-natures">
        {group.naturesTop.map(([nature, count]) => (
          <span key={nature} className="mp1-chip mp1-nature">
            {nature}
            {count > 1 ? ` ×${count}` : ''}
          </span>
        ))}
        {group.naturesMore > 0 ? <span className="mp1-chip mp1-muted">+{group.naturesMore}</span> : null}
      </div>
      <div className="mp1-cc-quals">
        <div className="mp1-cc-medals">
          <CompareMedalIcon label={group.body} testId="compare-card-medal-body" />
          {group.body && group.voice ? <span className="mp1-gap" /> : null}
          <CompareMedalIcon label={group.voice} testId="compare-card-medal-voice" />
        </div>
      </div>
      <div className="mp1-cc-trust">
        <span className="mp1-trust mp1-sys">放心买 <b>{group.systemCount}</b></span>
        <span className="mp1-trust mp1-green"><img src={GREEN_NEST_ICON} alt="" />绿窝 <b>{group.greenCount}</b></span>
        <span className="mp1-trust">卖家 <b>{group.sellerCount}</b></span>
      </div>
    </button>
  );
}

function voiceLabelOfDb(db: number | null | undefined): string | null {
  if (db == null || !Number.isFinite(db)) return null;
  if (db >= 90) return '婉转声';
  if (db <= -90) return '粗嗓门';
  return null;
}

function ParentSlot({
  role,
  pet,
  female,
  index,
}: {
  role: string;
  pet?: EggParentInfo;
  female: boolean;
  index: number;
}) {
  if (!pet) {
    return (
      <div className="mp1-parent-slot">
        <div className="mp1-slot-role">{role}</div>
        <div className="mp1-pet-card mp1-empty" data-ann={`parent-missing-${index}`} data-testid="pairing-pet-card-missing">
          未记录
        </div>
      </div>
    );
  }
  const groups = (species.find((entry) => entry.gameId === pet.gameId)?.eggGroups ?? [])
    .map((id) => (eggGroupNames as Record<number, string>)[id])
    .filter((name): name is string => Boolean(name));
  const bodyLabel = pet.body && pet.body !== 'unknown' ? pet.body : '';
  const bodySrc = bodyLabel ? bodyMedalIconByLabel(bodyLabel) : null;
  const voiceLabel = voiceLabelOfDb(pet.voiceDb ?? null);
  const voiceSrc = voiceLabel ? voiceMedalIconByLabel(voiceLabel) : null;
  const nature = pet.nature?.trim() || '';
  const boxText = pet.nestName ? `${pet.nestName}${pet.academy ? ' · 100%性格' : ''}` : '小窝 未记录';
  return (
    <div className="mp1-parent-slot">
      <div className="mp1-slot-role">{role}</div>
      <article
        className={`mp1-pet-card ${female ? 'mp1-female' : 'mp1-male'}`}
        data-ann={`parent-card-${index}`}
        data-testid="pairing-pet-card"
        data-role={role}
        aria-label={`${role} ${pet.name || '未记录'}`}
      >
        <div className="mp1-pc-left">
          <div className="mp1-pc-groups">
            {groups.length > 0 ? (
              groups.map((name) => <span key={name} className="mp1-grp">{name}</span>)
            ) : (
              <span className="mp1-grp mp1-missing">蛋组 未记录</span>
            )}
          </div>
          <div className="mp1-pc-medals">
            {bodyLabel ? (
              <span className="mp1-pc-medal">
                {bodySrc ? <img src={bodySrc} alt="" /> : null}
                {bodyLabel}
              </span>
            ) : (
              <span className="mp1-pc-medal mp1-missing">体型 未记录</span>
            )}
            {voiceLabel ? (
              <span className="mp1-pc-medal">
                {voiceSrc ? <img src={voiceSrc} alt="" /> : null}
                {voiceLabel}
              </span>
            ) : (
              <span className="mp1-pc-medal mp1-missing">声音 未记录</span>
            )}
          </div>
        </div>
        <div className="mp1-pc-avatar-slot">
          <PetAvatar gameId={pet.gameId} name={pet.name} size={32} />
        </div>
        <div className="mp1-pc-right">
          <div className="mp1-pc-gn">
            <span className="mp1-g">{female ? '♀' : '♂'}</span>
            <span className={`mp1-nat${nature ? '' : ' mp1-missing'}`}>{nature || '未记录'}</span>
          </div>
          <div className={`mp1-pc-stat${pet.voiceDb == null ? ' mp1-missing' : ''}`}>
            {pet.voiceDb == null ? 'dB 未记录' : `${pet.voiceDb}dB`}
          </div>
          <div className={`mp1-pc-stat${pet.heightPercent == null ? ' mp1-missing' : ''}`}>
            {pet.heightPercent == null ? '高 未记录' : `高 ${pet.heightPercent}%`}
          </div>
          <div className={`mp1-pc-stat${pet.weightPercent == null ? ' mp1-missing' : ''}`}>
            {pet.weightPercent == null ? '重 未记录' : `重 ${pet.weightPercent}%`}
          </div>
        </div>
        <div className="mp1-pc-name">{pet.name || '未记录'}</div>
        <div className={`mp1-pc-box${pet.nestName ? '' : ' mp1-missing'}`}>{boxText}</div>
      </article>
    </div>
  );
}

function ParentsSection({ row }: { row: BuyerRow }) {
  const parents = row.egg.parents;
  const mother = parents?.mother;
  const fathers = parents?.fathers ?? [];
  const slots: Array<{ role: string; pet?: EggParentInfo; female: boolean; index: number }> = [
    { role: '母本', pet: mother, female: true, index: 0 },
  ];
  fathers.forEach((father, i) => {
    slots.push({ role: `父本 ${i + 1}`, pet: father, female: false, index: i + 1 });
  });
  if (fathers.length === 0) slots.push({ role: '父本', pet: undefined, female: false, index: 1 });
  const note = `${mother ? '母本 1 只' : '母本未记录'} · ${fathers.length > 0 ? `父本 ${fathers.length} 只（全部）` : '父本未记录'}`;
  return (
    <section className="mp1-sec mp1-parents-sec" data-ann="parents" data-section="parents" data-testid="parents-section">
      <div className="mp1-sec-head">
        <h3>亲本</h3>
        <span className="mp1-sec-note" data-testid="parents-note">{note}</span>
      </div>
      <div className="mp1-parents-grid" data-testid="parents-grid">
        {slots.map((slot) => (
          <ParentSlot key={slot.role} role={slot.role} pet={slot.pet} female={slot.female} index={slot.index} />
        ))}
      </div>
    </section>
  );
}

function heightTextOf(egg: WorkflowEgg): string {
  return typeof egg.heightCm === 'number' && Number.isFinite(egg.heightCm)
    ? `${(egg.heightCm / 100).toFixed(2)} m`
    : '未记录';
}

function weightTextOf(egg: WorkflowEgg): string {
  return typeof egg.weightGrams === 'number' && Number.isFinite(egg.weightGrams)
    ? `${(egg.weightGrams / 1000).toFixed(2)} kg`
    : '未记录';
}

function EggInfoSection({
  row,
  rows,
  kindOf,
  listing,
  onSeller,
}: {
  row: BuyerRow;
  rows: readonly BuyerRow[];
  kindOf: 'points' | 'free';
  listing?: MarketListing;
  onSeller?: () => void;
}) {
  const sys = row.system;
  const green = row.green;
  const obtained = formatEggObtainedAtFull(row.egg.obtainedAt) || '未记录';
  const source = sys ? (
    <>系统标注 <span className="mp1-sys-tag">放心买</span></>
  ) : row.egg.labelSource === 'manual' ? (
    <>手动标注</>
  ) : (
    <>未记录</>
  );
  const sellerActive = sellerActiveCount(rows, row.seller);
  const stats = sellerStatsOf(listing);
  const status = listing?.sellerStatus;
  const scheduleText = status?.scheduleText?.trim() ?? '';
  const note = listing?.note?.trim() ?? '';
  const priceRefText = `近期成交参考：${priceReferenceText(listing?.priceStats) ?? '暂无成交'}`;
  const sellerInitial = row.seller.trim().slice(0, 1) || '卖';
  return (
    <section className="mp1-sec mp1-egg-info" data-ann="egg-info" data-section="egg-info" data-testid="egg-info">
      <div className="mp1-hero">
        <EggWrap eggGameId={row.eggGameId} name={row.species} green={green} size="lg" />
        <div className="mp1-hero-main">
          <div className="mp1-hero-top">
            <h3 className="mp1-hero-name">{row.species}</h3>
            <span className={`mp1-hero-price${kindOf === 'free' ? ' mp1-free' : ''}`}>
              {kindOf === 'free' ? <b>免费送</b> : <><b>{row.price}</b> 分</>}
            </span>
          </div>
          <div className="mp1-hero-chips">
            <span className="mp1-chip mp1-nature" data-testid="egg-info-nature">{row.nature || '未记录'}</span>
            <DetailMedal label={row.body || null} testId="egg-info-medal-body" />
            <DetailMedal label={row.voice || null} testId="egg-info-medal-voice" />
            {green ? (
              <span className="mp1-chip mp1-green" data-testid="egg-info-green">
                <img src={GREEN_NEST_ICON} alt="" />绿窝
              </span>
            ) : null}
            {sys ? <span className="mp1-chip mp1-sys" data-testid="egg-info-system">放心买</span> : null}
          </div>
        </div>
      </div>
      <dl className="mp1-specs">
        <div><dt>身高</dt><dd>{heightTextOf(row.egg)}</dd></div>
        <div><dt>体重</dt><dd>{weightTextOf(row.egg)}</dd></div>
        <div><dt>获取时间</dt><dd>{obtained}</dd></div>
        <div><dt>标注来源</dt><dd>{source}</dd></div>
      </dl>
      <p className="mp1-trust-line">
        <span>卖家</span>
        <button
          type="button"
          className="mp1-seller-link"
          data-testid="seller-link"
          aria-label={`查看卖家 ${row.seller} 的名片`}
          onClick={onSeller}
        >
          <span className="mp1-seller-avatar" aria-hidden="true">{sellerInitial}</span>
          <b>{row.seller}</b>
        </button>
        <span className="mp1-dot">·</span>
        <span>在售 {sellerActive} 只</span>
        {green ? (<><span className="mp1-dot">·</span><span>绿窝</span></>) : null}
      </p>
      <p className="mp1-trust-extra" data-testid="seller-trust">{sellerTrustText(stats)}</p>
      {status?.available ? (
        <p className="mp1-deliverable" data-testid="seller-deliverable">卖家自报现在可交付</p>
      ) : null}
      {scheduleText ? (
        <p className="mp1-schedule" data-testid="seller-schedule">{`常在时段：${scheduleText}`}</p>
      ) : null}
      {note ? (
        <div className="mp1-listing-note" data-testid="egg-info-note">
          <span className="mp1-note-label">卖家说明</span>
          <p>{note}</p>
        </div>
      ) : null}
      <p className="mp1-price-ref" data-testid="egg-info-price-ref">{priceRefText}</p>
      {sys ? <p className="mp1-sys-note">放心买：系统全程追踪记录，性格资质不会出错。</p> : null}
    </section>
  );
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function MarketBuyerP1({
  data,
  eggs,
  me,
  now,
  available,
  settling,
  signed,
  loggedIn,
  busy,
  actions,
  initialState,
}: MarketBuyerP1Props) {
  const baseId = useId();
  const searchId = `${baseId}-search`;
  const titleId = `${baseId}-sheet-title`;
  const roleInputId = `${baseId}-delivery-role`;
  const contactInputId = `${baseId}-delivery-contact`;
  const noteInputId = `${baseId}-delivery-note`;
  const roleErrorId = `${baseId}-delivery-role-error`;
  const contactErrorId = `${baseId}-delivery-contact-error`;
  const noteErrorId = `${baseId}-delivery-note-error`;

  const rows = useMemo(() => {
    const freeListings = (data.listings ?? []).filter((listing) => listingKindOf(listing) === 'free');
    if (freeListings.length === 0) return buildBuyerRows(data, eggs, me);
    // 免费挂单 price=0，旧价格判定只认 1..999；用 1 分占位跑同一套 buildBuyerRows，再还原 0 分。
    const prices: MarketData['prices'] = { ...data.prices };
    for (const listing of freeListings) {
      const current = prices[listing.eggKey];
      if (current) prices[listing.eggKey] = { ...current, price: 1 };
      else if (listing.status === 'active') prices[listing.eggKey] = { price: 1, at: listing.createdAt };
    }
    return buildBuyerRows({ ...data, prices }, eggs, me).map((row) => {
      const listing = listingOf(data, row.id);
      return listingKindOf(listing) === 'free' ? { ...row, price: 0 } : row;
    });
  }, [data, eggs, me]);
  const rowById = useMemo(() => new Map(rows.map((row) => [row.id, row])), [rows]);
  const kindOfRow = useCallback(
    (eggId: string): 'points' | 'free' => listingKindOf(listingOf(data, eggId)),
    [data],
  );

  const [query, setQuery] = useState(initialState?.query ?? '');
  const [filters, setFilters] = useState<BuyerFilters>(emptyBuyerFilters);
  const [sort, setSort] = useState<BuyerSort>('recommend');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  const [showAllNatures, setShowAllNatures] = useState(false);
  const [collapsed, setCollapsed] = useState(initialState?.collapsed === true);
  const [sheet, setSheet] = useState<SheetState | null>(() => {
    const eggId = initialState?.sheetEggId;
    if (!eggId) return null;
    const mode = initialState?.sheetMode ?? 'detail';
    if (mode === 'success') {
      const row = rows.find((item) => item.id === eggId);
      if (!row) return null;
      return {
        eggId,
        mode,
        purchase: {
          species: row.species,
          price: row.price,
          deadlineAt: now + BUYER_DEADLINE_72H_MS,
          kind: kindOfRow(eggId),
        },
      };
    }
    return { eggId, mode };
  });
  const [pending, setPending] = useState<'' | 'buy' | 'signin'>('');
  const [actionError, setActionError] = useState('');
  const [toast, setToast] = useState('');
  const [deliveryDraft, setDeliveryDraft] = useState<DeliveryDraft>(() => readDeliveryDraft());
  const [deliveryErrors, setDeliveryErrors] = useState<DeliveryErrors>(EMPTY_DELIVERY_ERRORS);
  const [profileSeller, setProfileSeller] = useState<{
    id: string;
    name: string;
    gameUid?: string | null;
  } | null>(null);
  const sheetRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(''), 1900);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // 计划收集等入口写入的一次性集市意图：先清空其它筛选再应用（物种按 eggGameId 数值字符串精确匹配）。
  useEffect(() => {
    const intent = takeMarketIntent();
    if (!intent) return;
    setFilters({
      ...emptyBuyerFilters(),
      species: intent.species ? [...intent.species] : [],
      natures: intent.natures ? [...intent.natures] : [],
      bodies: intent.bodies ? [...intent.bodies] : [],
      voices: intent.voices ? [...intent.voices] : [],
      green: intent.greenNest ?? false,
      activeOnly: intent.activeOnly === true,
    });
    setQuery(intent.query ?? '');
  }, []);

  const filteredRows = useMemo(
    () => rows.filter((row) => matchesBuyerFilters(row, filters, query, available)),
    [rows, filters, query, available],
  );
  const groups = useMemo(() => buildBuyerGroups(filteredRows, sort), [filteredRows, sort]);
  const rawEmpty = rows.length === 0;
  const summaryText = useMemo(() => {
    if (rawEmpty) return '集市暂无在售';
    const active = filteredRows.filter((row) => row.status === 'active');
    const freeCount = active.filter((row) => kindOfRow(row.id) === 'free').length;
    if (freeCount === 0) return buyerSummaryText(groups, filteredRows);
    const paidPrices = active.filter((row) => kindOfRow(row.id) !== 'free').map((row) => row.price);
    const head = `共 ${groups.length} 种 · ${filteredRows.length} 只在售`;
    if (paidPrices.length === 0) return `${head} · 全部免费送`;
    const min = Math.min(...paidPrices);
    const max = Math.max(...paidPrices);
    return `${head} · 含免费送 · 付费 ${min === max ? `${min}` : `${min}–${max}`} 分`;
  }, [rawEmpty, filteredRows, groups, kindOfRow]);
  const filterCount = buyerFilterCount(filters);

  // 共享筛选组件的标签/已选集合：性格与体型/声音沿用精灵背包（MyPets）同一套 PetTag 口径。
  const natureTags = useMemo<PetTag[]>(() => {
    const names = [
      ...new Set([
        ...targetNaturePool.map((entry) => entry.name),
        ...allNatureNames,
        ...rows.map((row) => row.nature).filter(Boolean),
      ]),
    ];
    return names.map((name) => ({ id: `nature:${name}`, kind: 'nature', label: name }));
  }, [rows]);
  const bodyTags = useMemo<PetTag[]>(
    () => BUYER_BODY_OPTIONS.map((label) => ({ id: `body:${label}`, kind: 'body', label })),
    [],
  );
  const voiceTags = useMemo<PetTag[]>(
    () => BUYER_VOICE_OPTIONS.map((label) => ({ id: `voice:${label}`, kind: 'voice', label })),
    [],
  );
  const selectedTagIds = useMemo(
    () =>
      new Set<string>([
        ...filters.natures.map((value) => `nature:${value}`),
        ...filters.bodies.map((value) => `body:${value}`),
        ...filters.voices.map((value) => `voice:${value}`),
      ]),
    [filters.natures, filters.bodies, filters.voices],
  );
  const extraSelected = useMemo(() => {
    const values: string[] = [];
    if (filters.system) values.push('system');
    if (filters.green) values.push('green');
    if (filters.budget) values.push('budget');
    return values;
  }, [filters.system, filters.green, filters.budget]);
  const selectedLabels = useMemo(
    () => [
      ...(filters.species ?? []).map(
        (id) => species.find((entry) => String(entry.gameId) === id)?.name ?? id,
      ),
      ...filters.natures,
      ...filters.bodies,
      ...filters.voices,
      ...(filters.system ? ['放心买'] : []),
      ...(filters.green ? ['绿窝'] : []),
      ...(filters.activeOnly ? ['只看可买'] : []),
      ...(filters.budget ? [available == null ? '只看 ≤ 我的积分' : `只看 ≤ ${available} 分`] : []),
    ],
    [filters, available],
  );
  const facetCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    const q = query.trim().toLowerCase();
    const matchesTagValue = (row: BuyerRow, tagId: string): boolean => {
      if (tagId.startsWith('nature:')) return row.nature === tagId.slice(7);
      if (tagId.startsWith('body:')) return row.body === tagId.slice(5);
      if (tagId.startsWith('voice:')) return row.egg.voice === tagId.slice(6);
      return false;
    };
    for (const tag of [...natureTags, ...bodyTags, ...voiceTags]) {
      const kind = tag.kind;
      let count = 0;
      for (const row of rows) {
        if (q && !`${row.species} ${row.nature} ${row.seller}`.toLowerCase().includes(q)) continue;
        if ((filters.species?.length ?? 0) > 0 && !filters.species!.includes(String(row.eggGameId))) continue;
        if (filters.activeOnly && row.status !== 'active') continue;
        if (filters.system && !row.system) continue;
        if (filters.green && !row.green) continue;
        if (filters.budget && !(row.status === 'active' && available != null && row.price <= available)) continue;
        if (kind !== 'nature' && filters.natures.length > 0 && !filters.natures.includes(row.nature)) continue;
        if (kind !== 'body' && filters.bodies.length > 0 && !filters.bodies.includes(row.body)) continue;
        if (kind !== 'voice' && filters.voices.length > 0 && !filters.voices.includes(row.egg.voice)) continue;
        if (matchesTagValue(row, tag.id)) count += 1;
      }
      counts[tag.id] = count;
    }
    return counts;
  }, [rows, query, filters, available, natureTags, bodyTags, voiceTags]);

  const closeSheet = useCallback(() => {
    setSheet(null);
    setProfileSeller(null);
    setActionError('');
    setDeliveryErrors(EMPTY_DELIVERY_ERRORS);
  }, []);
  const backToDetail = useCallback(() => {
    setActionError('');
    setDeliveryErrors(EMPTY_DELIVERY_ERRORS);
    setSheet((current) => (current ? { ...current, mode: 'detail' } : current));
  }, []);

  const sheetOpen = sheet != null && (
    sheet.mode === 'success' ? Boolean(sheet.purchase) : Boolean(rowById.get(sheet.eggId))
  );
  useLockBodyScroll(sheetOpen || profileSeller != null);

  // Esc：弹层打开先关弹层；没有弹层则关排序/筛选面板。只留一个全局监听。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (profileSeller) {
        event.preventDefault();
        setProfileSeller(null);
      } else if (sheet) {
        event.preventDefault();
        closeSheet();
      } else if (sortOpen) {
        event.preventDefault();
        setSortOpen(false);
      } else if (filtersOpen) {
        event.preventDefault();
        setFiltersOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [profileSeller, sheet, sortOpen, filtersOpen, closeSheet]);

  // 打开聚焦弹层（不滚页面），关闭后焦点还给触发元素。
  useEffect(() => {
    if (!sheetOpen) return undefined;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const timer = window.setTimeout(() => sheetRef.current?.focus({ preventScroll: true }), 0);
    return () => {
      window.clearTimeout(timer);
      previous?.focus?.({ preventScroll: true });
    };
  }, [sheetOpen]);

  const clearFilters = useCallback(() => {
    setQuery('');
    setFilters(emptyBuyerFilters());
  }, []);

  /** 共享 FilterOptionRow / NatureFilterPanel 的 onToggle（tag id 形如 `nature:保守` / `body:大块头` / `voice:粗嗓门`）。 */
  const toggleTag = (tagId: string) => {
    const sep = tagId.indexOf(':');
    if (sep < 0) return;
    const kind = tagId.slice(0, sep);
    const value = tagId.slice(sep + 1);
    setFilters((current) => {
      if (kind === 'nature') {
        return {
          ...current,
          natures: current.natures.includes(value)
            ? current.natures.filter((item) => item !== value)
            : [...current.natures, value],
        };
      }
      // 体型 / 声音与精灵背包一致：单选维度，点已选项取消，点另一项替换。
      if (kind === 'body') {
        return { ...current, bodies: current.bodies.includes(value) ? [] : [value] };
      }
      if (kind === 'voice') {
        return { ...current, voices: current.voices.includes(value) ? [] : [value] };
      }
      return current;
    });
  };
  const toggleNatureTags = (tags: readonly PetTag[]) => {
    if (tags.length === 0) return;
    const names = tags.map((tag) => tag.id.replace(/^nature:/, ''));
    setFilters((current) => {
      const allSelected = names.every((name) => current.natures.includes(name));
      return {
        ...current,
        natures: allSelected
          ? current.natures.filter((name) => !names.includes(name))
          : [...new Set([...current.natures, ...names])],
      };
    });
  };
  const clearTagKind = (kind: 'nature' | 'body' | 'voice') => {
    setFilters((current) =>
      kind === 'nature'
        ? { ...current, natures: [] }
        : kind === 'body'
          ? { ...current, bodies: [] }
          : { ...current, voices: [] },
    );
  };
  const toggleExtra = (value: string) => {
    setFilters((current) => {
      if (value === 'system') return { ...current, system: !current.system };
      if (value === 'green') return { ...current, green: !current.green };
      if (value === 'budget') return { ...current, budget: !current.budget };
      return current;
    });
  };
  const clearExtras = () => {
    setFilters((current) => ({ ...current, system: false, green: false, budget: false }));
  };

  const handleSignIn = () => {
    if (!actions || signed || pending !== '' || busy) return;
    setActionError('');
    setPending('signin');
    void actions
      .signIn()
      .then(() => setToast(`已签到：+${SIGN_IN_POINTS} 分`))
      .catch((error: unknown) => setActionError(marketErrorText(error)))
      .finally(() => setPending(''));
  };

  const openGroup = (speciesName: string) => {
    const pick = defaultPickOf(filteredRows, speciesName);
    if (!pick) return;
    setSortOpen(false);
    setActionError('');
    setSheet({ eggId: pick.id, mode: 'detail' });
  };

  const selectSibling = (eggId: string) => {
    if (!rowById.get(eggId)) return;
    setActionError('');
    setDeliveryErrors(EMPTY_DELIVERY_ERRORS);
    setSheet({ eggId, mode: 'detail' });
  };

  const beginConfirm = () => {
    if (!sheet) return;
    const row = rowById.get(sheet.eggId);
    if (!row || row.status !== 'active') return;
    const kind = kindOfRow(row.id);
    if (available == null) return;
    if (kind !== 'free' && available < row.price) return;
    if (!actions) return;
    setActionError('');
    setDeliveryErrors(EMPTY_DELIVERY_ERRORS);
    setSheet((current) => (current ? { ...current, mode: 'confirm' } : current));
  };

  const updateDelivery = (field: keyof DeliveryDraft, value: string) => {
    const next: DeliveryDraft = { ...deliveryDraft, [field]: value };
    setDeliveryDraft(next);
    if (deliveryErrors.roleError || deliveryErrors.contactError || deliveryErrors.noteError) {
      const check = validateDeliveryDraft(next);
      setDeliveryErrors({
        roleError: check.roleError,
        contactError: check.contactError,
        noteError: check.noteError,
      });
    }
  };

  const openSellerProfile = () => {
    if (!sheet) return;
    const row = rowById.get(sheet.eggId);
    if (!row) return;
    const listing = listingOf(data, row.id);
    setProfileSeller({
      id: listing?.accountId ?? row.egg.accountId,
      name: listing?.sellerName?.trim() || row.seller,
      gameUid: extractGameUid(row.egg.gameAccountKey),
    });
  };

  const confirmBuy = () => {
    if (!sheet || sheet.mode !== 'confirm' || pending !== '') return;
    const row = rowById.get(sheet.eggId);
    if (!row || row.status !== 'active' || !actions) return;
    const kind = kindOfRow(row.id);
    if (available == null || (kind !== 'free' && available < row.price)) {
      setSheet((current) => (current ? { ...current, mode: 'detail' } : current));
      return;
    }
    setActionError('');
    const validation = validateDeliveryDraft(deliveryDraft);
    setDeliveryErrors({
      roleError: validation.roleError,
      contactError: validation.contactError,
      noteError: validation.noteError,
    });
    if (!validation.ok) return;
    const delivery: DeliveryDraft = {
      buyerRole: deliveryDraft.buyerRole.trim(),
      buyerContact: deliveryDraft.buyerContact.trim(),
      buyerNote: deliveryDraft.buyerNote.trim(),
    };
    const purchase: PurchaseSnapshot = {
      species: row.species,
      price: kind === 'free' ? 0 : row.price,
      deadlineAt: now + BUYER_DEADLINE_72H_MS,
      kind,
    };
    setPending('buy');
    void actions
      .buy(row.egg, delivery)
      .then(() => {
        track('market_order_place', { kind: kind === 'free' ? 'free' : 'paid' });
        saveDeliveryDraft(delivery);
        setDeliveryDraft(delivery);
        setSheet((current) =>
          current && current.eggId === row.id && current.mode === 'confirm'
            ? { ...current, mode: 'success', purchase }
            : current,
        );
      })
      .catch((error: unknown) => setActionError(marketErrorText(error)))
      .finally(() => setPending(''));
  };

  const nextAvailable = () => {
    if (!sheet) return;
    const row = rowById.get(sheet.eggId);
    if (!row) return;
    const others = otherActiveOf(rows, row);
    if (others.length > 0) selectSibling(others[0].id);
    else setToast('本种暂时没有其他在售');
  };

  const onSheetKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Tab') return;
    const nodes = sheetRef.current
      ? [...sheetRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)]
      : [];
    if (nodes.length === 0) {
      event.preventDefault();
      sheetRef.current?.focus();
      return;
    }
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    const active = document.activeElement;
    if (!event.shiftKey && (active === last || !sheetRef.current?.contains(active))) {
      event.preventDefault();
      first.focus();
    } else if (event.shiftKey && (active === first || active === sheetRef.current)) {
      event.preventDefault();
      last.focus();
    }
  };

  // ---------------- sheet content ----------------
  const sheetRow = sheet ? rowById.get(sheet.eggId) : undefined;
  const sheetMode: MarketSheetMode = sheet?.mode ?? 'detail';
  const siblings = sheetRow ? siblingsOf(rows, sheetRow) : [];
  const sheetListing = sheetRow ? listingOf(data, sheetRow.id) : undefined;
  const sheetKind = kindOfRow(sheetRow?.id ?? '');
  const sheetFree = sheetKind === 'free';
  const sheetTitle = sheetMode === 'confirm'
    ? (sheetFree ? '确认领取' : '确认购买')
    : sheetMode === 'success'
      ? (sheetFree ? '领取成功' : '下单成功')
      : '蛋详情';
  const sheetSub = sheetMode === 'confirm'
    ? (sheetFree ? '领取前核对' : '下单前核对')
    : sheetMode === 'success'
      ? (sheet?.purchase?.species ?? '')
      : sheetRow
        ? `${sheetRow.species} · 本种在售 ${siblings.length} 条`
        : '';

  let sheetBody: ReactNode = null;
  let sheetFoot: ReactNode = null;

  if (sheetOpen && sheet && sheetMode === 'success' && sheet.purchase) {
    const purchase = sheet.purchase;
    const free = purchase.kind === 'free';
    sheetBody = (
      <div className="mp1-success" data-ann="success-view" data-testid="success-view">
        <div className="mp1-ok-circle" aria-hidden="true">✓</div>
        <h3>{free ? '领取成功' : '下单成功'}</h3>
        {free ? (
          <p className="mp1-ok-lead">免费领取已提交，等待卖家送出</p>
        ) : (
          <p className="mp1-ok-lead">已冻结 <b>{purchase.price} 分</b>，等待卖家发货</p>
        )}
        {free ? null : (
          <div className="mp1-money-box">
            <div className="mp1-money-row"><span>可用余额</span><b data-testid="success-available">{available ?? '—'} 分</b></div>
            <div className="mp1-money-row"><span>结算中（冻结）</span><b data-testid="success-settling">{settling ?? '—'} 分</b></div>
          </div>
        )}
        <section className="mp1-rule-box" data-ann="success-rules" data-testid="success-rules">
          <h3>接下来</h3>
          <ul>
            {free ? (
              <>
                <li data-rule="settling-72h"><b>等待卖家发货 · 72 小时</b>：卖家需在 {buyerDeadlineText(purchase.deadlineAt)} 前发货。超时未发货，订单自动取消，免费挂单重新上架。</li>
                <li data-rule="shipped-48h"><b>发货后 · 48 小时</b>：发货后 48 小时内未确认收货，将自动确认收货。</li>
              </>
            ) : (
              <>
                <li data-rule="settling-72h"><b>等待卖家发货 · 72 小时</b>：卖家需在 {buyerDeadlineText(purchase.deadlineAt)} 前发货。超时未发货，订单自动取消并全额退回 {purchase.price} 分。</li>
                <li data-rule="shipped-48h"><b>发货后 · 48 小时</b>：发货后 48 小时内未确认收货，将自动确认收货，积分结算给卖家。</li>
              </>
            )}
          </ul>
        </section>
        <p className="mp1-fine">可在「换蛋 › 订单」查看订单进度。</p>
      </div>
    );
    sheetFoot = (
      <button type="button" className="mp1-btn-primary mp1-btn-buy" data-testid="success-close" onClick={closeSheet}>
        继续逛集市
      </button>
    );
  } else if (sheetOpen && sheet && sheetMode === 'confirm' && sheetRow) {
    const sys = sheetRow.system;
    const sheetStats = sellerStatsOf(sheetListing);
    sheetBody = (
      <>
        <div className="mp1-confirm-egg" data-ann="confirm-egg-summary" data-testid="confirm-egg-summary">
          <EggWrap eggGameId={sheetRow.eggGameId} name={sheetRow.species} green={sheetRow.green} size="md" />
          <div className="mp1-ce-main">
            <div className="mp1-ce-name">{sheetRow.species}</div>
            <div className="mp1-ce-line">{sheetRow.nature} · {sheetRow.body || '未记录'} · {sheetRow.voice || '未记录'} · {sheetRow.green ? '绿窝' : '普通小窝'}</div>
            <div className="mp1-ce-line">{heightTextOf(sheetRow.egg)} · {weightTextOf(sheetRow.egg)} · {sys ? '系统标注 · 放心买' : '手动标注'}</div>
          </div>
        </div>
        {sheetFree ? (
          <div className="mp1-money-box" data-ann="confirm-money" data-testid="confirm-money">
            <div className="mp1-money-row"><span>领取方式</span><b>免费领取</b></div>
            <div className="mp1-money-row"><span>积分</span><b>不扣积分</b></div>
          </div>
        ) : (
          <div className="mp1-money-box" data-ann="confirm-money" data-testid="confirm-money">
            <div className="mp1-money-row"><span>售价</span><b>{sheetRow.price} 分</b></div>
            <div className="mp1-money-row"><span>可用余额</span><b>{available ?? '—'} 分</b></div>
            <div className="mp1-money-row mp1-after"><span>买后余额<span className="mp1-free">可用余额 − 售价</span></span><b>{(available ?? 0) - sheetRow.price} 分</b></div>
          </div>
        )}
        <div className="mp1-seller-box" data-ann="confirm-seller" data-testid="confirm-seller">
          <span className="mp1-seller-label">卖家</span>
          <button
            type="button"
            className="mp1-seller-link"
            data-testid="confirm-seller-link"
            aria-label={`查看卖家 ${sheetRow.seller} 的名片`}
            onClick={openSellerProfile}
          >
            <span className="mp1-seller-avatar" aria-hidden="true">{sheetRow.seller.trim().slice(0, 1) || '卖'}</span>
            <b>{sheetRow.seller}</b>
          </button>
          <span className="mp1-seller-trust" data-testid="confirm-seller-trust">{sellerTrustText(sheetStats)}</span>
          <span className="mp1-seller-sub">本单只涉及这 1 位卖家 · 在售 {sellerActiveCount(rows, sheetRow.seller)} 只</span>
        </div>
        <section className="mp1-delivery-form" data-ann="confirm-delivery" data-testid="delivery-form">
          <h3>交付信息</h3>
          <div className="mp1-field">
            <label className="mp1-field-label" htmlFor={roleInputId}>
              收蛋角色 <span className="mp1-field-req">必填</span>
              <span className="mp1-field-limit">最多 {DELIVERY_LIMITS.buyerRole} 字</span>
            </label>
            <input
              id={roleInputId}
              type="text"
              className={`mp1-field-input${deliveryErrors.roleError ? ' mp1-invalid' : ''}`}
              data-testid="delivery-role"
              value={deliveryDraft.buyerRole}
              onChange={(event) => updateDelivery('buyerRole', event.target.value)}
              placeholder="收蛋的游戏角色名"
              autoComplete="off"
              aria-invalid={deliveryErrors.roleError ? true : undefined}
              aria-describedby={deliveryErrors.roleError ? roleErrorId : undefined}
            />
            {deliveryErrors.roleError ? (
              <p className="mp1-field-error" id={roleErrorId} role="alert" data-testid="delivery-role-error">
                {deliveryErrors.roleError}
              </p>
            ) : null}
          </div>
          <div className="mp1-field">
            <label className="mp1-field-label" htmlFor={contactInputId}>
              联系说明 <span className="mp1-field-opt">选填</span>
              <span className="mp1-field-limit">最多 {DELIVERY_LIMITS.buyerContact} 字</span>
            </label>
            <input
              id={contactInputId}
              type="text"
              className={`mp1-field-input${deliveryErrors.contactError ? ' mp1-invalid' : ''}`}
              data-testid="delivery-contact"
              value={deliveryDraft.buyerContact}
              onChange={(event) => updateDelivery('buyerContact', event.target.value)}
              placeholder="怎么联系你，例如站内留言"
              autoComplete="off"
              aria-invalid={deliveryErrors.contactError ? true : undefined}
              aria-describedby={deliveryErrors.contactError ? contactErrorId : undefined}
            />
            {deliveryErrors.contactError ? (
              <p className="mp1-field-error" id={contactErrorId} role="alert" data-testid="delivery-contact-error">
                {deliveryErrors.contactError}
              </p>
            ) : null}
          </div>
          <div className="mp1-field">
            <label className="mp1-field-label" htmlFor={noteInputId}>
              给卖家留言 <span className="mp1-field-opt">选填</span>
              <span className="mp1-field-limit">最多 {DELIVERY_LIMITS.buyerNote} 字</span>
            </label>
            <textarea
              id={noteInputId}
              rows={2}
              className={`mp1-field-input mp1-field-textarea${deliveryErrors.noteError ? ' mp1-invalid' : ''}`}
              data-testid="delivery-note"
              value={deliveryDraft.buyerNote}
              onChange={(event) => updateDelivery('buyerNote', event.target.value)}
              placeholder="可送时间、家园位置等"
              aria-invalid={deliveryErrors.noteError ? true : undefined}
              aria-describedby={deliveryErrors.noteError ? noteErrorId : undefined}
            />
            {deliveryErrors.noteError ? (
              <p className="mp1-field-error" id={noteErrorId} role="alert" data-testid="delivery-note-error">
                {deliveryErrors.noteError}
              </p>
            ) : null}
          </div>
        </section>
        <section className="mp1-rule-box" data-ann="confirm-rules" data-testid="delivery-rules">
          <h3>交付规则</h3>
          <ul>
            {sheetFree ? (
              <>
                <li data-rule="settling-72h"><b>发货前 · 72 小时</b>：卖家 72 小时内未发货，订单自动取消，免费挂单重新上架。</li>
                <li data-rule="shipped-48h"><b>发货后 · 48 小时</b>：卖家发货后 48 小时内未确认收货，将自动确认收货。</li>
              </>
            ) : (
              <>
                <li data-rule="settling-72h"><b>发货前 · 72 小时</b>：下单后积分先冻结。卖家 72 小时内未发货，订单自动取消并全额退回积分。</li>
                <li data-rule="shipped-48h"><b>发货后 · 48 小时</b>：卖家发货后 48 小时内未确认收货，将自动确认收货，积分结算给卖家。</li>
              </>
            )}
          </ul>
        </section>
      </>
    );
    sheetFoot = (
      <div className="mp1-confirm-foot">
        <button type="button" className="mp1-btn-back" data-testid="confirm-back" onClick={backToDetail}>返回</button>
        <button type="button" className="mp1-btn-confirm" data-testid="confirm-buy" disabled={busy || pending === 'buy'} onClick={confirmBuy}>
          {sheetFree ? '确认免费领取' : `确认购买 · ${sheetRow.price} 分`}
        </button>
      </div>
    );
  } else if (sheetOpen && sheet && sheetMode === 'detail' && sheetRow) {
    sheetBody = (
      <>
        <div
          className="mp1-sibling-strip"
          role="tablist"
          aria-label={`${sheetRow.species}在售记录`}
          data-ann="sibling-strip"
          data-testid="sibling-strip"
        >
          {siblings.map((sib) => {
            const sibPriceText = kindOfRow(sib.id) === 'free' ? '免费送' : `${sib.price} 分`;
            return (
              <button
                key={sib.id}
                type="button"
                role="tab"
                aria-selected={sib.id === sheetRow.id}
                aria-label={`${sibPriceText} · ${sib.nature}${sib.status === 'own' ? ' · 我的上架' : sib.status === 'ordered' ? ' · 已被下单' : ''}`}
                data-testid={`sib-${sib.id}`}
                className="mp1-sib"
                onClick={() => selectSibling(sib.id)}
              >
                {sibPriceText}
                {sib.status === 'own' ? <span className="mp1-sib-flag">我的上架</span> : null}
                {sib.status === 'ordered' ? <span className="mp1-sib-flag mp1-ordered">已被下单</span> : null}
              </button>
            );
          })}
        </div>
        <EggInfoSection
          row={sheetRow}
          rows={rows}
          kindOf={sheetKind}
          listing={sheetListing}
          onSeller={openSellerProfile}
        />
        <ParentsSection row={sheetRow} />
      </>
    );

    const others = otherActiveOf(rows, sheetRow);
    const continueButton = others.length > 0 ? (
      <button type="button" className="mp1-btn-secondary" data-testid="next-available" onClick={nextAvailable}>
        看同种其他在售（{others.length} 只）
      </button>
    ) : (
      <button type="button" className="mp1-btn-secondary" data-testid="sheet-continue" onClick={closeSheet}>
        继续逛集市
      </button>
    );

    if (sheetRow.status === 'own') {
      sheetFoot = (
        <>
          <div className="mp1-reason-banner mp1-info" data-testid="reason-own" role="status">
            <div className="mp1-reason-main">
              <b>这是你上架的蛋，不能购买</b>
              <span>要改价或下架，请到「换蛋 › 货架」。</span>
            </div>
          </div>
          {continueButton}
        </>
      );
    } else if (sheetRow.status === 'ordered') {
      sheetFoot = (
        <>
          <div className="mp1-reason-banner mp1-info" data-testid="reason-ordered" role="status">
            <div className="mp1-reason-main">
              <b>已被其他买家下单</b>
              <span>{others.length > 0 ? '这只蛋暂不可购买，可以看看同种其他在售。' : '这只蛋暂不可购买，本种暂时没有其他在售。'}</span>
            </div>
          </div>
          {continueButton}
        </>
      );
    } else if (available == null) {
      sheetFoot = (
        <>
          <div className="mp1-reason-banner mp1-info" data-testid="reason-login" role="status">
            <div className="mp1-reason-main">
              <b>{sheetFree ? '登录后才能领取' : '登录后才能购买'}</b>
              <span>{sheetFree ? '登录后可免费领取。' : '登录后可查看可用积分并下单。'}</span>
            </div>
          </div>
          <button type="button" className="mp1-btn-disabled" disabled aria-disabled="true" data-testid="detail-buy-disabled">
            {sheetFree ? '登录后才能领取' : '登录后才能购买'}
          </button>
        </>
      );
    } else if (sheetFree) {
      sheetFoot = (
        <>
          <div className="mp1-balance-line mp1-free-line">免费领取 · 不扣积分</div>
          <button
            type="button"
            className="mp1-btn-primary mp1-btn-buy"
            data-testid="detail-buy"
            disabled={busy || pending !== ''}
            onClick={beginConfirm}
          >
            免费领取
          </button>
        </>
      );
    } else if (available < sheetRow.price) {
      const gap = sheetRow.price - available;
      sheetFoot = (
        <>
          <div className="mp1-reason-banner mp1-warn" data-testid="reason-insufficient" role="status">
            <div className="mp1-reason-main">
              <b>积分不足，还差 {gap} 分</b>
              <span>可用 {available} 分 · 售价 {sheetRow.price} 分 · 签到可得 {SIGN_IN_POINTS} 分</span>
            </div>
            {signed ? (
              <span className="mp1-signed-note">今日已签到</span>
            ) : (
              <button
                type="button"
                className="mp1-btn-signin"
                data-testid="detail-signin"
                disabled={busy || pending === 'signin'}
                onClick={handleSignIn}
              >
                去签到 +{SIGN_IN_POINTS} 分
              </button>
            )}
          </div>
          <button type="button" className="mp1-btn-disabled" disabled aria-disabled="true" data-testid="detail-buy-disabled">
            还差 {gap} 分，暂不能购买
          </button>
        </>
      );
    } else {
      sheetFoot = (
        <>
          <div className="mp1-balance-line">
            可用 <b>{available}</b> 分 · 买后 <b>{available - sheetRow.price}</b> 分
          </div>
          <button
            type="button"
            className="mp1-btn-primary mp1-btn-buy"
            data-testid="detail-buy"
            disabled={busy || pending !== ''}
            onClick={beginConfirm}
          >
            购买 · {sheetRow.price} 分
          </button>
        </>
      );
    }
  }

  // 共享筛选器配置（与精灵背包 MyPets 同一套组件/交互）：
  // 性格维度 = FilterAccordion + NatureFilterPanel；体型/声音 = FilterOptionRow；
  // 集市特有的放心买/绿窝/≤可用积分作为附加第二个瓦片保留在同一个 FilterAccordion 里。
  const natureContent = (
    <NatureFilterPanel
      tags={natureTags}
      counts={facetCounts}
      selected={selectedTagIds}
      onToggle={toggleTag}
      onToggleMany={toggleNatureTags}
      onClear={() => clearTagKind('nature')}
      showAll={showAllNatures}
      onShowAllChange={setShowAllNatures}
    />
  );
  const filterDimensions = [
    {
      id: 'nature',
      label: '性格',
      options: natureTags.map((tag) => ({ value: tag.id, label: tag.label })),
      selected: filters.natures.map((value) => `nature:${value}`),
      onToggle: toggleTag,
      onClear: () => clearTagKind('nature'),
      content: natureContent,
      hideClear: true,
    },
    {
      id: 'extra',
      label: '资质/价格',
      options: [
        { value: 'system', label: '放心买' },
        { value: 'green', label: '绿窝' },
        {
          value: 'budget',
          label: available == null ? '≤ 我的积分' : `≤ 我的可用积分（${available} 分）`,
          disabled: available == null,
        },
      ],
      selected: extraSelected,
      onToggle: toggleExtra,
      onClear: clearExtras,
      hideClear: true,
    },
  ];

  return (
    <>
      <div className="mp1-root" data-testid="market-p1" data-now={now}>
        <div className="mp1-wallet" data-ann="wallet">
          <span className="mp1-wallet-pill" data-testid="market-balance">
            可用 <b>{available ?? '—'}</b> 分 · 结算中 <b>{settling ?? '—'}</b> 分
          </span>
          <button
            type="button"
            className="mp1-signin-btn"
            data-testid="market-signin"
            disabled={!loggedIn || signed || busy || pending === 'signin'}
            onClick={handleSignIn}
          >
            {!loggedIn ? '签到' : signed ? '今日已签' : pending === 'signin' ? '签到中' : `签到 +${SIGN_IN_POINTS}`}
          </button>
        </div>

        <div className="mp1-list-head">
          <div className="mp1-list-summary" data-ann="result-summary" data-testid="market-result-summary">{summaryText}</div>
          {rawEmpty ? null : (
            <button
              type="button"
              className="mp1-collapse-btn"
              data-testid="market-collapse"
              aria-controls="mp1-browse-body"
              aria-expanded={!collapsed}
              onClick={() => {
                setSortOpen(false);
                setFiltersOpen(false);
                setCollapsed((current) => !current);
              }}
            >
              {collapsed ? '展开' : '收起'}
            </button>
          )}
        </div>

        {rawEmpty ? (
          <div className="mp1-empty-state" data-ann="empty-market" data-testid="market-empty-market">
            <EggWrap eggGameId={3103} name="布是石" green={false} size="xl" />
            <h2>集市暂时没有在售的蛋</h2>
            <p>有新蛋上架后会出现在这里。稍后再来看看。</p>
            <button
              type="button"
              className="mp1-btn-secondary"
              data-testid="market-empty-refresh"
              onClick={() => setToast('暂时还没有在售的蛋')}
            >
              刷新看看
            </button>
          </div>
        ) : collapsed ? null : (
          <div id="mp1-browse-body">
            <div className="mp1-toolbar" data-ann="market-toolbar" data-testid="market-toolbar">
              <div className="mp1-search-box">
                <label className="mp1-sr-only" htmlFor={searchId}>搜索物种、性格或卖家</label>
                <input
                  id={searchId}
                  type="text"
                  inputMode="search"
                  placeholder="搜物种 / 性格 / 卖家"
                  autoComplete="off"
                  data-testid="market-search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
                {query ? (
                  <button
                    type="button"
                    className="mp1-search-clear"
                    data-testid="market-search-clear"
                    aria-label="清空搜索"
                    onClick={() => setQuery('')}
                  >
                    ×
                  </button>
                ) : null}
              </div>
              <button
                type="button"
                className={`mp1-tool-btn${sort !== 'recommend' ? ' mp1-on' : ''}`}
                data-testid="market-sort-toggle"
                aria-controls="mp1-sort-panel"
                aria-expanded={sortOpen}
                onClick={() => setSortOpen((open) => !open)}
              >
                排序<span className="mp1-caret">▾</span>
              </button>
            </div>

            {sortOpen ? (
              <div className="mp1-sort-panel" id="mp1-sort-panel" data-testid="market-sort-panel">
                <div className="mp1-sort-list" role="menuitemradio" aria-label="排序方式">
                  {BUYER_SORTS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="menuitemradio"
                      className="mp1-sort-opt"
                      aria-checked={sort === item.id}
                      data-testid={`market-sort-opt-${item.id}`}
                      onClick={() => {
                        setSort(item.id);
                        setSortOpen(false);
                      }}
                    >
                      <span>{item.label}</span>
                      {sort === item.id ? <span className="mp1-tick">✓</span> : null}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {/* 2026-12-21 返工（T-20261220-23）：筛选整块复用精灵背包的共享组件
                （FilterPanel / FilterAccordion / NatureFilterPanel / FilterOptionRow），
                不再自造旧筛选选项组；已选摘要与重置计数同 MyPets。 */}
            <div className="mp1-filter-wrap" data-ann="active-chips">
              <FilterPanel
                title={`筛选${filterCount > 0 ? `（${filterCount}）` : ''}`}
                dense
                open={filtersOpen}
                onOpenChange={setFiltersOpen}
                onClear={clearFilters}
                clearLabel={`重置${filterCount > 0 ? `（${filterCount}）` : ''}`}
                testId="market-filter-panel"
                toggleTestId="market-filter-toggle"
                clearTestId="market-filter-reset"
                summary={selectedLabels.length > 0 ? `已选：${selectedLabels.join('、')}` : undefined}
                summaryPosition="bottom"
                summaryTestId="market-filters-selected"
              >
                <div
                  className="relative flex min-w-0 flex-nowrap items-center gap-1"
                  data-testid="market-primary-filters"
                >
                  <FilterAccordion inline centered dimensions={filterDimensions} />
                </div>
                <div className="space-y-0.5 px-1.5 pb-0.5 pt-0.5" data-testid="market-medal-filters">
                  <FilterOptionRow
                    kind="body"
                    label="体型:"
                    tags={bodyTags}
                    selected={selectedTagIds}
                    counts={facetCounts}
                    onToggle={toggleTag}
                    onClear={() => clearTagKind('body')}
                    compact
                    disableZeroCount={false}
                  />
                  <FilterOptionRow
                    kind="voice"
                    label="声音:"
                    tags={voiceTags}
                    selected={selectedTagIds}
                    counts={facetCounts}
                    onToggle={toggleTag}
                    onClear={() => clearTagKind('voice')}
                    compact
                    disableZeroCount={false}
                  />
                </div>
              </FilterPanel>
            </div>

            {groups.length === 0 ? (
              <div className="mp1-empty-state" data-ann="filter-empty" data-testid="market-empty-filtered">
                <div className="mp1-empty-ico" aria-hidden="true">
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <circle cx="10.5" cy="10.5" r="6.5" />
                    <path d="M15.5 15.5 21 21" />
                  </svg>
                </div>
                <h2>没有符合条件的蛋</h2>
                <p>当前筛选下没有在售的蛋。放宽条件，或清除筛选后再看看。</p>
                <button
                  type="button"
                  className="mp1-btn-primary"
                  data-testid="market-empty-clear-filters"
                  onClick={clearFilters}
                >
                  清除筛选
                </button>
              </div>
            ) : null}
            <div className="mp1-grid" data-ann="compare-grid" aria-label="买蛋比较卡" data-testid="market-grid">
              {groups.map((group) => (
                <CompareCard
                  key={group.species}
                  group={group}
                  kindOf={kindOfRow}
                  onOpen={() => openGroup(group.species)}
                />
              ))}
            </div>
          </div>
        )}

        {toast ? (
          <div
            className={`mp1-toast${sheetOpen ? ' mp1-sheet-on' : ''}`}
            role="status"
            aria-live="polite"
            data-testid="market-p1-toast"
          >
            {toast}
          </div>
        ) : null}
      </div>

      {sheetOpen && sheet
        ? createPortal(
            <div className="mp1-root mp1-overlay" data-testid="detail-overlay">
              <button
                type="button"
                className="mp1-backdrop"
                data-testid="sheet-backdrop"
                aria-label="关闭弹层"
                tabIndex={-1}
                onClick={closeSheet}
              />
              <section
                className="mp1-sheet"
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                tabIndex={-1}
                data-mode={sheetMode}
                data-testid="detail-dialog"
                ref={sheetRef}
                onKeyDown={onSheetKeyDown}
              >
                <header className="mp1-sheet-head">
                  <h2 id={titleId}>{sheetTitle}</h2>
                  <span className="mp1-sheet-sub">{sheetSub}</span>
                  <button
                    type="button"
                    className="mp1-sheet-x"
                    data-testid="sheet-close"
                    aria-label="关闭"
                    onClick={closeSheet}
                  >
                    ×
                  </button>
                </header>
                <div className="mp1-sheet-body" data-ann="sheet-body" data-testid="sheet-body">
                  {sheetBody}
                </div>
                <footer className="mp1-sheet-foot" data-ann="sheet-foot" data-testid="sheet-foot" data-section="action">
                  {actionError ? (
                    <p role="alert" className="mp1-action-error" data-testid="market-p1-error">{actionError}</p>
                  ) : null}
                  {sheetFoot}
                </footer>
              </section>
            </div>,
            document.body,
          )
        : null}

      {profileSeller
        ? (
          <SellerProfileSheet
            sellerId={profileSeller.id}
            sellerName={profileSeller.name}
            sellerGameUid={profileSeller.gameUid}
            onClose={() => setProfileSeller(null)}
          />
        )
        : null}
    </>
  );
}
