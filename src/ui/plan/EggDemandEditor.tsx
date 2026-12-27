import { useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { track } from '../../api/analytics';
import { DEMAND_ALERT_DAILY_LIMIT, DEMAND_BUDGET_MAX, type EggDemand } from '../../shared/eggMatching';
import { DEMAND_BODIES, DEMAND_VOICES, DEMAND_NATURE_MAX, type DemandBody, type DemandVoice } from '../../shared/collectionGroups';
import { ModalSurface } from '../primitives/ModalSurface';
import { Button } from '../primitives/Button';
import { NatureChips } from '../primitives/NatureChips';
import { PetAvatar } from '../PetAvatar';
import { BODY_LABELS, VOICE_LABELS } from '../DemandPublishSheet';
import { bodyMedalIconByLabel, voiceMedalIconByLabel } from '../../domain/petIcons';
import { newUuid } from '../../shared/uuid';

export type EggDemandDraft = Pick<
  EggDemand,
  'id' | 'eggGameId' | 'natures' | 'body' | 'voice' | 'quantity' | 'greenNest'
> & {
  /** null = 不限预算（新客户端清空预算时显式传 null；旧客户端不带字段保留旧值）。 */
  budgetPoints?: number | null;
  notifyEnabled?: boolean;
};

export interface EggDemandSpeciesOption {
  gameId: number;
  name: string;
  /** 图鉴编号（用于展示与编号搜索）。 */
  number?: string;
  /** 同进化链 / 同蛋家族的形态名、官方名、编号等搜索词。 */
  searchTerms?: readonly string[];
}

function speciesSearchText(option: EggDemandSpeciesOption): string {
  const number = option.number?.trim() ?? '';
  const tokens = [option.name, number, String(option.gameId), ...(option.searchTerms ?? [])];
  if (number && /^\d+$/.test(number)) tokens.push(String(Number(number)));
  return tokens.filter(Boolean).join(' ').toLowerCase();
}

export function EggDemandEditor({ demand, busy, onSave, onClose, inline = false, extraActions, leadingActions, initialEggGameId, initialNatures, speciesOptions }: {
  /** 2026-12-08：嵌在需求详情里直接展示，不再弹第二个悬浮窗 */
  inline?: boolean;
  /** 内联模式下排在「保存调整」后面的动作（去集市筛选） */
  extraActions?: ReactNode;
  /** 内联模式下排在最左侧的动作（撤回） */
  leadingActions?: ReactNode;
  demand: EggDemand | null; busy: boolean;
  onSave: (drafts: EggDemandDraft[]) => Promise<void>; onClose: () => void;
  /** 2026-12-23 M3：「发布想收」预填物种（新建需求时用）。 */
  initialEggGameId?: number | null;
  initialNatures?: readonly string[];
  /** 新建需求时可选物种（来自换蛋页现有图鉴 species）。 */
  speciesOptions?: readonly EggDemandSpeciesOption[];
}) {
  const initialSpeciesId =
    typeof initialEggGameId === 'number' && Number.isSafeInteger(initialEggGameId) && initialEggGameId > 0
      ? initialEggGameId
      : null;
  const [drafts,setDrafts]=useState<Record<number,{id:string;natures:string[];quantity:number}>>(() => {
    if (demand) return { [demand.eggGameId]: { id: demand.id, natures: [...demand.natures], quantity: demand.quantity } };
    if (initialSpeciesId != null) {
      return {
        [initialSpeciesId]: {
          id: newUuid(),
          natures: [...new Set((initialNatures ?? []).filter((n) => typeof n === 'string' && n.trim()))],
          quantity: 1,
        },
      };
    }
    return {};
  });
  const [newEggId, setNewEggId] = useState<number | null>(() =>
    demand ? demand.eggGameId : initialSpeciesId,
  );
  const [body, setBody] = useState<DemandBody>(demand?.body ?? '大块头');
  const [voice, setVoice] = useState<DemandVoice>(demand?.voice ?? '婉转声');
  const [green,setGreen]=useState(demand?.greenNest??false);
  const [budget, setBudget] = useState(demand?.budgetPoints != null ? String(demand.budgetPoints) : '');
  const [notify, setNotify] = useState(demand?.notifyEnabled === true);
  const [error, setError] = useState('');
  const [speciesQuery, setSpeciesQuery] = useState('');
  const [speciesPickerOpen, setSpeciesPickerOpen] = useState(initialSpeciesId == null);
  const speciesInputRef = useRef<HTMLInputElement | null>(null);
  const activeEggId = demand ? demand.eggGameId : newEggId;
  const budgetRaw = budget.trim();
  const budgetValue = budgetRaw === '' ? null : /^\d{1,3}$/.test(budgetRaw) ? Number(budgetRaw) : Number.NaN;
  const budgetInvalid = budgetValue !== null && (!Number.isFinite(budgetValue) || budgetValue < 0 || budgetValue > DEMAND_BUDGET_MAX);
  /** 只有进行中的需求可开启到货提醒；已有已满/已撤回需求不给开关（服务端同样拒绝）。 */
  const canNotify = demand ? demand.status === 'open' : true;
  const notifyValue = canNotify && notify;
  const selected=Object.entries(drafts).filter(([id,d])=>d.natures.length>0 || Number(id)===demand?.eggGameId);
  const toggle=(id:number,nature:string)=>setDrafts(current=>{const old=current[id]??{id:newUuid(),natures:[],quantity:1};return {...current,[id]:{...old,natures:old.natures.includes(nature)?old.natures.filter(n=>n!==nature):old.natures.length<DEMAND_NATURE_MAX?[...old.natures,nature]:old.natures}};});
  const activeDraft = activeEggId != null ? drafts[activeEggId] : undefined;
  const activeOption = useMemo(
    () => speciesOptions?.find((entry) => entry.gameId === activeEggId),
    [speciesOptions, activeEggId],
  );
  const filteredSpeciesOptions = useMemo(() => {
    const options = speciesOptions ?? [];
    const terms = speciesQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (terms.length === 0) return options;
    return options.filter((option) => {
      const text = speciesSearchText(option);
      return terms.every((term) => text.includes(term));
    });
  }, [speciesOptions, speciesQuery]);
  const showSpeciesList = speciesPickerOpen || activeEggId == null || speciesQuery.trim() !== '';
  const changeSpecies = (nextId: number) => {
    if (demand || !Number.isSafeInteger(nextId) || nextId <= 0) return;
    setDrafts((current) => {
      const previous = activeEggId != null ? current[activeEggId] : undefined;
      return {
        [nextId]: {
          id: previous?.id ?? newUuid(),
          natures: previous?.natures ?? [],
          quantity: previous?.quantity ?? 1,
        },
      };
    });
    setNewEggId(nextId);
    setSpeciesQuery('');
    setSpeciesPickerOpen(false);
    setError('');
  };
  const clearSpecies = () => {
    if (demand) return;
    setNewEggId(null);
    setDrafts({});
    setSpeciesQuery('');
    setSpeciesPickerOpen(true);
    setError('');
    speciesInputRef.current?.focus();
  };
  const reselectSpecies = () => {
    setSpeciesPickerOpen(true);
    speciesInputRef.current?.focus();
  };
  const saveDrafts = async (items: EggDemandDraft[]) => {
    const budgetPoints = budgetInvalid ? null : budgetValue;
    await onSave(items.map((item) => ({
      ...item,
      budgetPoints,
      notifyEnabled: notifyValue,
    })));
    track('plan_demand_save', {
      notify: notifyValue,
      hasBudget: budgetPoints !== null,
    });
  };
  const canSave = selected.length>0 && selected.length<=50 && !budgetInvalid && !selected.some(([,d])=>!Number.isInteger(d.quantity)||d.quantity<1||d.quantity>99);
  const compactActionClass = 'shrink-0 whitespace-nowrap !px-1.5 !text-[11px]';
  const footerNode = (
    <div
      data-testid="demand-editor-actions"
      className={
        inline
          ? 'flex flex-nowrap items-center justify-end gap-1 border-t border-line-soft pt-2'
          : 'flex flex-nowrap items-center justify-end gap-1.5'
      }
    >
      {leadingActions ? (
        <div className="mr-auto flex shrink-0 items-center gap-1 [&>button]:shrink-0 [&>button]:whitespace-nowrap">
          {leadingActions}
        </div>
      ) : null}
      {extraActions ? (
        <div className="flex shrink-0 items-center gap-1 [&>button]:shrink-0 [&>button]:whitespace-nowrap">
          {extraActions}
        </div>
      ) : null}
      {demand ? <Button
        variant="secondary"
        size="sm"
        data-testid="demand-quantity-plus"
        className={compactActionClass}
        onClick={() => {
          if (!demand) return;
          const picked = drafts[demand.eggGameId]?.natures ?? [];
          if (!picked.length) return;
          setError('');
          void Promise.resolve(saveDrafts(
            picked.map((nature) => ({
              id: newUuid(),
              eggGameId: demand.eggGameId,
              natures: [nature],
              body,
              voice,
              quantity: 1,
              greenNest: green,
            })),
          )).catch((e) => setError(e instanceof Error ? e.message : '新增需求失败'));
        }}
        disabled={!activeDraft?.natures.length || budgetInvalid}
      >{`+${activeDraft?.natures.length ?? 0}条需求`}</Button> : null}
      <Button
        variant="secondary"
        size="sm"
        className={inline ? compactActionClass : 'shrink-0 whitespace-nowrap'}
        onClick={onClose}
      >
        取消
      </Button>
      <Button
        size="sm"
        className={inline ? compactActionClass : 'shrink-0 whitespace-nowrap'}
        busy={busy}
        disabled={!canSave}
        onClick={() => { setError(''); void Promise.resolve(saveDrafts(selected.map(([egg,d])=>({...d,eggGameId:Number(egg),body,voice,greenNest:green})))).catch(e => setError(e instanceof Error ? e.message : '发布失败')); }}
      >
        {demand ? '保存调整' : '发布需求'+(selected.length?' · '+selected.length:'')}
      </Button>
    </div>
  );
  const medalButton = (key: string, label: string, icon: string | null, active: boolean, onPick: () => void) => (
    <button
      key={key}
      type="button"
      aria-label={label}
      aria-pressed={active}
      title={label}
      onClick={onPick}
      className={`flex size-9 shrink-0 items-center justify-center rounded-lg border transition-colors ${
        active
          ? 'border-accent bg-accent-soft text-accent-strong ring-1 ring-accent-line'
          : 'border-line bg-surface text-ink-soft active:bg-surface-sunken'
      }`}
    >
      {icon ? <img src={icon} alt={label} className="size-5 object-contain" /> : <span className="text-[9px] text-ink-muted">{label}</span>}
    </button>
  );
  const contentNode = (
    <div className={inline ? 'flex min-w-0 flex-col gap-2.5' : 'flex min-w-0 flex-col gap-2.5 p-3'} data-testid="demand-editor-content">
      {demand ? null : (
        <section className="flex min-w-0 flex-col gap-1.5" data-testid="demand-editor-species-row">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-ink-soft">想收物种</span>
            <span className="shrink-0 text-[10px] text-ink-muted">{activeEggId != null ? '已选' : '请选择'}</span>
          </div>
          {speciesOptions && speciesOptions.length > 0 ? (
            <div
              className="flex min-w-0 flex-col gap-1.5"
              data-testid="demand-species-picker"
              data-selected-game-id={activeEggId != null ? String(activeEggId) : ''}
            >
              <div className="relative flex min-w-0 items-center">
                <input
                  ref={speciesInputRef}
                  data-testid="demand-species-select"
                  type="text"
                  aria-label="搜索想收精灵"
                  placeholder="搜索精灵名、编号或进化链"
                  autoComplete="off"
                  value={speciesQuery}
                  className="min-h-[36px] w-full min-w-0 rounded-lg border border-line bg-surface pl-2.5 pr-8 text-xs text-ink outline-none placeholder:text-ink-faint focus:border-accent focus:ring-2 focus:ring-accent-line"
                  onFocus={() => setSpeciesPickerOpen(true)}
                  onChange={(event) => {
                    setSpeciesQuery(event.target.value);
                    setSpeciesPickerOpen(true);
                    setError('');
                  }}
                />
                {speciesQuery !== '' ? (
                  <button
                    type="button"
                    aria-label="清空搜索"
                    data-testid="demand-species-query-clear"
                    onClick={() => {
                      setSpeciesQuery('');
                      setSpeciesPickerOpen(true);
                      speciesInputRef.current?.focus();
                    }}
                    className="absolute right-1 flex size-7 items-center justify-center rounded-md text-sm leading-none text-ink-muted hover:text-ink active:bg-surface-sunken"
                  >
                    ×
                  </button>
                ) : null}
              </div>
              {activeEggId != null ? (
                <div
                  className="flex min-w-0 items-center gap-2 rounded-lg border border-accent-line bg-accent-soft px-2 py-1.5"
                  data-testid="demand-species-selected"
                  data-game-id={activeEggId}
                >
                  <PetAvatar gameId={activeEggId} name={activeOption?.name ?? `物种 #${activeEggId}`} size={32} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-semibold text-ink-strong" data-testid="demand-species-selected-name">
                      {activeOption?.name ?? `物种 #${activeEggId}`}
                    </div>
                    <div className="truncate text-[10px] leading-4 text-ink-muted">
                      {activeOption?.number ? `编号 ${activeOption.number}` : `物种 #${activeEggId}`}
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid="demand-species-reselect"
                    onClick={reselectSpecies}
                    className="min-h-[30px] shrink-0 whitespace-nowrap rounded-md border border-line bg-surface px-2 text-[11px] font-medium text-ink-soft active:bg-surface-sunken"
                  >
                    重选
                  </button>
                  <button
                    type="button"
                    data-testid="demand-species-clear"
                    onClick={clearSpecies}
                    className="min-h-[30px] shrink-0 whitespace-nowrap rounded-md border border-line bg-surface px-2 text-[11px] font-medium text-danger-strong active:bg-surface-sunken"
                  >
                    清除
                  </button>
                </div>
              ) : null}
              {showSpeciesList ? (
                <div
                  className="grid max-h-48 grid-cols-2 gap-1.5 overflow-y-auto rounded-lg border border-line bg-surface p-1.5"
                  data-testid="demand-species-options"
                  role="listbox"
                  aria-label="选择想收精灵"
                >
                  {filteredSpeciesOptions.length === 0 ? (
                    <p className="col-span-2 px-2 py-3 text-center text-[11px] text-ink-muted" data-testid="demand-species-empty">
                      没有匹配的精灵
                    </p>
                  ) : (
                    filteredSpeciesOptions.map((entry) => {
                      const selected = entry.gameId === activeEggId;
                      return (
                        <button
                          key={entry.gameId}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          data-testid={`demand-species-option-${entry.gameId}`}
                          onClick={() => changeSpecies(entry.gameId)}
                          className={`flex min-h-[40px] w-full min-w-0 items-center gap-1.5 rounded-lg border px-2 py-1 text-left transition-colors ${
                            selected
                              ? 'border-accent bg-accent-soft text-accent-strong'
                              : 'border-line bg-surface text-ink active:bg-surface-sunken'
                          }`}
                        >
                          <PetAvatar gameId={entry.gameId} name={entry.name} size={32} />
                          <span className="min-w-0 flex-1 truncate text-xs font-medium">{entry.name}</span>
                          {entry.number ? (
                            <span className="shrink-0 text-[10px] tabular-nums text-ink-muted">{entry.number}</span>
                          ) : null}
                        </button>
                      );
                    })
                  )}
                </div>
              ) : null}
            </div>
          ) : (
            <span data-testid="demand-editor-species" className="text-xs text-ink-soft">
              {activeEggId != null ? `物种 #${activeEggId}` : '未选择物种'}
            </span>
          )}
        </section>
      )}
      {/* 2026-12-08 标注：八大性格常显，其余默认折叠；2026-12-12 抽成共用 NatureChips */}
      <section
        className={demand ? 'flex min-w-0 flex-col gap-1.5' : 'flex min-w-0 flex-col gap-1.5 border-t border-line-soft pt-2'}
        data-testid="demand-editor-natures"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-ink-soft">性格要求</span>
          <span className="shrink-0 text-[10px] text-ink-muted">最多 {DEMAND_NATURE_MAX} 个</span>
        </div>
        <NatureChips
          testIdPrefix="demand-nature"
          value={activeDraft?.natures ?? []}
          onToggle={(nature) => { if (activeEggId != null) toggle(activeEggId, nature); }}
          greenNest={{ value: green, onChange: setGreen }}
        />
      </section>
      {/* 体型与声音合并为同一奖牌要求分区，避免拆成两个套娃卡片 */}
      <section
        className="flex min-w-0 flex-col gap-1.5 border-t border-line-soft pt-2"
        data-testid="demand-editor-medals"
      >
        <span className="text-[11px] font-semibold text-ink-soft">奖牌要求</span>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <div className="flex items-center gap-1.5" data-testid="demand-editor-body">
            <span className="shrink-0 text-[11px] text-ink-muted">体型奖牌</span>
            <div className="flex items-center gap-1">
              {DEMAND_BODIES.filter((value) => value !== '').map((value) =>
                medalButton(value, BODY_LABELS[value], bodyMedalIconByLabel(BODY_LABELS[value]), body === value, () => setBody(value)),
              )}
            </div>
          </div>
          <div className="flex items-center gap-1.5" data-testid="demand-editor-voice">
            <span className="shrink-0 text-[11px] text-ink-muted">声音奖牌</span>
            <div className="flex items-center gap-1">
              {DEMAND_VOICES.filter((value) => value !== '').map((value) =>
                medalButton(value, VOICE_LABELS[value], voiceMedalIconByLabel(VOICE_LABELS[value]), voice === value, () => setVoice(value)),
              )}
            </div>
          </div>
        </div>
      </section>
      <section
        className="flex min-w-0 flex-col gap-1.5 border-t border-line-soft pt-2"
        data-testid="demand-alert-controls"
      >
        <span className="text-[11px] font-semibold text-ink-soft">预算与提醒</span>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <label className="flex min-w-0 flex-wrap items-center gap-1.5 text-[11px] text-ink-soft" htmlFor="demand-budget-input">
            <span className="whitespace-nowrap">预算上限（分，选填）</span>
            <input
              id="demand-budget-input"
              data-testid="demand-budget-input"
              type="number"
              inputMode="numeric"
              min={0}
              max={DEMAND_BUDGET_MAX}
              step={1}
              value={budget}
              placeholder="不限"
              className="min-h-[32px] w-[72px] shrink-0 rounded-lg border border-line bg-surface px-2 text-[11px] text-ink outline-none placeholder:text-ink-faint focus:border-accent focus:ring-2 focus:ring-accent-line"
              onChange={(event) => {
                setBudget(event.target.value);
                setError('');
              }}
            />
          </label>
          <label className="flex min-h-[32px] w-fit items-center gap-1.5 rounded-lg border border-line bg-surface px-2 text-[11px] text-ink-soft">
            <input
              type="checkbox"
              data-testid="demand-notify-toggle"
              checked={notifyValue}
              disabled={!canNotify}
              onChange={(event) => { setNotify(event.target.checked); setError(''); }}
            />
            <span className="whitespace-nowrap">到货/降价提醒</span>
          </label>
          {budgetRaw === '0' ? <span className="text-[10px] text-accent-strong" data-testid="demand-budget-zero-hint">0 = 只接受免费赠送</span> : null}
        </div>
        {canNotify ? (
          <p className="min-w-0 text-[10px] leading-4 text-ink-muted" data-testid="demand-notify-hint">
            开启后，新上架或降价到预算内的匹配挂单会提醒你；同一挂单同一价位只提醒一次，每日最多 {DEMAND_ALERT_DAILY_LIMIT} 条。
          </p>
        ) : null}
      </section>
      {budgetInvalid ? <p role="alert" className="text-xs text-rose-600" data-testid="demand-budget-error">预算需为 0–999 的整数</p> : null}
      {error ? <p role="alert" className="text-xs text-rose-600">{error}</p> : null}
    </div>
  );
  if (inline) {
    return (
      <div className="flex min-w-0 flex-col gap-2" data-testid="demand-editor-inline">
        {contentNode}
        {footerNode}
      </div>
    );
  }
  return (
    <ModalSurface open title={demand ? '调整需求' : '添加想收'} onClose={onClose} size="lg" footer={footerNode}>
      {contentNode}
    </ModalSurface>
  );
}
