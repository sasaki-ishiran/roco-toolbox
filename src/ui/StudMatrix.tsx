import type { NavigationIntent } from './navigation';
import { setMarketIntent } from './market/marketIntent';
import { gapMarketIntentOf } from './market/gapMarketIntent';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLockBodyScroll } from './primitives/useLockBodyScroll';
import { gradeLabel, type TargetGrade, type TargetMode } from '../domain/petFilters';
import {
  buildStudMatrix,
  representativeOf,
  studMatrixPickKey,
  type StudMatrixCell,
  type StudMatrixPet,
} from '../domain/studMatrix';
import type { CoverageSlot } from '../domain/studCoverage';
import type { NatureColumnGroup } from '../domain/coverageTargets';
import { transferPairsForCells, type StudTransferPair } from '../domain/studTransfer';
import type { StudRecommendation } from '../domain/suggestions';
import { recommendedNaturesForSpecies } from '../domain/studRecommendations';
import { buildPriorityStuds, priorityStudRank } from '../domain/studPriority';
import { isBreedableGroup } from '../domain/eggs';
import { rarityIcon } from '../domain/petIcons';
import { speciesDisplayName } from '../domain/speciesName';
import type { OwnedPet, SpeciesEntry } from '../domain/types';
import { PetAvatar } from './PetAvatar';
import { clearStudMatrixPick, setStudMatrixPick, useStudMatrixPicks } from './studMatrixStore';
import { GapFillDialog } from './GapFillDialog';
import type { NestPlan } from '../domain/nestPlan';
import { buildStudCandidates } from '../domain/studCandidates';
import { findStudGapFill } from '../domain/gapFill';
import { EmptyState } from './EmptyState';


/**
 * 列宽 / 格子高度（2026-10-29 用户要求「左侧蛋组太占地方，卡片再收缩一点」）：
 * 蛋组列 64 → 52 → 35（2026-10-30 再缩到约 2/3），性格列 60，格子 52（头像仍 32）。
 * 蛋组列 35px 够放三字名（3×9px + 内边距 4px = 31px，图鉴蛋组名最长 3 字）；
 * 单元格仍带 truncate + title 兜底，防以后出现更长的名字。
 */
const EGG_GROUP_COL_WIDTH = 35;
const NATURE_COL_WIDTH = 60;
const CELL_HEIGHT = 52;

export interface StudMatrixProps {
  /** 覆盖度槽位（蛋组 × 目标性格 × 档位），来自全局筛选 */
  slots: CoverageSlot[];
  owned: OwnedPet[];
  /**
   * 其他账号的精灵（2026-11-02）：只在单账号视角传入。
   * 用来判断缺口格有没有别的号能出这颗蛋；不传就不显示「补」角标与配对。
   */
  transferPets?: OwnedPet[];
  /** 单账号视角的目标号（「加入配窝建议」记到它名下）。 */
  transferTarget?: string;
  species: SpeciesEntry[];
  speciesByGameId: Map<number, SpeciesEntry>;
  eggGroupNames: Record<number, string>;
  mode: TargetMode;
  /** 「优质种公推荐」（与看板 / 求种公同源）：用来填还没收集的格子。 */
  recommendations?: StudRecommendation[];
  /** 配窝方案（按号）：算这一格谁家能配、谁家能传蛋 */
  plans?: readonly NestPlan[];
  /** 当前选中的号（不在里面的号算「跨号」） */
  accountNames?: readonly string[];
  /** 去集市筛选（2026-12-08） */
  onNavigate?: (intent: NavigationIntent) => void;
  /** 「六大类 / 表情」聚合列：分组名作列头，任一底层性格的种公都命中该格。 */
  natureGroups?: readonly NatureColumnGroup[];
  /** 只看异色：缺口格的推荐种公头像也走异色立绘。 */
  shinyOnly?: boolean;
}

export interface StudDemandGroup {
  id: string;
  name: string;
}

interface PickerState {
  grade: TargetGrade;
  cell: StudMatrixCell;
}

