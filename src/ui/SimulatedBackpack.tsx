import { useEffect, useMemo, useRef, useState } from 'react';
import { eggGroupNames, species } from '../data/catalog';
import { petBodyMedalIcon, petVoiceMedalIcon, voiceMedalName } from '../domain/petIcons';
import { heightMetersOf, weightKgOf } from '../domain/petFilters';
import type { SizeUnit } from '../domain/petFilters';
import { speciesDisplayName } from '../domain/speciesName';
import type { OwnedPet, SpeciesEntry } from '../domain/types';
import { useAccountFilter } from './accountFilterStore';
import { GenderMark } from './GenderMark';
import { PetAvatar } from './PetAvatar';
import { compactPetName } from './petNameLabel';
import { formatPercent } from './formatPercent';
import { useMyPetsFilters, type CardDetailMetric } from './myPetsFilterStore';
import { buildSimBackpack, type SimBackpackPage } from './simBackpackLayout';
import { useOwnedPets } from './useOwnedPets';
import { useFirstScreenStagger } from './primitives/useStagger';

/** 底部页号最多显示 10 个（2026-11-23 用户口径）。 */
const PAGE_CHIP_LIMIT = 10;

/** 底部左右各有一个 ±10 跳页（2026-11-30 用户口径）。 */
const PAGE_JUMP = 10;

/** 收集页右栏入口：从本机快照取数；传入 pets 时用右侧筛选后的结果画格子。 */
export function SimulatedBackpack({
  pets,
  standardCards = false,
  activeAccount,
}: {
  pets?: readonly OwnedPet[];
  standardCards?: boolean;
  /** 当前账号（由收集页右侧标题栏切换） */
  activeAccount?: string;
} = {}) {
  const { all, accounts } = useOwnedPets();
  const { excluded } = useAccountFilter();
  return (
    <SimulatedBackpackView
      pets={pets ?? all}
      accounts={accounts}
      excludedAccounts={excluded}
      hasAnyPets={all.length > 0}
      standardCards={standardCards}
      activeAccount={activeAccount}
    />
  );
}

export interface SimulatedBackpackViewProps {
  pets: readonly OwnedPet[];
  accounts: readonly string[];
  /** 和右栏账号筛选共用：被排除的账号不进入仿真背包。 */
  excludedAccounts: ReadonlySet<string>;
  /** 本机是否有任何精灵（区分「真没数据」与「筛选后为空」） */
  hasAnyPets?: boolean;
  /** 收起筛选时（railCollapsed）：卡片换成精灵背包同款标准卡，仍是一行六个、五行 30 格 */
  standardCards?: boolean;
  /** 当前账号：由收集页右侧标题栏切换（2026-12-06） */
  activeAccount?: string;
}

/**
 * 仿真背包页（2026-11-23 用户口径）：
 * - 是收集页里的整页视图，不是悬浮窗；
 * - 6 列 × 5 行 = 30 格，一页一个盒子，按真实 `slotOrder` 落位；
 * - 卡片从上到下：头像 → 名字 → 性别 + 性格 → 奖牌 → 声音 dB；
 * - 顶部切账号，底部翻盒子；盒外精灵排在每个账号最后一页；
 * - 底部分页左右各一个 ±10 跳页（总页数不到 11 页不显示），页码窗口只在越界时滑动。
 */
