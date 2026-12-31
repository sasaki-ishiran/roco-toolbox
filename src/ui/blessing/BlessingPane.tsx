import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { allNatureNames } from '../../data/catalog';
import {
  deleteBlessing,
  fetchBlessings,
  revokeBlessings,
  updateBlessingNature,
} from '../../api/blessings';
import {
  blessingCostOf,
  blessingHasNoSpeciality,
  blessingNatureOptions,
  blessingSpecialityOptions,
  blessingSpeciesOptionLabel,
  blessingSpeciesOptions,
  canonicalBlessingSpeciesName,
  filterBlessings,
  formatBlessingBonuses,
  NO_SPECIALITY,
  searchBlessingSpecies,
  speciesHasShiny,
  type BlessingFilter,
  type BlessingItem,
} from '../../domain/blessing';
import type { AccountSnapshot } from '../../domain/parseBackup';
import { ModalSurface } from '../primitives/ModalSurface';
import { OnlineStatusBadge } from '../OnlineStatusBadge';
import { PetAvatar } from '../PetAvatar';
import { BlessingPublishSheet } from './BlessingPublishSheet';
import { buildPosterGroups, posterDateStamp } from './poster';
import { renderBlessingPosterPng } from './posterCanvas';
import { popUndoBatch, pushUndoBatch, readUndoBatches, undoStorageKey } from './undoStore';