/** 格子里填的推荐种公（精确推荐或同蛋组兜底都收敛成这一形状）。 */
interface CellRecommendation {
  gameId: number;
  displayName: string;
}

/**
 * 炫彩角标（2026-11-01 R2-5-L01）：头像按「只有异色用异色立绘」取值（炫彩传 false），
 * 导致炫彩种公在阵列 / 换代表弹层里与普通种公没有区别，这里补一个右上角稀有度角标
 * （图标与紧凑卡同一套，见 petIcons.rarityIcon）。
 */
const rarityBadge = (isShiny: boolean, isColorful: boolean): string | null =>
  isColorful ? rarityIcon(isShiny ? 'shiny-colorful' : 'colorful') : null;

/**
 * 格子里的名字（2026-10-28 用户口径）：不展示形态，只留 `_` 前的基础名。
 * 例：`雪绒鸟_夏天的样子` → `雪绒鸟`；`棋骑士_白子` → `棋骑士`；没有形态的原样保留。
 * 2026-11-01 R2-5-L04：不再按整串长度判断——总长正好 6 的形态名会被漏掉，长度交给 CSS truncate。
 */
export function studMatrixCellName(name: string): string {
  const base = name.split('_')[0] ?? name;
  return base !== name ? base : name;
}

/**
 * 种公阵列（2026-10-28）：行 = 蛋组、列 = 目标性格并集、档位做 tab。
 *
 * - 每格展示排序第一的种公；**多只时在名字下方显示小数字**，点格子弹层换代表。
 * - 代表选择记在本机（`roco.studMatrixPicks`），刷新/重开还在；可「恢复自动」。
 * - 某组没把该性格列为目标 → 淡灰「—」，不算缺口。
 */