export function SimulatedBackpackView({
  pets,
  accounts,
  excludedAccounts,
  hasAnyPets = true,
  standardCards = false,
  activeAccount: activeAccountProp,
}: SimulatedBackpackViewProps) {
  const chipsRef = useRef<HTMLDivElement | null>(null);
  /** 卡片显示口径：百分比/数值 + 只显示体重或身高（与精灵背包筛选头部同一份设置，2026-12-06） */
  const { sizeUnit, detailMetric } = useMyPetsFilters();

  const selectedAccounts = useMemo(
    () => accounts.filter((account) => !excludedAccounts.has(account)),
    [accounts, excludedAccounts],
  );
  const bags = useMemo(
    () => buildSimBackpack(pets, selectedAccounts),
    [pets, selectedAccounts],
  );

  /** 当前账号由收集页右侧标题栏控制（2026-12-06：仿真页上方不再有自己的账号栏） */
  const activeAccount =
    activeAccountProp && selectedAccounts.includes(activeAccountProp)
      ? activeAccountProp
      : (selectedAccounts[0] ?? '');
  const [pageIndex, setPageIndex] = useState(0);
  /** 底部页号窗口的起点：只在当前页越界时滑动，点窗口内页码不动（2026-11-30 用户口径）。 */
  const [chipStart, setChipStart] = useState(0);

  // 切账号（或账号筛选变化）时回到第一页
  useEffect(() => {
    setPageIndex(0);
    setChipStart(0);
  }, [activeAccount]);

  const activeBag = bags.find((bag) => bag.account === activeAccount);
  const pages = activeBag?.pages ?? [];
  // 切账号时页数会变；用安全的页号渲染，不让越界页把画面清空
  const safePageIndex = pages.length === 0 ? 0 : Math.min(pageIndex, pages.length - 1);
  const activePage = pages[safePageIndex];
  /** 收集页仿真背包：每页满屏 30 格，切账号 / 翻页 / 切卡片样式时按首屏 stagger 播一次 */
  const gridStaggerRef = useFirstScreenStagger<HTMLElement>(
    `${activeAccount}|${activePage?.key ?? ''}|${standardCards ? 'standard' : 'card'}`,
  );
  // 底部最多只显示 10 个页号：窗口由 chipStart 控制，只在当前页越出窗口时才滑动；
  // 点窗口内的页码不挪窗，周围页码保持不动（2026-11-30 用户口径）
  const maxChipStart = Math.max(0, pages.length - PAGE_CHIP_LIMIT);
  const clampedChipStart = Math.min(Math.max(chipStart, 0), maxChipStart);
  const chipWindowStart = pages.length <= PAGE_CHIP_LIMIT
    ? 0
    : safePageIndex < clampedChipStart
      ? safePageIndex
      : safePageIndex >= clampedChipStart + PAGE_CHIP_LIMIT
        ? safePageIndex - PAGE_CHIP_LIMIT + 1
        : clampedChipStart;
  const visiblePageEntries = pages
    .slice(chipWindowStart, chipWindowStart + PAGE_CHIP_LIMIT)
    .map((page, offset) => ({ page, index: chipWindowStart + offset }));

  const speciesByGameId = useMemo(
    () => new Map(species.map((entry) => [entry.gameId, entry])),
    [],
  );

  // 页签很多时（一个账号可能 50 盒）把当前页滚进可视区；
  // 只滚到「露出来」为止（inline: nearest），点已可见的页码时这一行不动 → 周围页码保持不动
  useEffect(() => {
    const node = chipsRef.current?.querySelector<HTMLElement>('[aria-current="page"]');
    node?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [safePageIndex, activeAccount]);

  const goToPage = (next: number) => {
    if (pages.length === 0) return;
    const target = Math.max(0, Math.min(next, pages.length - 1));
    setPageIndex(target);
    // 目标页还在窗口内就不挪窗（点页码时周围页码保持不动）；越界才把窗口滑到包含它
    setChipStart((prev) => {
      if (pages.length <= PAGE_CHIP_LIMIT) return 0;
      const start = Math.min(Math.max(prev, 0), pages.length - PAGE_CHIP_LIMIT);
      if (target < start) return target;
      if (target >= start + PAGE_CHIP_LIMIT) return target - PAGE_CHIP_LIMIT + 1;
      return start;
    });
  };

  // 总页数不到 11 时，±10 都跳不出什么，干脆不显示（2026-11-30 用户口径）
  const showPageJump = pages.length > PAGE_CHIP_LIMIT;

  const emptyText =
    selectedAccounts.length === 0
      ? '没有选中的账号'
      : !hasAnyPets
        ? '还没有导入精灵数据'
        : '没有符合筛选条件的精灵';

  return (
    <main
      className="mx-auto max-w-md collection-sim-page"
      data-testid="sim-backpack"
      aria-label="仿真背包"
    >
      <div className={`sim-page-scroll${standardCards ? ' sim-page-scroll-standard' : ''}`}>
        {!activePage ? (
          <div className="sim-page-empty">
            <p className="sim-page-empty-text">{emptyText}</p>
          </div>
        ) : standardCards ? (
          <ul
            className="sim-standard-grid"
            data-stagger-grid
            ref={gridStaggerRef}
            data-testid="sim-standard-cards"
            data-page={activePage.key}
            aria-label={`${activeAccount} ${activePage.label} 精灵卡片`}
          >
            {activePage.slots.map((slot) => (
              <li
                key={slot.slot}
                className={`sim-standard-card${slot.pet ? '' : ' sim-standard-empty'}`}
                data-testid={slot.pet ? 'sim-standard-card' : 'sim-standard-empty'}
                data-slot={slot.slot}
                aria-hidden={slot.pet ? undefined : 'true'}
              >
                {slot.pet ? (
                  <SimStandardCard
                    pet={slot.pet}
                    speciesEntry={speciesByGameId.get(slot.pet.gameId)}
                    sizeUnit={sizeUnit}
                  />
                ) : (
                  <span className="sim-standard-empty-no">
                    {activePage.kind === 'box' ? slot.slot : ''}
                  </span>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <div
            className="sim-page-grid"
            data-stagger-grid
            ref={gridStaggerRef}
            data-testid="sim-backpack-grid"
            data-page={activePage.key}
            aria-label={`${activeAccount} ${activePage.label} 背包格子`}
          >
            {activePage.slots.map((slot) =>
              slot.pet ? (
                <SimBackpackCard
                  key={slot.slot}
                  pet={slot.pet}
                  slot={slot.slot}
                  speciesEntry={speciesByGameId.get(slot.pet.gameId)}
                  sizeUnit={sizeUnit}
                  detailMetric={detailMetric}
                />
              ) : (
                <div
                  key={slot.slot}
                  className="sim-card sim-card-empty"
                  data-testid="sim-backpack-empty-slot"
                  data-slot={slot.slot}
                  aria-hidden="true"
                >
                  {activePage.kind === 'box' ? slot.slot : ''}
                </div>
              ),
            )}
          </div>
        )}
      </div>

      <footer className="sim-page-footer" data-testid="sim-backpack-footer">
        <div className="sim-page-footer-left">
          {activePage ? (
            <span className="sim-page-box" data-testid="sim-backpack-box">
              {activePage.label} · {activePage.filled}/30
            </span>
          ) : null}
        </div>
        {activePage ? (
          <>
          <div className="sim-page-pager">
            {showPageJump ? (
              <button
                type="button"
                className="sim-page-nav sim-page-jump min-w-[2.4rem] whitespace-nowrap px-1"
                onClick={() => goToPage(safePageIndex - PAGE_JUMP)}
                disabled={safePageIndex <= 0}
                aria-label={`后退 ${PAGE_JUMP} 页`}
                data-testid="sim-backpack-back10"
              >
                -10
              </button>
            ) : null}
            <button
              type="button"
              className="sim-page-nav"
              onClick={() => goToPage(safePageIndex - 1)}
              disabled={safePageIndex <= 0}
              aria-label="上一页"
              data-testid="sim-backpack-prev"
            >
              ‹
            </button>
            <div className="sim-page-chips" ref={chipsRef} data-testid="sim-backpack-pages">
              {visiblePageEntries.map(({ page, index }) => (
                <button
                  key={page.key}
                  type="button"
                  className="sim-page-chip"
                  aria-current={index === safePageIndex ? 'page' : undefined}
                  aria-label={`第 ${index + 1} 页 ${page.label}`}
                  title={page.label}
                  onClick={() => goToPage(index)}
                  data-testid={`sim-backpack-page-${index}`}
                >
                  {pageChipLabel(page, index)}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="sim-page-nav"
              onClick={() => goToPage(safePageIndex + 1)}
              disabled={safePageIndex >= pages.length - 1}
              aria-label="下一页"
              data-testid="sim-backpack-next"
            >
              ›
            </button>
            {showPageJump ? (
              <button
                type="button"
                className="sim-page-nav sim-page-jump min-w-[2.4rem] whitespace-nowrap px-1"
                onClick={() => goToPage(safePageIndex + PAGE_JUMP)}
                disabled={safePageIndex >= pages.length - 1}
                aria-label={`前进 ${PAGE_JUMP} 页`}
                data-testid="sim-backpack-forward10"
              >
                +10
              </button>
            ) : null}
          </div>
          <span
            className="sim-page-count"
            data-testid="sim-backpack-page-count"
            title={`第 ${safePageIndex + 1} 页 / 共 ${pages.length} 页`}
          >
            {safePageIndex + 1}/{pages.length}
          </span>
          </>
        ) : (
          <>
            <span />
            <span />
          </>
        )}
      </footer>
    </main>
  );
}

/** 账号页签只显示基础名（如「洛筱」），全名放在 title 里，免得 2/3 宽度下挤成一团。 */

function pageChipLabel(page: SimBackpackPage, index: number): string {
  if (page.kind === 'offbox') return '外';
  const number = page.boxNumber;
  if (number != null && Number.isFinite(number) && number !== Number.MAX_SAFE_INTEGER) {
    return String(number).padStart(2, '0');
  }
  return String(index + 1).padStart(2, '0');
}

function SimStandardCard({
  pet,
  speciesEntry,
  sizeUnit,
}: {
  pet: OwnedPet;
  speciesEntry: SpeciesEntry | undefined;
  sizeUnit: SizeUnit;
}) {
  const fullName = speciesDisplayName(speciesEntry, pet.name) || '未知精灵';
  const nature = pet.nature || '未知';
  const groups = (speciesEntry?.eggGroups ?? [])
    .filter((group) => group >= 2 && group <= 15)
    .map((group) => eggGroupNames[group] ?? `蛋组${group}`);
  const bodyIcon = petBodyMedalIcon(pet.medalBody, pet.weightPercent);
  const voiceIcon = petVoiceMedalIcon(pet.voiceDb);
  const voiceName = voiceMedalName(pet.voiceDb);
  const dbText =
    typeof pet.voiceDb === 'number' && Number.isFinite(pet.voiceDb) ? `${pet.voiceDb}dB` : '—dB';
  const sizeValue = sizeUnit === 'value';
  const meters = heightMetersOf(speciesEntry?.heightSize, pet.heightPercent);
  const kilograms = weightKgOf(speciesEntry?.bodySize, pet.weightPercent);
  const heightText =
    sizeValue && meters !== null ? `${meters.toFixed(2)}m` : formatPercent(pet.heightPercent);
  const weightText =
    sizeValue && kilograms !== null ? `${kilograms.toFixed(1)}kg` : formatPercent(pet.weightPercent);
  const boxLabel = pet.boxGroup || '盒外精灵';
  const position =
    boxLabel === '盒外精灵'
      ? '盒外精灵'
      : pet.slotOrder != null
        ? `第 ${pet.slotOrder} 位`
        : '';
  const genderTone =
    pet.gender === '母'
      ? 'sim-card-female'
      : pet.gender === '公'
        ? 'sim-card-male'
        : 'sim-card-unknown';
  /** 没有奖牌时 CSS 把声音上移到奖牌行（2026-11-30 用户口径）。 */
  const hasMedal = Boolean(bodyIcon || voiceIcon);

  return (
    <article
      className={`sim-std-card ${genderTone}${hasMedal ? '' : ' sim-std-no-medal'}`}
      title={`${fullName} · ${pet.account} · ${boxLabel}${position ? ` ${position}` : ''}`}
      aria-label={`${fullName}，${pet.gender}，性格${nature}，声音${dbText}，高${heightText}，重${weightText}`}
    >
      <span className="sim-std-top">
        <span className="sim-std-avatar">
          <PetAvatar
            gameId={speciesEntry?.gameId ?? pet.gameId}
            name={fullName}
            shiny={Boolean(pet.isShiny)}
            size={48}
          />
        </span>
        <span className="sim-std-right">
          {speciesEntry?.number ? (
            <span className="sim-std-no">No.{speciesEntry.number}</span>
          ) : null}
          <span className="sim-std-eggs">
            {groups.slice(0, 2).map((group) => (
              <span key={group} title={group}>
                {group}
              </span>
            ))}
          </span>
          <span className="sim-std-nature">
            <GenderMark gender={pet.gender} />
            <span className="sim-std-nature-text" title={nature}>
              {nature}
            </span>
          </span>
          <span className="sim-std-medals">
            {bodyIcon ? <img src={bodyIcon} alt={pet.medalBody} title={pet.medalBody} /> : null}
            {voiceIcon ? <img src={voiceIcon} alt={voiceName ?? ''} title={voiceName ?? ''} /> : null}
          </span>
          <span className="sim-std-db">{dbText}</span>
        </span>
      </span>
      <span
        className="sim-std-name"
        title={fullName}
        data-name-length={fullName.length > 10 ? 'long' : fullName.length > 7 ? 'mid' : 'short'}
      >
        {fullName}
      </span>
      <span className="sim-std-details">
        高{heightText} · 重{weightText}
      </span>
    </article>
  );
}

function SimBackpackCard({
  pet,
  slot,
  speciesEntry,
  sizeUnit,
  detailMetric,
}: {
  pet: OwnedPet;
  slot: number;
  speciesEntry: SpeciesEntry | undefined;
  sizeUnit: SizeUnit;
  detailMetric: CardDetailMetric;
}) {
  const fullName = speciesDisplayName(speciesEntry, pet.name) || '未知精灵';
  const displayName = compactPetName(fullName) || fullName;
  const nature = pet.nature || '未知';
  const bodyIcon = petBodyMedalIcon(pet.medalBody, pet.weightPercent);
  const voiceIcon = petVoiceMedalIcon(pet.voiceDb);
  const voiceName = voiceMedalName(pet.voiceDb);
  const dbText =
    typeof pet.voiceDb === 'number' && Number.isFinite(pet.voiceDb) ? `${pet.voiceDb}dB` : '—dB';
  // 只显示筛选头部「体重 / 身高」当前选中的那一个成长数据，位置在声音上方（2026-12-06 用户口径）
  const sizeValue = sizeUnit === 'value';
  const meters = heightMetersOf(speciesEntry?.heightSize, pet.heightPercent);
  const kilograms = weightKgOf(speciesEntry?.bodySize, pet.weightPercent);
  const heightText =
    sizeValue && meters !== null ? `${meters.toFixed(2)}m` : formatPercent(pet.heightPercent);
  const weightText =
    sizeValue && kilograms !== null ? `${kilograms.toFixed(1)}kg` : formatPercent(pet.weightPercent);
  const sizeText = detailMetric === 'weight' ? `重${weightText}` : `高${heightText}`;
  const boxLabel = pet.boxGroup || '盒外精灵';
  const position =
    boxLabel === '盒外精灵'
      ? '盒外精灵'
      : pet.slotOrder != null
        ? `第 ${pet.slotOrder} 位`
        : `第 ${slot} 格`;
  const positionText = boxLabel === '盒外精灵' ? '盒外精灵' : `${boxLabel} ${position}`;

  const genderTone =
    pet.gender === '母'
      ? 'sim-card-female'
      : pet.gender === '公'
        ? 'sim-card-male'
        : 'sim-card-unknown';
  /** 没有奖牌时 CSS 把声音上移贴着性格（2026-11-27 用户口径）。 */
  const hasMedal = Boolean(bodyIcon || voiceIcon);

  return (
    <article
      className={`sim-card ${genderTone}${hasMedal ? '' : ' sim-card-no-medal'}`}
      data-testid="sim-backpack-pet"
      data-slot={slot}
      data-account={pet.account}
      data-box={boxLabel}
      title={`${fullName} · ${pet.account} · ${positionText}`}
      aria-label={`${fullName}，${pet.gender}，性格${nature}，声音${dbText}，高${heightText}，重${weightText}，${pet.account} ${positionText}`}
    >
      <span className="sim-card-body">
        <span className="sim-card-avatar">
          <PetAvatar
            gameId={speciesEntry?.gameId ?? pet.gameId}
            name={fullName}
            shiny={Boolean(pet.isShiny)}
            size={48}
          />
        </span>
        <span className="sim-card-stats">
          <span className="sim-card-nature">
            <GenderMark gender={pet.gender} />
            <span className="sim-card-nature-text" title={`性格：${nature}`}>
              {nature}
            </span>
          </span>
          <span className="sim-card-medals">
            {bodyIcon ? <img src={bodyIcon} alt={pet.medalBody} title={pet.medalBody} /> : null}
            {voiceIcon ? <img src={voiceIcon} alt={voiceName ?? ''} title={voiceName ?? ''} /> : null}
          </span>
          <span className="sim-card-db">{dbText}</span>
        </span>
      </span>
      <span className="sim-card-name" title={fullName}>
        {displayName}
      </span>
      <span className="sim-card-size" title={sizeText} data-testid="sim-backpack-size">
        {sizeText}
      </span>
    </article>
  );
}