export interface BlessingPaneProps {
  /** 当前登录的小布账号 id（切换账号时重新拉列表） */
  me: string;
  snapshots: readonly AccountSnapshot[];
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : '操作失败，请稍后再试';

/** 批量撤回单次请求上限（与后端 MAX_REVOKE_PER_REQUEST 一致） */
const REVOKE_CHUNK = 500;

const chunksOf = <T,>(list: readonly T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
};

const formatDate = (ts: number): string => {
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

/**
 * 精灵赐福（换蛋页子页，2026-12-28）。
 *
 * - 浏览所有登录账号手动发布的「可赐福精灵」，互相可见；
 * - 筛选：性格 / 特长 / 精灵——精灵筛选是输入框（模糊搜索），候选项带对应头像（异色用异色头像、原色用原色头像）；
 * - 发布：自己从本机采集里挑精灵并发布；发布时才可见，可下架；
 * - 手动改性格：抓包分辨不出是否用道具改过，发布者手动改后自动标「使用道具修改」；
 * - 批量撤回（2026-12-29）：可勾选自己发布的精灵批量撤回，也可「回退上一步」一次撤回上次发布的那一批。
 */
export function BlessingPane({ me, snapshots }: BlessingPaneProps) {
  const [items, setItems] = useState<BlessingItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [filterNature, setFilterNature] = useState('');
  const [filterSpeciality, setFilterSpeciality] = useState('');
  const [filterSpecies, setFilterSpecies] = useState('');
  const [speciesQuery, setSpeciesQuery] = useState('');
  const [speciesSuggestOpen, setSpeciesSuggestOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [editing, setEditing] = useState<BlessingItem | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [editBusy, setEditBusy] = useState(false);
  const [rowBusy, setRowBusy] = useState('');
  const [selectMode, setSelectMode] = useState(false);
  const [pickedIds, setPickedIds] = useState<Set<string>>(() => new Set());
  const [bulkAction, setBulkAction] = useState<'' | 'undo' | 'revoke'>('');
  const [undoStack, setUndoStack] = useState<string[][]>([]);
  const [minePosterBusy, setMinePosterBusy] = useState(false);
  const [minePoster, setMinePoster] = useState<{ dataUrl: string; count: number; accounts: number } | null>(null);
  const seqRef = useRef(0);
  const undoKey = undoStorageKey(me);

  const load = useCallback(async () => {
    const seq = ++seqRef.current;
    setLoading(true);
    setError('');
    try {
      const list = await fetchBlessings();
      if (seq === seqRef.current) setItems(list);
    } catch (err) {
      if (seq === seqRef.current) setError(messageOf(err));
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load, me]);
  useEffect(() => {
    setUndoStack(readUndoBatches(undoKey));
    setSelectMode(false);
    setPickedIds(new Set());
  }, [undoKey]);
  useEffect(() => {
    if (!me) setPublishOpen(false);
  }, [me]);

  const natureOptions = useMemo(() => blessingNatureOptions(items), [items]);
  const specialityOptions = useMemo(() => blessingSpecialityOptions(items), [items]);
  const speciesOptions = useMemo(() => blessingSpeciesOptions(items), [items]);
  const hasNoSpeciality = useMemo(() => blessingHasNoSpeciality(items), [items]);
  const mineItems = useMemo(() => items.filter((item) => item.mine), [items]);
  const uidByAccount = useMemo(() => {
    const map = new Map<string, string>();
    for (const snap of snapshots) {
      if (snap.accountName && snap.gameId > 0 && !map.has(snap.accountName)) {
        map.set(snap.accountName, String(snap.gameId));
      }
    }
    return map;
  }, [snapshots]);
  const mineIds = useMemo(() => new Set(mineItems.map((item) => item.id)), [mineItems]);
  const effectivePicked = useMemo(
    () => new Set([...pickedIds].filter((id) => mineIds.has(id))),
    [pickedIds, mineIds],
  );
  const lastBatch = undoStack.length > 0 ? undoStack[undoStack.length - 1] : null;
  const undoIds = lastBatch ? lastBatch.filter((id) => mineIds.has(id)) : [];
  const existingKeys = useMemo(() => new Set(mineItems.map((item) => item.petKey)), [mineItems]);
  const filter: BlessingFilter = {
    nature: filterNature,
    speciality: filterSpeciality,
    species: filterSpecies,
  };
  const visibleItems = useMemo(() => filterBlessings(items, filter), [items, filterNature, filterSpeciality, filterSpecies]);
  const speciesSuggestions = useMemo(() => searchBlessingSpecies(speciesOptions, speciesQuery).slice(0, 8), [speciesOptions, speciesQuery]);
  const hasFilter = Boolean(filterNature || filterSpeciality || filterSpecies || speciesQuery.trim());
  const clearFilters = () => {
    setFilterNature('');
    setFilterSpeciality('');
    setFilterSpecies('');
    setSpeciesQuery('');
    setSpeciesSuggestOpen(false);
  };
  const pickSpecies = (option: (typeof speciesOptions)[number]) => {
    setFilterSpecies(option.key);
    setSpeciesQuery(blessingSpeciesOptionLabel(option));
    setSpeciesSuggestOpen(false);
  };

  const onPublished = (published: BlessingItem[], options?: { close?: boolean }) => {
    setItems((prev) => {
      const map = new Map(prev.map((item) => [item.id, item]));
      for (const item of published) map.set(item.id, item);
      return [...map.values()].sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));
    });
    setUndoStack(pushUndoBatch(undoKey, published.map((item) => item.id)));
    if (options?.close !== false) {
      setPublishOpen(false);
      setNotice(`已发布 ${published.length} 只可赐福精灵，其他人现在能看到了`);
    }
  };

  const openEdit = (item: BlessingItem) => {
    setEditing(item);
    setEditDraft(item.nature || allNatureNames[0] || '大胆');
    setNotice('');
  };

  const saveEdit = async () => {
    if (!editing || !editDraft || editBusy) return;
    setEditBusy(true);
    setError('');
    try {
      const updated = await updateBlessingNature(editing.id, editDraft);
      setItems((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      setNotice(`已把「${updated.speciesName}」的性格改为 ${updated.nature}，并标注「使用道具修改」`);
      setEditing(null);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setEditBusy(false);
    }
  };

  const remove = async (item: BlessingItem) => {
    if (rowBusy || bulkAction) return;
    setRowBusy(item.id);
    setError('');
    try {
      await deleteBlessing(item.id);
      setItems((prev) => prev.filter((row) => row.id !== item.id));
      setPickedIds((prev) => {
        if (!prev.has(item.id)) return prev;
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
      setNotice(`已下架「${item.speciesName}」`);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setRowBusy('');
    }
  };

  const pickToggle = (id: string) => {
    setPickedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const toggleSelectMode = () => {
    setSelectMode((prev) => !prev);
    setPickedIds(new Set());
    setNotice('');
  };
  const selectAllMine = () => setPickedIds(new Set(mineItems.map((item) => item.id)));
  const clearPicked = () => setPickedIds(new Set());

  /** 撤回一批自己发布的精灵；全部成功才从列表移除，失败保留可重试 */
  const revokeMany = async (ids: string[]): Promise<boolean> => {
    try {
      for (const chunk of chunksOf(ids, REVOKE_CHUNK)) {
        await revokeBlessings(chunk);
      }
      const removed = new Set(ids);
      setItems((prev) => prev.filter((row) => !removed.has(row.id)));
      setPickedIds((prev) => new Set([...prev].filter((id) => !removed.has(id))));
      return true;
    } catch (err) {
      setError(messageOf(err));
      return false;
    }
  };

  const revokePicked = async () => {
    const ids = mineItems.filter((item) => effectivePicked.has(item.id)).map((item) => item.id);
    if (ids.length === 0 || bulkAction !== '' || rowBusy) return;
    setBulkAction('revoke');
    setError('');
    const ok = await revokeMany(ids);
    setBulkAction('');
    if (ok) {
      setNotice(`已撤回所选 ${ids.length} 只可赐福精灵`);
      if (ids.length >= mineItems.length) setSelectMode(false);
    }
  };

  const undoLastPublish = async () => {
    if (undoIds.length === 0 || bulkAction !== '' || rowBusy) return;
    const ids = [...undoIds];
    setBulkAction('undo');
    setError('');
    const ok = await revokeMany(ids);
    if (ok) setUndoStack(popUndoBatch(undoKey));
    setBulkAction('');
    if (ok) setNotice(`已回退上一步：撤回上次发布的 ${ids.length} 只可赐福精灵`);
  };

  const exportMinePoster = async () => {
    if (minePosterBusy || bulkAction !== '' || rowBusy !== '' || mineItems.length === 0) return;
    setMinePosterBusy(true);
    setError('');
    try {
      const groups = buildPosterGroups(mineItems.map((item) => ({
        account: item.gameAccount || item.ownerName,
        uid: uidByAccount.get(item.gameAccount) ?? '',
        speciesId: item.speciesId,
        name: canonicalBlessingSpeciesName(item.speciesId, item.speciesName),
        isShiny: item.isShiny,
        nature: item.nature,
        speciality: item.speciality,
        bonuses: item.bonuses,
      })));
      const dataUrl = await renderBlessingPosterPng(groups, { date: new Date() });
      setMinePoster({ dataUrl, count: mineItems.length, accounts: groups.length });
    } catch (err) {
      setError(`生成分享图失败：${messageOf(err)}`);
    } finally {
      setMinePosterBusy(false);
    }
  };

  const downloadMinePoster = () => {
    if (!minePoster) return;
    const link = document.createElement('a');
    link.href = minePoster.dataUrl;
    link.download = `我的可赐福精灵-${posterDateStamp(new Date())}.png`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  return (
    <section className="space-y-2.5" data-testid="blessing-pane">
      <div className="flex items-center justify-between gap-2.5 rounded-2xl border border-line bg-surface px-3 py-2.5 shadow-card" data-testid="blessing-rules">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-extrabold text-ink-strong">精灵赐福</h3>
          <p className="mt-0.5 truncate text-[11px] text-ink-soft">
            复制性格 / 三维 / 特长 · 异色 3 项坠 / 普通 1 项坠
          </p>
        </div>
        <button
          type="button"
          onClick={() => setRulesOpen(true)}
          data-testid="blessing-rules-open"
          className="min-h-8 shrink-0 rounded-full border border-line bg-surface-sunken px-3 text-[11px] font-bold text-ink-strong active:opacity-80"
        >
          玩法说明
        </button>
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={!me}
          onClick={() => {
            if (!me) {
              setNotice('请先登录小布账号后再发布可赐福精灵');
              return;
            }
            setNotice('');
            setPublishOpen(true);
          }}
          data-testid="blessing-publish-open"
          className="min-h-10 flex-1 rounded-full bg-ink-strong px-3 text-xs font-bold text-surface active:opacity-80 disabled:opacity-40"
        >
          {me ? '＋ 发布可赐福精灵' : '登录后可发布可赐福精灵'}
        </button>
        <button
          type="button"
          onClick={() => void load()}
          data-testid="blessing-refresh"
          className="min-h-10 shrink-0 rounded-full border border-line bg-surface px-3.5 text-xs font-bold text-ink-soft active:bg-surface-sunken"
        >
          刷新
        </button>
      </div>

      {mineItems.length > 0 ? (
        <div className="rounded-2xl border border-line bg-surface p-2.5 shadow-card" data-testid="blessing-mine-bar">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-extrabold text-ink-strong" data-testid="blessing-mine-count">
              我的发布 <b>{mineItems.length}</b> 只
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={minePosterBusy || bulkAction !== '' || rowBusy !== ''}
                onClick={() => void exportMinePoster()}
                data-testid="blessing-export-mine-poster"
                className="min-h-8 rounded-full border border-line bg-surface px-3 text-[11px] font-bold text-ink-strong active:bg-surface-sunken disabled:opacity-40"
              >
                {minePosterBusy ? '生成中…' : '导出分享图'}
              </button>
              {undoIds.length > 0 ? (
                <button
                  type="button"
                  disabled={bulkAction !== '' || rowBusy !== ''}
                  onClick={() => void undoLastPublish()}
                  data-testid="blessing-undo-last"
                  className="min-h-8 rounded-full border border-line bg-surface px-3 text-[11px] font-bold text-accent-strong active:bg-surface-sunken disabled:opacity-40"
                >
                  {bulkAction === 'undo' ? '回退中…' : `回退上一步（${undoIds.length}）`}
                </button>
              ) : null}
              <button
                type="button"
                disabled={bulkAction !== '' || rowBusy !== ''}
                aria-pressed={selectMode}
                onClick={toggleSelectMode}
                data-testid="blessing-select-mode"
                className={`min-h-8 rounded-full border px-3 text-[11px] font-bold active:bg-surface-sunken disabled:opacity-40 ${selectMode ? 'border-danger-line bg-danger-soft text-danger' : 'border-line bg-surface text-ink-soft'}`}
              >
                {selectMode ? '退出批量' : '批量撤回'}
              </button>
            </div>
          </div>
          {selectMode ? (
            <div className="mt-2 rounded-xl bg-surface-sunken p-2" data-testid="blessing-bulk-panel">
              <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11.5px] text-ink-soft">
                <span>
                  已选 <b className="text-ink-strong" data-testid="blessing-picked-count">{effectivePicked.size}</b> 只 / 共 {mineItems.length} 只
                </span>
                <span className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={selectAllMine}
                    data-testid="blessing-pick-all"
                    className="min-h-7 font-bold text-accent-strong"
                  >
                    全选
                  </button>
                  {effectivePicked.size > 0 ? (
                    <button
                      type="button"
                      onClick={clearPicked}
                      data-testid="blessing-pick-clear"
                      className="min-h-7 font-bold text-ink-soft"
                    >
                      清空
                    </button>
                  ) : null}
                </span>
              </div>
              <button
                type="button"
                disabled={effectivePicked.size === 0 || bulkAction !== '' || rowBusy !== ''}
                onClick={() => void revokePicked()}
                data-testid="blessing-revoke-picked"
                className="mt-1.5 min-h-9 w-full rounded-full border border-danger-line bg-danger-soft text-xs font-bold text-danger active:opacity-80 disabled:opacity-40"
              >
                {bulkAction === 'revoke' ? '撤回中…' : `撤回所选（${effectivePicked.size}）`}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {!me ? (
        <div className="rounded-xl bg-surface-sunken px-3 py-2 text-[11.5px] leading-5 text-ink-soft" data-testid="blessing-login-hint">
          未登录：可以先浏览可赐福精灵；登录小布账号后才能发布、改性格与下架。
        </div>
      ) : null}
      {error ? (
        <div role="alert" className="flex items-center justify-between gap-2 rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-800" data-testid="blessing-error">
          <span>{error}</span>
          <button type="button" onClick={() => { setError(''); void load(); }} className="min-h-7 shrink-0 font-semibold underline">重试</button>
        </div>
      ) : null}
      {notice ? (
        <div role="status" className="rounded-xl bg-accent-soft px-3 py-2 text-xs font-semibold text-accent-strong" data-testid="blessing-notice">
          {notice}
        </div>
      ) : null}

      <div className="rounded-2xl border border-line bg-surface p-2.5 shadow-card" data-testid="blessing-filters">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-extrabold text-ink-strong">筛选</span>
          <span className="text-[11px] text-ink-muted" data-testid="blessing-count">
            共 {items.length} 只 · 我的发布 {mineItems.length} 只
          </span>
        </div>
        <div className="relative mt-2">
          <input
            value={speciesQuery}
            onChange={(e) => { setSpeciesQuery(e.target.value); setFilterSpecies(''); setSpeciesSuggestOpen(true); }}
            onFocus={() => setSpeciesSuggestOpen(true)}
            placeholder="搜索精灵（支持模糊搜索，如 月牙 / yueya / 毛豆）"
            aria-label="搜索精灵"
            data-testid="blessing-filter-species"
            className={`min-h-10 w-full rounded-xl border px-3 pr-8 text-xs font-semibold outline-none focus:border-accent ${filterSpecies ? 'border-accent-line bg-accent-soft text-accent-strong' : 'border-line bg-surface text-ink-strong'}`}
          />
          {speciesQuery ? (
            <button
              type="button"
              onClick={() => { setSpeciesQuery(''); setFilterSpecies(''); setSpeciesSuggestOpen(false); }}
              aria-label="清空精灵搜索"
              data-testid="blessing-filter-species-clear"
              className="absolute right-1 top-0.5 flex size-9 items-center justify-center text-base text-ink-muted"
            >
              ×
            </button>
          ) : null}
          {speciesSuggestOpen && speciesQuery.trim() ? (
            <div className="mt-1.5 max-h-60 space-y-0.5 overflow-y-auto rounded-xl border border-line bg-surface p-1 shadow-card" data-testid="blessing-species-suggestions">
              {speciesSuggestions.length === 0 ? (
                <p className="px-2 py-3 text-center text-[11.5px] text-ink-muted" data-testid="blessing-species-no-match">
                  没有匹配的已发布精灵
                </p>
              ) : speciesSuggestions.map((option) => (
                <button
                  key={option.key}
                  type="button"
                  onClick={() => pickSpecies(option)}
                  data-testid={`blessing-species-suggestion-${option.key}`}
                  className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2 text-left active:bg-surface-sunken"
                >
                  <PetAvatar gameId={option.speciesId} name={option.speciesName} shiny={option.isShiny} size={24} />
                  <span className="min-w-0 flex-1 truncate text-xs font-bold text-ink-strong">{option.speciesName}</span>
                  {option.isShiny ? (
                    <span className="shrink-0 rounded-full bg-accent-soft px-1.5 py-px text-[10px] font-bold text-accent-strong">异色</span>
                  ) : speciesHasShiny(option.speciesId) ? (
                    <span className="shrink-0 rounded-full bg-surface-sunken px-1.5 py-px text-[10px] font-bold text-ink-muted">原色</span>
                  ) : null}
                  <span className="shrink-0 text-[11px] tabular-nums text-ink-muted">{option.count} 条</span>
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <div className="mt-1.5 grid grid-cols-2 gap-1.5">
          <select
            value={filterNature}
            onChange={(e) => setFilterNature(e.target.value)}
            aria-label="筛选性格"
            data-testid="blessing-filter-nature"
            className={`min-h-10 w-full rounded-xl border px-2 text-xs font-semibold ${filterNature ? 'border-accent-line bg-accent-soft text-accent-strong' : 'border-line bg-surface text-ink-strong'}`}
          >
            <option value="">全部性格</option>
            {natureOptions.map((nature) => <option key={nature} value={nature}>{nature}</option>)}
          </select>
          <select
            value={filterSpeciality}
            onChange={(e) => setFilterSpeciality(e.target.value)}
            aria-label="筛选特长"
            data-testid="blessing-filter-speciality"
            className={`min-h-10 w-full rounded-xl border px-2 text-xs font-semibold ${filterSpeciality ? 'border-accent-line bg-accent-soft text-accent-strong' : 'border-line bg-surface text-ink-strong'}`}
          >
            <option value="">全部特长</option>
            {specialityOptions.map((speciality) => <option key={speciality} value={speciality}>{speciality}</option>)}
            {hasNoSpeciality ? <option value={NO_SPECIALITY}>无特长</option> : null}
          </select>
        </div>
        {hasFilter ? (
          <button
            type="button"
            onClick={clearFilters}
            data-testid="blessing-filter-clear"
            className="mt-2 min-h-8 rounded-full border border-line bg-surface px-3 text-[11px] font-bold text-ink-soft active:bg-surface-sunken"
          >
            清除筛选
          </button>
        ) : null}
      </div>

      {loading ? (
        <div className="rounded-2xl border border-line bg-surface p-6 text-center text-xs text-ink-muted" data-testid="blessing-loading">
          正在读取可赐福精灵…
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line bg-surface p-6 text-center text-xs leading-5 text-ink-muted" data-testid="blessing-empty">
          还没有人发布可赐福精灵。点「＋ 发布可赐福精灵」从你采集到的精灵里选几只发出来，其他玩家就能看到并找你赐福。
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line bg-surface p-6 text-center text-xs leading-5 text-ink-muted" data-testid="blessing-no-match">
          没有符合筛选条件的可赐福精灵。
          <button type="button" onClick={clearFilters} className="ml-1 font-semibold text-accent-strong underline">清除筛选</button>
        </div>
      ) : (
        <div className="space-y-2" data-testid="blessing-list">
          {visibleItems.map((item) => {
            const cost = blessingCostOf(item.isShiny);
            const displaySpeciesName = canonicalBlessingSpeciesName(item.speciesId, item.speciesName);
            return (
              <article
                key={item.id}
                data-testid={`blessing-item-${item.id}`}
                className="rounded-2xl border border-line bg-surface p-2.5 shadow-card"
              >
                <div className="flex items-start gap-2.5">
                  {selectMode && item.mine ? (
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={effectivePicked.has(item.id)}
                      aria-label={`选择撤回 ${displaySpeciesName}`}
                      onClick={() => pickToggle(item.id)}
                      data-testid={`blessing-pick-${item.id}`}
                      className={`mt-1 flex size-5 shrink-0 items-center justify-center rounded-md border text-[11px] font-bold ${effectivePicked.has(item.id) ? 'border-danger-line bg-danger-soft text-danger' : 'border-line-strong text-transparent'}`}
                    >
                      {effectivePicked.has(item.id) ? '✓' : ''}
                    </button>
                  ) : null}
                  <PetAvatar gameId={item.speciesId} name={displaySpeciesName} shiny={item.isShiny} size={44} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-extrabold text-ink-strong">{displaySpeciesName}</span>
                      {item.isShiny ? (
                        <span className="rounded-full bg-accent-soft px-1.5 py-px text-[10px] font-bold text-accent-strong">异色</span>
                      ) : speciesHasShiny(item.speciesId) ? (
                        <span className="rounded-full bg-surface-sunken px-1.5 py-px text-[10px] font-bold text-ink-muted">原色</span>
                      ) : null}
                      <span className={`rounded-full px-1.5 py-px text-[10px] font-bold ${item.isShiny ? 'bg-[var(--color-info-soft)] text-[var(--color-info)]' : 'bg-surface-sunken text-ink-soft'}`} data-testid={`blessing-cost-${item.id}`}>
                        {cost.label}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-ink-soft">
                      <span>
                        性格：<b className="text-ink-strong" data-testid={`blessing-nature-${item.id}`}>{item.nature}</b>
                      </span>
                      {item.natureByItem ? (
                        <span className="rounded-full bg-[var(--color-info-soft)] px-1.5 py-px text-[10px] font-bold text-[var(--color-info)]" data-testid={`blessing-nature-by-item-${item.id}`}>
                          使用道具修改
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>
                <div className="mt-2 grid grid-cols-1 gap-1 rounded-xl bg-surface-sunken px-2.5 py-1.5 text-[11.5px] leading-5 text-ink-soft sm:grid-cols-2">
                  <div>特长：<b className="font-semibold text-ink-strong">{item.speciality || '无'}</b></div>
                  <div>三维：<b className="font-semibold text-ink-strong">{formatBlessingBonuses(item.bonuses)}</b></div>
                </div>
                {item.note ? (
                  <div className="mt-1.5 rounded-xl border border-line px-2.5 py-1.5 text-[11.5px] text-ink-soft">{item.note}</div>
                ) : null}
                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-faint">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span data-testid={`blessing-owner-${item.id}`}>
                      发布者：{item.ownerName}{item.gameAccount ? ` · ${item.gameAccount}` : ''} · {formatDate(item.createdAt)}
                    </span>
                    <OnlineStatusBadge
                      uid={item.gameUid || (item.mine ? uidByAccount.get(item.gameAccount) : null) || item.gameAccount}
                      compact
                      testId={`blessing-online-status-${item.id}`}
                    />
                  </div>
                  {item.mine ? (
                    <span className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEdit(item)}
                        data-testid={`blessing-edit-${item.id}`}
                        className="min-h-8 rounded-full border border-line bg-surface px-3 text-[11px] font-bold text-accent-strong active:bg-surface-sunken"
                      >
                        改性格
                      </button>
                      <button
                        type="button"
                        disabled={rowBusy === item.id}
                        onClick={() => void remove(item)}
                        data-testid={`blessing-remove-${item.id}`}
                        className="min-h-8 rounded-full border border-line bg-surface px-3 text-[11px] font-bold text-danger-strong active:bg-surface-sunken disabled:opacity-40"
                      >
                        {rowBusy === item.id ? '下架中…' : '下架'}
                      </button>
                    </span>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* 手动改性格（仅自己发布的）：改完自动标「使用道具修改」 */}
      <ModalSurface
        open={editing != null}
        title="手动改性格"
        placement="sheet"
        size="md"
        onClose={() => setEditing(null)}
        testId="blessing-edit-sheet"
        footer={(
          <button
            type="button"
            disabled={!editDraft || editBusy}
            onClick={() => void saveEdit()}
            data-testid="blessing-edit-save"
            className="min-h-11 w-full rounded-full bg-ink-strong text-sm font-bold text-surface disabled:opacity-35"
          >
            {editBusy ? '保存中…' : '保存并标注「使用道具修改」'}
          </button>
        )}
      >
        {editing ? (
          <div className="space-y-2.5 px-4 pb-4 pt-3">
            <div className="flex items-center gap-2.5">
              <PetAvatar gameId={editing.speciesId} name={editing.speciesName} shiny={editing.isShiny} size={44} />
              <div>
                <div className="text-sm font-extrabold text-ink-strong">{editing.speciesName}</div>
                <div className="text-[11.5px] text-ink-muted">当前展示性格：{editing.nature}</div>
              </div>
            </div>
            <label className="block text-xs font-semibold text-ink-soft">
              实际性格（抓包分辨不出是否用道具改过，请按游戏里显示的选择）
              <select
                value={editDraft}
                onChange={(e) => setEditDraft(e.target.value)}
                data-testid="blessing-edit-select"
                className="mt-1 min-h-10 w-full rounded-xl border border-line bg-surface px-3 text-sm font-normal text-ink-strong"
              >
                {allNatureNames.map((nature) => <option key={nature} value={nature}>{nature}</option>)}
              </select>
            </label>
            <p className="text-[11px] leading-5 text-ink-muted">
              保存后列表和筛选都会按新性格显示，并自动备注「使用道具修改」。
            </p>
          </div>
        ) : null}
      </ModalSurface>

      {/* 玩法说明弹窗（新老玩家统一收纳） */}
      <ModalSurface
        open={rulesOpen}
        title="精灵赐福玩法说明"
        placement="sheet"
        size="md"
        onClose={() => setRulesOpen(false)}
        testId="blessing-rules-modal"
        footer={(
          <button
            type="button"
            onClick={() => setRulesOpen(false)}
            data-testid="blessing-rules-close"
            className="min-h-11 w-full rounded-full bg-ink-strong text-sm font-bold text-surface"
          >
            知道了
          </button>
        )}
      >
        <ol className="space-y-2.5 px-4 pb-4 pt-3 text-xs leading-5 text-ink-soft">
          <li className="rounded-xl bg-surface-sunken p-2.5">
            <div className="font-extrabold text-ink-strong">1. 赐福效果</div>
            <p className="mt-1">赐福会复制精灵的<b className="text-ink-strong">性格、三维（个体资质种类）与特长</b>。</p>
          </li>
          <li className="rounded-xl bg-surface-sunken p-2.5">
            <div className="font-extrabold text-ink-strong">2. 消耗与限制</div>
            <p className="mt-1">
              <b className="text-ink-strong">异色精灵</b>可赐福异色蛋，每次消耗 <b className="text-ink-strong">3 个祝福项坠</b>；
              <b className="text-ink-strong">普通精灵</b>仅可赐福普通蛋，每次 <b className="text-ink-strong">1 个祝福项坠</b>，不能赐福异色蛋。
              仅支持发布异色精灵或带特长的普通精灵（普通无特长及不可生蛋的传说/通行证/典藏已自动排除）。
            </p>
          </li>
          <li className="rounded-xl bg-surface-sunken p-2.5">
            <div className="font-extrabold text-ink-strong">3. 自报互助与防错</div>
            <p className="mt-1">
              列表由玩家手动自报发布，赐福前请在游戏内与对方核对实际属性。抓包无法识别性格是否用道具改过，用道具改过性格的请在发布流程或列表中手动修正，系统会自动标注「使用道具修改」。
            </p>
          </li>
        </ol>
      </ModalSurface>

      {/* 我的发布 · 导出分享图预览 */}
      <ModalSurface
        open={minePoster != null}
        title="我的可赐福精灵分享图"
        placement="sheet"
        size="lg"
        onClose={() => setMinePoster(null)}
        testId="blessing-mine-poster-sheet"
        footer={(
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setMinePoster(null)}
              data-testid="blessing-mine-poster-close"
              className="min-h-11 shrink-0 rounded-full border border-line bg-surface px-4 text-sm font-bold text-ink-strong active:bg-surface-sunken"
            >
              关闭
            </button>
            <button
              type="button"
              onClick={downloadMinePoster}
              data-testid="blessing-mine-poster-download"
              className="min-h-11 flex-1 rounded-full bg-ink-strong text-sm font-bold text-surface active:opacity-80"
            >
              保存图片
            </button>
          </div>
        )}
      >
        {minePoster ? (
          <div className="px-4 pb-4 pt-3">
            <img
              src={minePoster.dataUrl}
              alt="我的可赐福精灵分享图"
              data-testid="blessing-mine-poster-preview"
              className="w-full rounded-xl border border-line"
            />
            <p className="mt-2 text-center text-[11.5px] leading-5 text-ink-muted" data-testid="blessing-mine-poster-hint">
              共 {minePoster.count} 只 · {minePoster.accounts} 个账号 · 按账号分组，异色 / 原色分开。长按图片可保存到相册，或点「保存图片」下载 PNG。
            </p>
          </div>
        ) : null}
      </ModalSurface>

      <BlessingPublishSheet
        open={publishOpen}
        snapshots={snapshots}
        existingKeys={existingKeys}
        onClose={() => setPublishOpen(false)}
        onPublished={onPublished}
      />
    </section>
  );
}
