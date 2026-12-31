import { useEffect, useMemo, useState } from 'react';
import { allNatureNames } from '../../data/catalog';
import { publishBlessings } from '../../api/blessings';
import type { AccountSnapshot } from '../../domain/parseBackup';
import {
  BLESSING_SPECIALITY_ORDER,
  NO_SPECIALITY,
  blessablePetsOf,
  blessingCostOf,
  formatBlessingBonuses,
  speciesHasShiny,
  toBlessingPublishInput,
  type BlessablePet,
  type BlessingItem,
} from '../../domain/blessing';
import { ModalSurface } from '../primitives/ModalSurface';
import { PetAvatar } from '../PetAvatar';
import { buildPosterGroups, posterDateStamp } from './poster';
import { renderBlessingPosterPng } from './posterCanvas';

export interface BlessingPublishSheetProps {
  open: boolean;
  snapshots: readonly AccountSnapshot[];
  /** 当前账号已经发布过的 petKey（发布过的从可选列表剔除，避免重复） */
  existingKeys: ReadonlySet<string>;
  onClose: () => void;
  onPublished: (items: BlessingItem[], options?: { close?: boolean }) => void;
}

interface NatureOverride {
  nature: string;
  natureByItem: boolean;
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : '操作失败，请稍后再试';

const HAS_SPECIALITY = '__has__';
const MAX_SHOWN = 100;
/** 单次请求上限（与后端 MAX_ITEMS_PER_PUBLISH 一致），全选时按此分批提交 */
const PUBLISH_CHUNK = 100;

/**
 * 「发布可赐福精灵」弹层（2026-12-28）。
 *
 * - 来源：本机已导入的采集快照，支持异色精灵（含无特长）与带特长的普通精灵，并自动排除普通无特长及传说 / 通行证 / 典藏等不能生蛋的特殊精灵；
 * - 两步流程：选择精灵 → 发布前核对性格（防呆确认用道具改过性格的已手动修正）→ 确认发布；
 * - 选中的精灵可「导出图片」（2026-12-31）：按账号分组、账号内异色/原色分开，每条带头像/性格/三维/特长。
 */
export function BlessingPublishSheet({
  open,
  snapshots,
  existingKeys,
  onClose,
  onPublished,
}: BlessingPublishSheetProps) {
  const [step, setStep] = useState<'select' | 'confirm'>('select');
  const [query, setQuery] = useState('');
  const [confirmQuery, setConfirmQuery] = useState('');
  const [appearance, setAppearance] = useState<'all' | 'shiny' | 'normal'>('all');
  const [specialityFilter, setSpecialityFilter] = useState('');
  const [natureFilter, setNatureFilter] = useState('');
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [overrides, setOverrides] = useState<Map<string, NatureOverride>>(() => new Map());
  const [editKey, setEditKey] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<string>('');
  const [natureConfirmed, setNatureConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [exportBusy, setExportBusy] = useState(false);
  const [poster, setPoster] = useState<{ dataUrl: string; count: number; accounts: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    setStep('select');
    setQuery('');
    setConfirmQuery('');
    setAppearance('all');
    setSpecialityFilter('');
    setNatureFilter('');
    setSelected(new Set());
    setOverrides(new Map());
    setEditKey(null);
    setEditDraft('');
    setNatureConfirmed(false);
    setSaving(false);
    setProgress('');
    setError('');
    setExportBusy(false);
    setPoster(null);
  }, [open]);

  const eligible = useMemo(
    () => blessablePetsOf(snapshots).filter((pet) => !existingKeys.has(pet.petKey)),
    [snapshots, existingKeys],
  );
  const missingSpecialityField = useMemo(
    () => snapshots.some((s) => s.pets.length > 0)
      && !snapshots.some((s) => s.pets.some((p) => Boolean((p.specialityText ?? '').trim()))),
    [snapshots],
  );

  const shinyCount = useMemo(() => eligible.filter((pet) => pet.isShiny).length, [eligible]);
  const hasWithSpeciality = useMemo(() => eligible.some((pet) => Boolean(pet.speciality)), [eligible]);
  const hasWithoutSpeciality = useMemo(() => eligible.some((pet) => !pet.speciality), [eligible]);
  const specialityOptions = useMemo(() => {
    const present = new Set(eligible.map((pet) => pet.speciality).filter(Boolean));
    const ordered = BLESSING_SPECIALITY_ORDER.filter((name) => present.has(name));
    const extra = [...present].filter((name) => !BLESSING_SPECIALITY_ORDER.includes(name)).sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'));
    return [...ordered, ...extra];
  }, [eligible]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return eligible
      .filter((pet) => {
        if (appearance === 'shiny' && !pet.isShiny) return false;
        if (appearance === 'normal' && pet.isShiny) return false;
        if (specialityFilter === HAS_SPECIALITY) {
          if (!pet.speciality) return false;
        } else if (specialityFilter === NO_SPECIALITY) {
          if (pet.speciality) return false;
        } else if (specialityFilter && pet.speciality !== specialityFilter) {
          return false;
        }
        if (natureFilter && pet.nature !== natureFilter) return false;
        if (!q) return true;
        return `${pet.name} ${pet.account} ${pet.nature} ${pet.speciality}`.toLowerCase().includes(q);
      })
      .sort((a, b) => (
        Number(Boolean(b.speciality)) - Number(Boolean(a.speciality))
        || Number(b.isShiny) - Number(a.isShiny)
        || a.name.localeCompare(b.name, 'zh-Hans-CN')
        || a.account.localeCompare(b.account, 'zh-Hans-CN')
        || a.petKey.localeCompare(b.petKey)
      ));
  }, [eligible, query, appearance, specialityFilter, natureFilter]);

