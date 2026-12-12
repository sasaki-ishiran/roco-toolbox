import { useState } from 'react';
import type { ReactNode } from 'react';
import type { EggDemand } from '../../shared/eggMatching';
import { DEMAND_BODIES, DEMAND_VOICES, DEMAND_NATURE_MAX, type DemandBody, type DemandVoice } from '../../shared/collectionGroups';
import { ModalSurface } from '../primitives/ModalSurface';
import { Button } from '../primitives/Button';
import { NatureChips } from '../primitives/NatureChips';
import { BODY_LABELS, VOICE_LABELS } from '../DemandPublishSheet';
import { bodyMedalIconByLabel, voiceMedalIconByLabel } from '../../domain/petIcons';
import { newUuid } from '../../shared/uuid';

export function EggDemandEditor({ demand, busy, onSave, onClose, inline = false, extraActions, leadingActions }: {
  /** 2026-12-08：嵌在需求详情里直接展示，不再弹第二个悬浮窗 */
  inline?: boolean;
  /** 内联模式下排在「保存调整」后面的动作（去集市筛选） */
  extraActions?: ReactNode;
  /** 内联模式下排在最左侧的动作（撤回） */
  leadingActions?: ReactNode;
  demand: EggDemand | null; busy: boolean;
  onSave: (drafts: Pick<EggDemand, 'id' | 'eggGameId' | 'natures' | 'body' | 'voice' | 'quantity' | 'greenNest'>[]) => Promise<void>; onClose: () => void;
}) {
  const [drafts,setDrafts]=useState<Record<number,{id:string;natures:string[];quantity:number}>>(demand?{[demand.eggGameId]:{id:demand.id,natures:[...demand.natures],quantity:demand.quantity}}:{});
  const [body, setBody] = useState<DemandBody>(demand?.body ?? '大块头');
  const [voice, setVoice] = useState<DemandVoice>(demand?.voice ?? '婉转声');
  const [green,setGreen]=useState(demand?.greenNest??false);
  const [error, setError] = useState('');
  const selected=Object.entries(drafts).filter(([id,d])=>d.natures.length>0 || Number(id)===demand?.eggGameId);
  const toggle=(id:number,nature:string)=>setDrafts(current=>{const old=current[id]??{id:newUuid(),natures:[],quantity:1};return {...current,[id]:{...old,natures:old.natures.includes(nature)?old.natures.filter(n=>n!==nature):old.natures.length<DEMAND_NATURE_MAX?[...old.natures,nature]:old.natures}};});
  const activeDraft = demand ? drafts[demand.eggGameId] : undefined;
  const footerNode = (
    <div className={inline ? 'flex gap-2 -ml-[103px]' : 'flex gap-2'}>{leadingActions}<Button variant="secondary" onClick={onClose}>取消</Button>{extraActions}<Button className="!min-h-[28px] !whitespace-nowrap !px-2 !text-[11px]" busy={busy} disabled={!selected.length||selected.length>50||selected.some(([,d])=>!Number.isInteger(d.quantity)||d.quantity<1||d.quantity>99)}
      onClick={() => { setError(''); void onSave(selected.map(([egg,d])=>({...d,eggGameId:Number(egg),body,voice,greenNest:green}))).catch(e => setError(e instanceof Error ? e.message : '发布失败')); }}>
      {demand ? '保存调整' : '发布需求'+(selected.length?' · '+selected.length:'')}</Button><Button
      variant="secondary"
      data-testid="demand-quantity-plus"
      className="ml-auto !px-2 !whitespace-nowrap"
      onClick={() => {
        if (!demand) return;
        const picked = drafts[demand.eggGameId]?.natures ?? [];
        if (!picked.length) return;
        setError('');
        void onSave(
          picked.map((nature) => ({
            id: newUuid(),
            eggGameId: demand.eggGameId,
            natures: [nature],
            body,
            voice,
            quantity: 1,
            greenNest: green,
          })),
        ).catch((e) => setError(e instanceof Error ? e.message : '新增需求失败'));
      }}
      disabled={!activeDraft?.natures.length}
    >{`+${activeDraft?.natures.length ?? 0}条需求`}</Button></div>);
  const medalButton = (key: string, label: string, icon: string | null, active: boolean, onPick: () => void) => (
    <button
      key={key}
      type="button"
      aria-label={label}
      aria-pressed={active}
      title={label}
      onClick={onPick}
      className={`flex size-7 items-center justify-center rounded border ${active ? 'border-emerald-500 bg-emerald-50' : 'border-slate-200 bg-white'}`}
    >
      {icon ? <img src={icon} alt={label} className="size-4 object-contain" /> : <span className="text-[9px] text-slate-500">{label}</span>}
    </button>
  );
  const contentNode = (
    <div className={inline ? 'flex flex-col gap-2 pt-0 px-3 pb-3' : 'flex flex-col gap-2 p-3'} data-testid="demand-editor-content">
      {/* 2026-12-08 标注：八大性格常显，其余默认折叠；2026-12-12 抽成共用 NatureChips */}
      <NatureChips
        testIdPrefix="demand-nature"
        value={activeDraft?.natures ?? []}
        onToggle={(nature) => demand && toggle(demand.eggGameId, nature)}
        greenNest={{ value: green, onChange: setGreen }}
      />
      {/* 2026-12-08 标注：体型 / 声音改成奖牌选择 */}
      <div className="flex flex-wrap items-center gap-1">
        {DEMAND_BODIES.filter((value) => value !== '').map((value) =>
          medalButton(value, BODY_LABELS[value], bodyMedalIconByLabel(BODY_LABELS[value]), body === value, () => setBody(value)),
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        {DEMAND_VOICES.filter((value) => value !== '').map((value) =>
          medalButton(value, VOICE_LABELS[value], voiceMedalIconByLabel(VOICE_LABELS[value]), voice === value, () => setVoice(value)),
        )}
      </div>
      {error ? <p role="alert" className="text-xs text-rose-600">{error}</p> : null}
    </div>
  );
  if (inline) {
    return (
      <div className="flex flex-col gap-2" data-testid="demand-editor-inline">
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