export function StudMatrix({
  slots,
  owned,
  transferPets,
  species,
  speciesByGameId,
  eggGroupNames,
  mode,
  recommendations = [],
  plans = [],
  accountNames = [],
  onNavigate,
  natureGroups,
  shinyOnly = false,
}: StudMatrixProps) {
  const grades = useMemo(() => {
    const order: TargetGrade[] = [
      '大婉',
      '小婉',
      '大粗',
      '小粗',
      '大块头',
      '小不点',
      '婉转声',
      '+100',
      '粗嗓门',
      '-100',
    ];
    return order.filter((grade) => slots.some((slot) => slot.grade === grade));
  }, [slots]);

  const [activeGrade, setActiveGrade] = useState<TargetGrade>(grades[0] ?? '大婉');
  const grade = grades.includes(activeGrade) ? activeGrade : grades[0] ?? '大婉';

  const { picks } = useStudMatrixPicks();
  const groupByLabel = useMemo(
    () => new Map((natureGroups ?? []).map((group) => [group.label, group.natures])),
    [natureGroups],
  );
  const labelOfNature = useMemo(() => {
    const map = new Map<string, string>();
    for (const group of natureGroups ?? []) {
      for (const name of group.natures) {
        if (!map.has(name)) map.set(name, group.label);
      }
    }
    return map;
  }, [natureGroups]);
  const hasGrouping = Boolean(natureGroups?.length);
  const matrix = useMemo(
    () =>
      buildStudMatrix({
        slots,
        owned,
        species,
        speciesByGameId,
        eggGroupNames,
        mode,
        grade,
        natureGroups,
      }),
    [slots, owned, species, speciesByGameId, eggGroupNames, mode, grade, natureGroups],
  );

  /**
   * 矩阵卡片按左侧空白等比放大（2026-11-21 用户口径）。
   * 表格基础宽 = 蛋组列 + 性格列；容器还有空宽时整体 zoom 放大，比例不变；
   * 窄屏（基础宽都放不下）保持 100%，照旧横向滑动。
   */
  const matrixScrollRef = useRef<HTMLDivElement | null>(null);
  const [matrixScale, setMatrixScale] = useState(1);
  const baseTableWidth = EGG_GROUP_COL_WIDTH + matrix.natures.length * NATURE_COL_WIDTH;
  useLayoutEffect(() => {
    const scroller = matrixScrollRef.current;
    if (!scroller || matrix.natures.length === 0) {
      setMatrixScale(1);
      return;
    }
    const apply = (available: number) => {
      if (!available) return;
      // 留 1% 余量，避免 sub-pixel 四舍五入后多出一条横向滚动条
      const next = Math.floor(Math.min(available / baseTableWidth, 2.5) * 100) / 100;
      const target = next > 1 ? next : 1;
      setMatrixScale((prev) => (prev === target ? prev : target));
    };
    if (typeof ResizeObserver !== 'undefined') {
      // 2026-12-22 性能：不在 layout effect 里同步读 clientWidth。
      // 那会在矩阵 DOM 刚挂上时强制同步回流一次（300 只精灵实测约 150ms），
      // 紧接着 setMatrixScale 又触发一轮渲染 + 布局。改为用 ResizeObserver 给的内容宽度，
      // 布局由浏览器正常做一次，回调里只做纯计算。
      const observer = new ResizeObserver((entries) => {
        const entry = entries[entries.length - 1];
        apply(entry ? entry.contentRect.width : scroller.clientWidth);
      });
      observer.observe(scroller);
      return () => observer.disconnect();
    }
    const measure = () => apply(scroller.clientWidth);
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [baseTableWidth, matrix.natures.length]);

  /** 缺口格里，其他号能出哪颗蛋（每个源号只留概率最高的一对）。 */
  const transferByCell = useMemo(() => {
    if (!transferPets) return new Map<string, StudTransferPair[]>();
    const cells = matrix.rows.flatMap((row) =>
      row.cells
        .filter((cell) => cell.targeted && cell.candidates.length === 0)
        .flatMap((cell) => {
          const names = groupByLabel.get(cell.natureName) ?? [cell.natureName];
          return names.map((natureName) => ({ groupId: cell.groupId, natureName }));
        }),
    );
    return transferPairsForCells(transferPets, cells, grade, species);
  }, [transferPets, groupByLabel, matrix, grade, species]);
  /** 还没收集的格子填什么推荐种公：按「蛋组 + 性格 + 当前档位」对上。 */
  const recommendationByCell = useMemo(() => {
    const map = new Map<string, StudRecommendation>();
    for (const rec of recommendations) {
      if (rec.grade !== grade) continue;
      for (const groupId of rec.groupIds) {
        const column = hasGrouping ? labelOfNature.get(rec.natureName) ?? rec.natureName : rec.natureName;
        const key = `${groupId}::${column}`;
        if (!map.has(key)) map.set(key, rec);
      }
    }
    return map;
  }, [recommendations, grade, hasGrouping, labelOfNature]);

  /**
   * 用户 2026-12-26 给定的优先推荐清单：7 只桥接种公优先填缺口格，
   * 覆盖该蛋组且推荐性格对得上列的排前面；不在清单里的蛋组回退到原推荐。
   */
  const priorityByCell = useMemo(() => {
    const entries = buildPriorityStuds(species);
    const map = new Map<string, CellRecommendation>();
    if (entries.length === 0) return map;
    for (const row of matrix.rows) {
      for (const cell of row.cells) {
        if (!cell.targeted) continue;
        const covers = entries.filter((item) => item.groups.includes(cell.groupId));
        if (covers.length === 0) continue;
        const columnNatures = groupByLabel.get(cell.natureName);
        const pick =
          covers.find((item) => {
            const recommended = recommendedNaturesForSpecies(item.entry);
            return columnNatures
              ? recommended.some((name) => columnNatures.includes(name))
              : recommended.includes(cell.natureName);
          }) ?? covers[0];
        map.set(`${cell.groupId}::${cell.natureName}`, {
          gameId: pick.gameId,
          displayName: pick.displayName,
        });
      }
    }
    return map;
  }, [matrix.rows, groupByLabel, species]);

  /**
   * 精确推荐只覆盖「有物种把该性格列为推荐」的格子；剩下的缺口按蛋组兜底挑一只
   * 能出公的蛋物种，保证每个选中的格子都能看到「该补哪只」（2026-10-28 用户反馈）。
   */
  const fallbackByCell = useMemo(() => {
    const ownedEggIds = new Set<number>();
    for (const pet of owned) {
      const eggGameId = speciesByGameId.get(pet.gameId)?.eggGameId;
      if (eggGameId != null) ownedEggIds.add(eggGameId);
    }
    const byGroup = new Map<number, SpeciesEntry[]>();
    for (const entry of species) {
      // 只能推荐「本身就是一颗蛋」且能出公的物种
      if (entry.eggGameId !== entry.gameId) continue;
      if (entry.maleCapable !== true) continue;
      for (const groupId of (entry.eggGroups ?? []).filter(isBreedableGroup)) {
        const list = byGroup.get(groupId) ?? [];
        list.push(entry);
        byGroup.set(groupId, list);
      }
    }
    for (const list of byGroup.values()) {
      list.sort(
        (a, b) => priorityStudRank(a.gameId) - priorityStudRank(b.gameId) || a.gameId - b.gameId,
      );
    }

    const map = new Map<string, CellRecommendation>();
    for (const row of matrix.rows) {
      for (const cell of row.cells) {
        if (!cell.targeted) continue;
        const key = `${cell.groupId}::${cell.natureName}`;
        if (recommendationByCell.has(key) || map.has(key)) continue;
        const candidates = byGroup.get(cell.groupId) ?? [];
        if (candidates.length === 0) continue;
        // 优先未拥有的；同组里优先「推荐性格里包含这个性格」的物种
        const unowned = candidates.filter((entry) => !ownedEggIds.has(entry.gameId));
        const pool = unowned.length > 0 ? unowned : candidates;
        const columnNatures = groupByLabel.get(cell.natureName);
        const entry =
          pool.find((item) => {
            const recommended = recommendedNaturesForSpecies(item);
            return columnNatures
              ? recommended.some((name) => columnNatures.includes(name))
              : recommended.includes(cell.natureName);
          }) ??
          pool[0];
        map.set(key, {
          gameId: entry.gameId,
          displayName: speciesDisplayName(entry, entry.name),
        });
      }
    }
    return map;
  }, [matrix.rows, recommendationByCell, groupByLabel, species, speciesByGameId, owned]);
  const [picker, setPicker] = useState<PickerState | null>(null);
  /** 点缺口格看「怎么补」：堆叠卡切换种公（性格由格子锁定） */
  const [gapCell, setGapCell] = useState<{ grade: TargetGrade; cell: StudMatrixCell } | null>(null);

  return (
    <section
      className="rounded-2xl bg-white p-2.5 shadow-sm"
      data-testid="stud-matrix"
      aria-label="种公阵列"
    >
      {/* 卡片标题与副标题去掉（2026-11-19 用户口径）：导航已经是「收集 · 种公」 */}

      {grades.length > 0 ? (
        <div className="flex items-center gap-1" role="group" aria-label="阵列档位" data-testid="stud-grade-row">
          {grades.map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => setActiveGrade(item)}
              aria-pressed={item === grade}
              data-testid={`stud-matrix-grade-${item}`}
              className={`min-h-[28px] rounded-md px-1.5 text-[10px] leading-[1.6] ${
                item === grade ? 'bg-emerald-600 text-on-accent' : 'bg-slate-100 text-slate-500'
              }`}
            >
              {gradeLabel(item, mode)}
            </button>
          ))}
          <span className="ml-auto truncate text-[10px] text-slate-400" data-testid="stud-matrix-hint">
            左右滑动看更多性格
          </span>
        </div>
      ) : null}

      {/* 2026-10-28：表格只做横向滚动；不要加 touch-pan-x，否则触摸表格区域时整页上下也滑不动 */}
      {grades.length === 0 ? (
        <div data-testid="stud-matrix-empty">
          <EmptyState
            actionLabel="去看板选目标"
            actionOnly
            onGoImport={onNavigate ? () => onNavigate({ type: 'tab', page: 'dashboard' }) : undefined}
          />
        </div>
      ) : matrix.natures.length === 0 ? (
        <p className="mt-2 text-xs text-slate-400" data-testid="stud-matrix-no-nature">
          当前奖牌组合下没有选中的目标性格。
        </p>
      ) : (
        <div
          ref={matrixScrollRef}
          className="mt-2 overflow-x-auto overscroll-x-contain"
          data-testid="stud-matrix-scroll"
          data-matrix-scale={matrixScale}
        >
          <table
            className="table-fixed border-separate border-spacing-0 text-[10px]"
            style={{ width: `${baseTableWidth}px`, zoom: matrixScale }}
          >
            <colgroup>
              <col style={{ width: `${EGG_GROUP_COL_WIDTH}px` }} />
              {matrix.natures.map((nature) => (
                <col key={nature} style={{ width: `${NATURE_COL_WIDTH}px` }} />
              ))}
            </colgroup>
            <thead>
              <tr>
                {/* 左上角只写「蛋组」：列宽 35px 放不下「蛋组 / 性格」一行，
                    右侧表头本来就是性格名（2026-10-30 用户口径「一横显示」） */}
                <th
                  className="sticky left-0 z-10 bg-white px-0.5 pb-1 text-left font-normal text-[9px] leading-tight text-slate-400"
                  aria-label="蛋组"
                >
                  蛋组
                </th>
                {matrix.natures.map((nature) => (
                  <th
                    key={nature}
                    className="px-0.5 pb-1 text-center font-medium text-slate-500"
                    title={groupByLabel.get(nature)?.join(' / ')}
                  >
                    {nature}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {matrix.rows.map((row) => (
                <tr key={row.groupId}>
                  <th
                    className="sticky left-0 z-10 truncate whitespace-nowrap bg-white px-0.5 py-0.5 text-left text-[9px] font-normal leading-tight text-slate-500"
                    title={row.groupLabel}
                  >
                    {row.groupLabel}
                  </th>
                  {row.cells.map((cell) => {
                    const cellKey = `${cell.groupId}::${cell.natureName}`;
                    return (
                      <td key={cell.natureName} className="p-0.5 align-middle">
                        <MatrixCell
                          cell={cell}
                          grade={grade}
                          picks={picks}
                          recommendation={
                            priorityByCell.get(cellKey) ??
                            recommendationByCell.get(cellKey) ??
                            fallbackByCell.get(cellKey)
                          }
                          onOpen={() => setPicker({ grade, cell })}
                          onGap={() => setGapCell({ grade, cell })}
                          transferFill={transferByCell.has(cellKey)}
                          recommendationShiny={shinyOnly}
                        />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {gapCell ? (() => {
        const key = {
          groupId: gapCell.cell.groupId,
          natureName: gapCell.cell.natureName,
          grade: gapCell.grade,
        };
        const label = eggGroupNames[gapCell.cell.groupId] ?? `蛋组${gapCell.cell.groupId}`;
        return (
          <GapFillDialog
            target={{
              kind: 'stud',
              name: `${label} · ${gapCell.cell.natureName}`,
              gameId: null,
              natures: [...(groupByLabel.get(gapCell.cell.natureName) ?? [gapCell.cell.natureName])],
              eggGroupLabels: [label],
              tag: '缺口',
              targetLabel: gradeLabel(gapCell.grade, mode),
            }}
            fill={findStudGapFill(key, plans, accountNames)}
            onGoMarket={() => {
              setMarketIntent(
                gapMarketIntentOf({ gameId: null, name: label, natures: [gapCell.cell.natureName] }),
              );
              onNavigate?.({ type: 'open-market', view: 'browse' });
            }}
            eyebrow="种公缺口 · 怎么补"
            studCandidates={buildStudCandidates({
              cell: key,
              plans,
              accounts: accountNames,
              owned,
              species,
            })}
            onSelectStud={(candidate) => {
              if (!candidate.petKey) return;
              setStudMatrixPick(
                studMatrixPickKey(gapCell.grade, gapCell.cell.groupId, gapCell.cell),
                candidate.petKey,
              );
              setGapCell(null);
            }}
            onClose={() => setGapCell(null)}
          />
        );
      })() : null}

      {picker ? (
        <PickerSheet
          grade={picker.grade}
          mode={mode}
          cell={picker.cell}
          picks={picks}
          onClose={() => setPicker(null)}
        />
      ) : null}

    </section>
  );
}

function MatrixCell({
  cell,
  grade,
  picks,
  recommendation,
  recommendationShiny = false,
  transferFill,
  onOpen,
  onGap,
}: {
  cell: StudMatrixCell;
  grade: TargetGrade;
  picks: Record<string, string>;
  recommendation?: CellRecommendation;
  /** 推荐种公头像是否走异色立绘（勾选异色时）。 */
  recommendationShiny?: boolean;
  /** 其他号能出这个格子需要的蛋（2026-11-02，单账号视角才可能为真）。 */
  transferFill?: boolean;
  onOpen: () => void;
  /** 点缺口格开「怎么补」悬浮窗（2026-11-19 用户口径）。 */
  onGap?: () => void;
}) {
  if (!cell.targeted) {
    return (
      <span
        className="flex w-full items-center justify-center rounded bg-slate-50 text-slate-300"
        style={{ height: CELL_HEIGHT }}
      >
        —
      </span>
    );
  }
  const rep = representativeOf(cell, picks, grade);
  const transferBadge = transferFill ? (
    <span
      className="absolute bottom-0.5 right-0.5 rounded bg-white/85 px-0.5 text-[8px] leading-tight text-sky-700"
      data-testid={`stud-cell-transfer-${cell.groupId}-${cell.natureName}`}
      title="其他号能出这颗蛋"
    >
      补
    </span>
  ) : null;
  if (!rep) {
    // 还没收集到：用「优质种公推荐」里对应的那只填上，淡黄色表示这是推荐目标
    if (recommendation) {
      const recName = studMatrixCellName(recommendation.displayName);
      const body = (
        <>
          <PetAvatar
            gameId={recommendation.gameId}
            name={recName}
            shiny={recommendationShiny}
            size={32}
          />
          <span className="w-full truncate text-center text-[9px] leading-tight text-amber-800">
            {recName}
          </span>
          <span className="absolute right-0.5 top-0.5 rounded bg-white/85 px-0.5 text-[8px] leading-tight text-amber-700">
            荐
          </span>
          {transferBadge}
        </>
      );
      const shell =
        'relative flex w-full flex-col items-center justify-center gap-0.5 overflow-hidden rounded bg-amber-50 px-0.5 py-0.5 ring-1 ring-inset ring-amber-200';
      return (
        <button
          type="button"
          onClick={onGap}
          className={shell}
          style={{ height: CELL_HEIGHT }}
          data-testid={`stud-cell-recommend-${cell.groupId}-${cell.natureName}`}
          title={`推荐种公：${recommendation.displayName}；点击看怎么补`}
        >
          {body}
        </button>
      );
    }
    const grayShell =
      'relative flex w-full items-center justify-center overflow-hidden rounded bg-slate-100 text-[10px] text-slate-400';
    const grayBody = <>缺{transferBadge}</>;
    return (
      <button
        type="button"
        onClick={onGap}
        className={grayShell}
        style={{ height: CELL_HEIGHT }}
        data-testid={`stud-cell-empty-${cell.groupId}-${cell.natureName}`}
        title="缺少这只种公；点击看怎么补"
      >
        {grayBody}
      </button>
    );
  }
  const count = cell.candidates.length;
  const cellName = studMatrixCellName(rep.name);
  const raritySrc = rarityBadge(rep.isShiny, rep.isColorful);
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`${cell.natureName} 种公 ${rep.name}，共 ${count} 只，点击选择代表`}
      data-testid={`stud-cell-${cell.groupId}-${cell.natureName}`}
      className="relative flex w-full flex-col items-center justify-center gap-0.5 overflow-hidden rounded bg-emerald-50/50 px-0.5 py-0.5 ring-1 ring-inset ring-emerald-100"
      style={{ height: CELL_HEIGHT }}
    >
      <span className="relative inline-flex">
        <PetAvatar gameId={rep.gameId} name={cellName} shiny={rep.isShiny} size={32} />
        {raritySrc ? (
          <img
            src={raritySrc}
            alt=""
            className="absolute -right-1 -top-1 h-3.5 w-3.5 drop-shadow-sm"
            data-testid={`stud-cell-rarity-${cell.groupId}-${cell.natureName}`}
          />
        ) : null}
      </span>
      <span
        className="w-full truncate text-center text-[9px] leading-tight text-slate-700"
        title={rep.name}
      >
        {cellName}
      </span>
      {count > 1 ? (
        <span
          className="absolute right-0.5 top-0.5 rounded bg-white/85 px-0.5 text-[8px] leading-tight text-slate-500"
          data-testid={`stud-cell-count-${cell.groupId}-${cell.natureName}`}
        >
          {count}
        </span>
      ) : null}
    </button>
  );
}

function PickerSheet({
  grade,
  mode,
  cell,
  picks,
  onClose,
}: {
  grade: TargetGrade;
  mode: TargetMode;
  cell: StudMatrixCell;
  picks: Record<string, string>;
  onClose: () => void;
}) {
  useLockBodyScroll(true);
  const key = studMatrixPickKey(grade, cell.groupId, cell);
  const auto = cell.candidates[0] ?? null;
  const picked = picks[key] ? cell.candidates.find((pet) => pet.key === picks[key]) : undefined;

  const choose = (pet: StudMatrixPet) => {
    setStudMatrixPick(key, pet.key);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[var(--color-scrim)] p-2"
      onClick={onClose}
      data-testid="stud-picker"
    >
      <div
        className="max-h-[75vh] w-full max-w-md overflow-hidden rounded-2xl border border-[color:var(--color-hero-line)] bg-white p-3"
        style={{ boxShadow: 'var(--shadow-sheet)' }}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="flex items-baseline justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900">选择代表种公</h3>
          <span className="text-[10px] text-slate-400">
            {cell.natureName} · {gradeLabel(grade, mode)} · {cell.candidates.length} 只
          </span>
        </header>
        <ul className="mt-2 max-h-[52vh] space-y-1 overflow-y-auto">
          {cell.candidates.map((pet) => {
            const selected = picked ? picked.key === pet.key : auto?.key === pet.key;
            const raritySrc = rarityBadge(pet.isShiny, pet.isColorful);
            return (
              <li key={pet.key}>
                <button
                  type="button"
                  onClick={() => choose(pet)}
                  data-testid={`stud-picker-option-${pet.key}`}
                  aria-pressed={selected}
                  className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left ${
                    selected ? 'bg-emerald-50 ring-1 ring-emerald-500' : 'bg-slate-50'
                  }`}
                >
                  <span className="relative inline-flex shrink-0">
                    <PetAvatar gameId={pet.gameId} name={pet.name} shiny={pet.isShiny} size={32} />
                    {raritySrc ? (
                      <img
                        src={raritySrc}
                        alt=""
                        className="absolute -right-1 -top-1 h-3.5 w-3.5 drop-shadow-sm"
                        data-testid={`stud-picker-rarity-${pet.key}`}
                      />
                    ) : null}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-medium text-slate-800">{pet.name}</span>
                    <span className="block text-[10px] text-slate-500">
                      {pet.account} · {pet.weightPercent != null ? `${pet.weightPercent.toFixed(2)}%` : '—'}
                      {' · '}
                      {pet.voiceDb != null ? `${pet.voiceDb}dB` : '—'}
                    </span>
                  </span>
                  {selected ? <span className="text-[10px] text-emerald-700">当前</span> : null}
                </button>
              </li>
            );
          })}
        </ul>
        <footer className="mt-2 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              clearStudMatrixPick(key);
              onClose();
            }}
            data-testid="stud-picker-auto"
            className="min-h-[28px] rounded-md border border-slate-200 px-2 text-[11px] text-slate-500"
          >
            恢复自动
          </button>
          <button
            type="button"
            onClick={onClose}
            data-testid="stud-picker-close"
            className="min-h-[28px] rounded-md border border-slate-200 px-2 text-[11px] text-slate-500"
          >
            关闭
          </button>
        </footer>
      </div>
    </div>
  );
}