  const shown = filtered.slice(0, MAX_SHOWN);

  const selectAllFiltered = () => {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const pet of filtered) next.add(pet.petKey);
      return next;
    });
  };
  const clearSelected = () => setSelected(new Set());

  const toggle = (key: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const effectiveNature = (pet: BlessablePet): NatureOverride => {
    const override = overrides.get(pet.petKey);
    return override ?? { nature: pet.nature, natureByItem: false };
  };

  const startEdit = (pet: BlessablePet) => {
    const current = effectiveNature(pet);
    setEditKey(pet.petKey);
    setEditDraft(current.nature || allNatureNames[0] || '大胆');
  };

  const saveEdit = (pet: BlessablePet) => {
    if (!editDraft) return;
    setOverrides((prev) => {
      const next = new Map(prev);
      if (editDraft === pet.originalNature) next.delete(pet.petKey);
      else next.set(pet.petKey, { nature: editDraft, natureByItem: true });
      return next;
    });
    setEditKey(null);
    setEditDraft('');
  };

  /** 按勾选顺序取出精灵（同时决定导出图片里的账号顺序） */
  const chosenPets = (): BlessablePet[] => {
    const byKey = new Map(eligible.map((pet) => [pet.petKey, pet]));
    return [...selected]
      .map((key) => byKey.get(key))
      .filter((pet): pet is BlessablePet => Boolean(pet));
  };

  /** 导出可赐福清单图片：按账号分组，账号内异色 / 原色分开（头像、性格、三维、特长） */
  const exportPoster = async () => {
    if (exportBusy || saving) return;
    const pets = chosenPets();
    if (pets.length === 0) return;
    setExportBusy(true);
    setError('');
    try {
      const groups = buildPosterGroups(pets.map((pet) => {
        const effective = effectiveNature(pet);
        return {
          account: pet.account,
          uid: pet.uid,
          speciesId: pet.speciesId,
          name: pet.name,
          isShiny: pet.isShiny,
          nature: effective.nature,
          speciality: pet.speciality,
          bonuses: pet.bonuses,
        };
      }));
      const dataUrl = await renderBlessingPosterPng(groups, { date: new Date() });
      setPoster({ dataUrl, count: pets.length, accounts: groups.length });
    } catch (err) {
      setError(`生成图片失败：${messageOf(err)}`);
    } finally {
      setExportBusy(false);
    }
  };

  const downloadPoster = () => {
    if (!poster) return;
    const link = document.createElement('a');
    link.href = poster.dataUrl;
    link.download = `可赐福精灵-${posterDateStamp(new Date())}.png`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const submit = async () => {
    const chosen = eligible.filter((pet) => selected.has(pet.petKey));
    if (chosen.length === 0 || saving || !natureConfirmed) return;
    setSaving(true);
    setError('');
    const payload = chosen.map((pet) => {
      const override = overrides.get(pet.petKey);
      return toBlessingPublishInput(override ? { ...pet, nature: override.nature, natureByItem: override.natureByItem } : pet);
    });
    const published: BlessingItem[] = [];
    setProgress(`0/${payload.length}`);
    try {
      for (let i = 0; i < payload.length; i += PUBLISH_CHUNK) {
        const part = await publishBlessings(payload.slice(i, i + PUBLISH_CHUNK));
        published.push(...part);
        setProgress(`${published.length}/${payload.length}`);
      }
      onPublished(published, { close: true });
    } catch (err) {
      // 分批发布中途失败：已成功的先并入列表，保留弹层与未成功选择项并明确提示部分失败
      const remaining = payload.length - published.length;
      if (published.length > 0) {
        setSelected((prev) => {
          const next = new Set(prev);
          for (const item of published) next.delete(item.petKey);
          return next;
        });
        onPublished(published, { close: false });
        setError(`已成功 ${published.length} 只，剩余 ${remaining} 只失败：${messageOf(err)}`);
      } else {
        setError(messageOf(err));
      }
    } finally {
      setSaving(false);
      setProgress('');
    }
  };

  const goConfirmStep = () => {
    if (selected.size === 0 || saving || exportBusy) return;
    setEditKey(null);
    setEditDraft('');
    setConfirmQuery('');
    setNatureConfirmed(false);
    setError('');
    setStep('confirm');
  };

  const backToSelect = () => {
    if (saving) return;
    setEditKey(null);
    setEditDraft('');
    setError('');
    setStep('select');
  };

  const chosenList = useMemo(() => {
    const byKey = new Map(eligible.map((pet) => [pet.petKey, pet]));
    return [...selected]
      .map((key) => byKey.get(key))
      .filter((pet): pet is BlessablePet => Boolean(pet));
  }, [eligible, selected]);

  const confirmFiltered = useMemo(() => {
    const q = confirmQuery.trim().toLowerCase();
    if (!q) return chosenList;
    return chosenList.filter((pet) => {
      const effective = overrides.get(pet.petKey)?.nature ?? pet.nature;
      return `${pet.name} ${pet.account} ${effective} ${pet.speciality}`.toLowerCase().includes(q);
    });
  }, [chosenList, confirmQuery, overrides]);

  if (poster) {
    return (
      <ModalSurface
        open={open}
        title="可赐福精灵图片"
        placement="sheet"
        size="lg"
        onClose={() => setPoster(null)}
        testId="blessing-poster-sheet"
        footer={(
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPoster(null)}
              data-testid="blessing-poster-back"
              className="min-h-11 shrink-0 rounded-full border border-line bg-surface px-4 text-sm font-bold text-ink-strong active:bg-surface-sunken"
            >
              返回选择
            </button>
            <button
              type="button"
              onClick={downloadPoster}
              data-testid="blessing-poster-download"
              className="min-h-11 flex-1 rounded-full bg-ink-strong text-sm font-bold text-surface active:opacity-80"
            >
              保存图片
            </button>
          </div>
        )}
      >
        <div className="px-4 pb-4 pt-3">
          <img
            src={poster.dataUrl}
            alt="可赐福精灵清单图片"
            data-testid="blessing-poster-preview"
            className="w-full rounded-xl border border-line"
          />
          <p className="mt-2 text-center text-[11.5px] leading-5 text-ink-muted" data-testid="blessing-poster-hint">
            共 {poster.count} 只 · {poster.accounts} 个账号 · 按账号分组，异色 / 原色分开。长按图片可保存到相册，或点「保存图片」下载 PNG。
          </p>
        </div>
      </ModalSurface>
    );
  }

  if (step === 'confirm') {
    return (
      <ModalSurface
        open={open}
        title="发布前核对性格"
        placement="sheet"
        size="lg"
        onClose={onClose}
        testId="blessing-publish-sheet"
        footer={(
          <div className="space-y-2.5">
            <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-line bg-surface-sunken px-3 py-2 text-xs leading-5 text-ink-strong">
              <input
                type="checkbox"
                checked={natureConfirmed}
                onChange={(e) => setNatureConfirmed(e.target.checked)}
                data-testid="blessing-nature-confirm-checkbox"
                className="mt-0.5 size-4 shrink-0 accent-ink-strong"
              />
              <span>我已确认：所选精灵均为游戏内真实性格（用道具改过的已手动修正）</span>
            </label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={backToSelect}
                data-testid="blessing-publish-back"
                className="min-h-11 shrink-0 rounded-full border border-line bg-surface px-4 text-sm font-bold text-ink-strong active:bg-surface-sunken disabled:opacity-35"
              >
                返回重选
              </button>
              <button
                type="button"
                disabled={!natureConfirmed || chosenList.length === 0 || saving}
                onClick={() => void submit()}
                data-testid="blessing-publish-submit"
                className="min-h-11 flex-1 rounded-full bg-ink-strong text-sm font-bold text-surface disabled:opacity-35"
              >
                {saving ? (progress ? `发布中 ${progress}` : '发布中…') : `确认发布（${chosenList.length}）`}
              </button>
            </div>
          </div>
        )}
      >
        <div className="px-4 pb-4 pt-3" data-testid="blessing-publish-confirm-step">
          <div className="rounded-xl border border-accent-line bg-accent-soft px-3 py-2 text-xs font-semibold leading-5 text-accent-strong">
            抓包无法识别性格是否用道具改过，请先核对以下精灵的真实性格，有改过的点右侧「改性格」修正：
          </div>

          <input
            value={confirmQuery}
            onChange={(e) => setConfirmQuery(e.target.value)}
            placeholder={`在已选的 ${chosenList.length} 只中快速搜索`}
            data-testid="blessing-confirm-search"
            className="mt-2.5 min-h-10 w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink-strong outline-none focus:border-accent"
          />

          {error ? (
            <div className="mt-2 text-xs font-semibold text-danger-strong" data-testid="blessing-publish-error">{error}</div>
          ) : null}

          {confirmFiltered.length === 0 ? (
            <div className="py-8 text-center text-xs text-ink-muted">没有匹配的已选精灵</div>
          ) : (
            <div className="mt-2 max-h-[42vh] space-y-1.5 overflow-y-auto pr-0.5" data-testid="blessing-confirm-list">
              {confirmFiltered.map((pet) => {
                const effective = effectiveNature(pet);
                const editing = editKey === pet.petKey;
                return (
                  <div
                    key={pet.petKey}
                    data-testid={`blessing-confirm-pet-${pet.petKey}`}
                    className="rounded-xl border border-line bg-surface p-2"
                  >
                    <div className="flex items-start gap-2">
                      <PetAvatar gameId={pet.speciesId} name={pet.name} shiny={pet.isShiny} size={40} />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-extrabold text-ink-strong">{pet.name}</span>
                          {pet.isShiny ? (
                            <span className="rounded-full bg-accent-soft px-1.5 py-px text-[10px] font-bold text-accent-strong">异色</span>
                          ) : speciesHasShiny(pet.speciesId) ? (
                            <span className="rounded-full bg-surface-sunken px-1.5 py-px text-[10px] font-bold text-ink-muted">原色</span>
                          ) : null}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11.5px] text-ink-soft">
                          <span>
                            性格：<b className="text-ink-strong" data-testid={`blessing-confirm-nature-${pet.petKey}`}>{effective.nature || '—'}</b>
                          </span>
                          {effective.natureByItem ? (
                            <span className="rounded-full bg-[var(--color-info-soft)] px-1.5 py-px text-[10px] font-bold text-[var(--color-info)]" data-testid={`blessing-confirm-by-item-${pet.petKey}`}>
                              使用道具修改
                            </span>
                          ) : null}
                          {effective.natureByItem && pet.originalNature && effective.nature !== pet.originalNature ? (
                            <span className="text-[10px] text-ink-faint">抓包：{pet.originalNature}</span>
                          ) : null}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-ink-muted">
                          <span>特长：<b className="font-semibold text-ink-soft">{pet.speciality || '无'}</b></span>
                          <span>三维：<b className="font-semibold text-ink-soft">{formatBlessingBonuses(pet.bonuses)}</b></span>
                          <span>{pet.account}</span>
                        </div>
                      </div>
                      {!editing ? (
                        <button
                          type="button"
                          onClick={() => startEdit(pet)}
                          data-testid={`blessing-confirm-edit-${pet.petKey}`}
                          className="min-h-8 shrink-0 rounded-full border border-line px-2.5 text-[11px] font-bold text-accent-strong active:bg-surface-sunken"
                        >
                          改性格
                        </button>
                      ) : null}
                    </div>
                    {editing ? (
                      <div className="mt-2 flex items-center gap-1.5 rounded-lg bg-surface-sunken p-1.5">
                        <select
                          value={editDraft}
                          onChange={(e) => setEditDraft(e.target.value)}
                          data-testid="blessing-publish-nature-select"
                          className="min-h-9 min-w-0 flex-1 rounded-lg border border-line bg-surface px-2 text-xs text-ink-strong"
                        >
                          {allNatureNames.map((nature) => <option key={nature} value={nature}>{nature}</option>)}
                        </select>
                        <button
                          type="button"
                          onClick={() => saveEdit(pet)}
                          data-testid="blessing-publish-nature-save"
                          className="min-h-9 rounded-lg bg-ink-strong px-2.5 text-xs font-bold text-surface"
                        >
                          确定
                        </button>
                        <button
                          type="button"
                          onClick={() => { setEditKey(null); setEditDraft(''); }}
                          data-testid="blessing-publish-nature-cancel"
                          className="min-h-9 rounded-lg border border-line bg-surface px-2.5 text-xs font-semibold text-ink-soft"
                        >
                          取消
                        </button>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </ModalSurface>
    );
  }

  return (
    <ModalSurface
      open={open}
      title="发布可赐福精灵"
      placement="sheet"
      size="lg"
      onClose={onClose}
      testId="blessing-publish-sheet"
      footer={(
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={selected.size === 0 || saving || exportBusy}
            onClick={() => void exportPoster()}
            data-testid="blessing-poster-export"
            className="min-h-11 shrink-0 rounded-full border border-line bg-surface px-4 text-sm font-bold text-ink-strong active:bg-surface-sunken disabled:opacity-35"
          >
            {exportBusy ? '生成中…' : `导出图片（${selected.size}）`}
          </button>
          <button
            type="button"
            disabled={selected.size === 0 || saving || exportBusy}
            onClick={goConfirmStep}
            data-testid="blessing-publish-next"
            className="min-h-11 flex-1 rounded-full bg-ink-strong text-sm font-bold text-surface disabled:opacity-35"
          >
            {`下一步：核对性格（${selected.size}）`}
          </button>
        </div>
      )}
    >
      <div className="px-4 pb-4 pt-3">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索精灵 / 账号 / 性格 / 特长"
          data-testid="blessing-publish-search"
          className="min-h-10 w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink-strong outline-none focus:border-accent"
        />

        <div className="mt-2 grid grid-cols-3 gap-1 rounded-full bg-surface-sunken p-1" data-testid="blessing-publish-tabs">
          {([
            ['all', `全部 ${eligible.length}`],
            ['shiny', `异色 ${shinyCount}`],
            ['normal', `普通 ${eligible.length - shinyCount}`],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setAppearance(value)}
              data-testid={`blessing-publish-tab-${value}`}
              className={`min-h-8 rounded-full text-xs font-bold ${appearance === value ? 'bg-surface text-ink-strong shadow-sm' : 'text-ink-muted'}`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="mt-1.5 grid grid-cols-2 gap-1.5">
          <select
            value={specialityFilter}
            onChange={(e) => setSpecialityFilter(e.target.value)}
            aria-label="筛选特长"
            data-testid="blessing-publish-filter-speciality"
            className={`min-h-10 w-full rounded-xl border px-2 text-xs font-semibold ${specialityFilter ? 'border-accent-line bg-accent-soft text-accent-strong' : 'border-line bg-surface text-ink-strong'}`}
          >
            <option value="">全部特长</option>
            {hasWithSpeciality ? <option value={HAS_SPECIALITY}>仅看带特长</option> : null}
            {specialityOptions.map((speciality) => <option key={speciality} value={speciality}>{speciality}</option>)}
            {hasWithoutSpeciality ? <option value={NO_SPECIALITY}>无特长</option> : null}
          </select>
          <select
            value={natureFilter}
            onChange={(e) => setNatureFilter(e.target.value)}
            aria-label="筛选性格"
            data-testid="blessing-publish-filter-nature"
            className={`min-h-10 w-full rounded-xl border px-2 text-xs font-semibold ${natureFilter ? 'border-accent-line bg-accent-soft text-accent-strong' : 'border-line bg-surface text-ink-strong'}`}
          >
            <option value="">全部性格</option>
            {allNatureNames.map((nature) => <option key={nature} value={nature}>{nature}</option>)}
          </select>
        </div>

        {eligible.length > 0 ? (
          <div className="mt-2 rounded-xl border border-line bg-surface px-2.5 py-2" data-testid="blessing-publish-selectbar">
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11.5px] text-ink-soft">
              <span data-testid="blessing-publish-count">
                当前筛选 <b className="text-ink-strong" data-testid="blessing-publish-filtered-count">{filtered.length}</b> 只
                {filtered.length !== eligible.length ? <span className="text-ink-muted">（可选共 {eligible.length} 只）</span> : null}
              </span>
              <span>
                已选 <b className="text-ink-strong" data-testid="blessing-publish-selected-count">{selected.size}</b> 只
                {selected.size > 0 ? (
                  <button
                    type="button"
                    onClick={clearSelected}
                    data-testid="blessing-publish-select-clear"
                    className="ml-1.5 min-h-6 font-bold text-accent-strong"
                  >
                    清空
                  </button>
                ) : null}
              </span>
            </div>
            <button
              type="button"
              disabled={filtered.length === 0}
              onClick={selectAllFiltered}
              data-testid="blessing-publish-select-all"
              className="mt-1.5 min-h-9 w-full rounded-lg border border-line bg-surface px-2 text-xs font-bold text-ink-strong active:bg-surface-sunken disabled:opacity-35"
            >
              全选当前筛选（{filtered.length}）
            </button>
          </div>
        ) : null}

        {missingSpecialityField ? (
          <div
            className="mt-2 rounded-xl border border-line bg-surface-sunken px-3 py-2 text-[11.5px] leading-5 text-ink-soft"
            data-testid="blessing-old-snapshot-hint"
          >
            当前快照未含特长字段，已显示异色精灵；重新采集导入后可同步显示带特长的普通精灵
          </div>
        ) : null}

        {error ? (
          <div className="mt-2 text-xs font-semibold text-danger-strong" data-testid="blessing-publish-error">{error}</div>
        ) : null}

        {eligible.length === 0 ? (
          <div className="py-8 text-center text-xs leading-5 text-ink-muted" data-testid="blessing-publish-empty">
            {snapshots.length === 0
              ? '本机还没有采集数据，请先去首页/我的导入采集快照'
              : '当前仅支持发布异色精灵或带特长的普通精灵（或已采集的可发布精灵均已发布）'}
          </div>
        ) : shown.length === 0 ? (
          <div className="py-8 text-center text-xs text-ink-muted" data-testid="blessing-publish-no-match">没有匹配的精灵，换个词或切换筛选试试</div>
        ) : (
          <div className="mt-2 max-h-[46vh] space-y-1.5 overflow-y-auto pr-0.5" data-testid="blessing-publish-list">
            {shown.map((pet) => {
              const effective = effectiveNature(pet);
              const on = selected.has(pet.petKey);
              const cost = blessingCostOf(pet.isShiny);
              const editing = editKey === pet.petKey;
              return (
                <div
                  key={pet.petKey}
                  data-testid={`blessing-publish-pet-${pet.petKey}`}
                  className={`rounded-xl border p-2 transition-colors ${on ? 'border-ink-strong bg-surface' : 'border-line bg-surface'}`}
                >
                  <div className="flex items-start gap-2">
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={on}
                      aria-label={`选择 ${pet.name}`}
                      onClick={() => toggle(pet.petKey)}
                      data-testid={`blessing-publish-check-${pet.petKey}`}
                      className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-md border text-[11px] font-bold ${on ? 'border-ink-strong bg-ink-strong text-surface' : 'border-line-strong text-transparent'}`}
                    >
                      {on ? '✓' : ''}
                    </button>
                    <PetAvatar gameId={pet.speciesId} name={pet.name} shiny={pet.isShiny} size={40} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-extrabold text-ink-strong">{pet.name}</span>
                        {pet.isShiny ? (
                          <span className="rounded-full bg-accent-soft px-1.5 py-px text-[10px] font-bold text-accent-strong">异色</span>
                        ) : speciesHasShiny(pet.speciesId) ? (
                          <span className="rounded-full bg-surface-sunken px-1.5 py-px text-[10px] font-bold text-ink-muted">原色</span>
                        ) : null}
                        <span className="text-[10px] font-semibold text-ink-faint">{cost.label}</span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11.5px] text-ink-soft">
                        <span>
                          性格：<b className="text-ink-strong" data-testid={`blessing-publish-nature-${pet.petKey}`}>{effective.nature || '—'}</b>
                        </span>
                        {effective.natureByItem ? (
                          <span className="rounded-full bg-[var(--color-info-soft)] px-1.5 py-px text-[10px] font-bold text-[var(--color-info)]" data-testid={`blessing-publish-by-item-${pet.petKey}`}>
                            使用道具修改
                          </span>
                        ) : null}
                        {effective.natureByItem && pet.originalNature && effective.nature !== pet.originalNature ? (
                          <span className="text-[10px] text-ink-faint">抓包：{pet.originalNature}</span>
                        ) : null}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-ink-muted">
                        <span>特长：<b className="font-semibold text-ink-soft">{pet.speciality || '无'}</b></span>
                        <span>三维：<b className="font-semibold text-ink-soft">{formatBlessingBonuses(pet.bonuses)}</b></span>
                        <span>{pet.account}</span>
                      </div>
                    </div>
                    {!editing ? (
                      <button
                        type="button"
                        onClick={() => startEdit(pet)}
                        data-testid={`blessing-publish-edit-${pet.petKey}`}
                        className="min-h-8 shrink-0 rounded-full border border-line px-2.5 text-[11px] font-bold text-accent-strong active:bg-surface-sunken"
                      >
                        改性格
                      </button>
                    ) : null}
                  </div>
                  {editing ? (
                    <div className="mt-2 flex items-center gap-1.5 rounded-lg bg-surface-sunken p-1.5">
                      <select
                        value={editDraft}
                        onChange={(e) => setEditDraft(e.target.value)}
                        data-testid="blessing-publish-nature-select"
                        className="min-h-9 min-w-0 flex-1 rounded-lg border border-line bg-surface px-2 text-xs text-ink-strong"
                      >
                        {allNatureNames.map((nature) => <option key={nature} value={nature}>{nature}</option>)}
                      </select>
                      <button
                        type="button"
                        onClick={() => saveEdit(pet)}
                        data-testid="blessing-publish-nature-save"
                        className="min-h-9 rounded-lg bg-ink-strong px-2.5 text-xs font-bold text-surface"
                      >
                        确定
                      </button>
                      <button
                        type="button"
                        onClick={() => { setEditKey(null); setEditDraft(''); }}
                        data-testid="blessing-publish-nature-cancel"
                        className="min-h-9 rounded-lg border border-line bg-surface px-2.5 text-xs font-semibold text-ink-soft"
                      >
                        取消
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            })}
            {filtered.length > shown.length ? (
              <div className="py-1 text-center text-[11px] text-ink-muted">
                仅显示前 {shown.length} 只（共 {filtered.length} 只），用搜索或筛选缩小范围
              </div>
            ) : null}
          </div>
        )}
      </div>
    </ModalSurface>
  );
}
