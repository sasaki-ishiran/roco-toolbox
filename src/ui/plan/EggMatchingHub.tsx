import { useEffect, useMemo, useRef, useState } from 'react';
import type { OwnedPet, SpeciesEntry } from '../../domain/types';
import type { AccountSnapshot } from '../../domain/parseBackup';
import { canCirculateEgg, canMatchDemand, type EggDemand, type EggRecord } from '../../shared/eggMatching';
import { emptyEggWorkflow, type EggLine, type PublishedEggLine, type WorkflowEgg } from '../../shared/eggWorkflow';
import type { PublishedMotherResource } from '../../shared/motherGroups';
import { pairOptionsForEgg } from '../../domain/demandCriteria';
import { accountKeyOf } from '../../domain/parseBackup';
import { PetAvatar } from '../PetAvatar';
import { ModalSurface } from '../primitives/ModalSurface';
import { Button } from '../primitives/Button';
import { SearchField } from '../primitives/SearchField';
import { EggDemandCard } from './EggDemandCard';
import { EggDemandEditor } from './EggDemandEditor';
import { useEggMatching } from './useEggMatching';
import { EggStockPanel, EggMedals, EggArt } from './EggStockPanel';
import { newUuid } from '../../shared/uuid';
import { EggTasksPanel } from './EggTasksPanel';
import { useEggStockSync } from './useEggStockSync';
import { useLandscape } from '../useWideLandscape';
import { MarketPane } from '../market/MarketPane';
import { RailLayout, RailAside, RailNav, RailNavItem, useRailCollapsed } from '../primitives/RailLayout';

/** 换蛋页右侧筛选列是否收起（2026-11-22 规范：按设备记，收起后主区变宽）。 */
const SWAP_RAIL_KEY = 'roco.swapRailCollapsed';

export interface EggMatchingHubProps {
  groupId: string; viewerAccountId: string; species: readonly SpeciesEntry[];
  members: readonly { accountId: string; displayName: string; resource?:PublishedMotherResource|null }[];
  snapshots?: readonly AccountSnapshot[];
  onGoPlan?: () => void;
  /** 「我的」页的蛋仓入口直达到这里（2026-11-25 U2）：请求一次 → 打开蛋仓屏 */
  openStock?: boolean;
  /** 打开后回报上层，避免用户返回后又被弹回蛋仓 */
  onStockOpened?: () => void;
  /**
   * 蛋仓屏「返回」去哪（2026-11-25 U3）：**不传 = 回换蛋页**（本页内的现有行为）；
   * 传了就把去向交给调用方——例如从「我的 → 蛋仓」进来时回「我的」，而不是掉回换蛋页。
   * 只有蛋仓屏用它；「我的换蛋」那屏仍回换蛋页。
   */
  onStockBack?: () => void;
  /** 蛋仓屏返回的文案（横屏右侧标题栏用）；默认「返回换蛋」，从别处进来时按来源给，如「返回我的」 */
  stockBackLabel?: string;
}
const box = 'rounded-xl border border-slate-200 bg-white p-2.5';
const empty = 'rounded-xl border border-dashed border-slate-200 px-3 py-6 text-center text-xs text-slate-500';

const sharedParent=(pet:OwnedPet)=>({id:pet.captureId!,gameId:pet.gameId,name:pet.name,nature:pet.nature,body:pet.medalBody==='大块头'?(pet.weightPercent!=null&&pet.weightPercent>=100?'满体重':'大块头'):pet.medalBody==='小不点'?(pet.weightPercent!=null&&pet.weightPercent<=0?'零体重':'小不点'):'',voice:pet.voiceDb===100?'+100':pet.voiceDb===-100?'-100':pet.voiceDb>=96?'婉转声':pet.voiceDb<=-96?'粗嗓门':''});
function localLinesForDemand(demand:EggDemand,snapshots:readonly AccountSnapshot[],species:readonly SpeciesEntry[]):EggLine[]{
  const options=(demand.natures.length?demand.natures:['']).flatMap(nature=>pairOptionsForEgg(snapshots,{eggGameId:demand.eggGameId,nature,gender:'',body:demand.body,voice:demand.voice},species,3,demand.greenNest)
    .filter(p=>p.motherPet.pet.captureId&&p.malePet.pet.captureId).map(p=>({eggGameId:demand.eggGameId,nature,body:demand.body,voice:demand.voice,gameAccountKey:accountKeyOf(p.motherPet.snapshot),motherId:p.motherPet.pet.captureId!,fatherId:p.malePet.pet.captureId!,natureChance:p.natureChance,parents:[sharedParent(p.motherPet.pet),sharedParent(p.malePet.pet)],
      ...(demand.greenNest?{greenParentId:p.motherPet.pet.nature===nature?p.motherPet.pet.captureId!:p.malePet.pet.captureId!}:{})})));
  return [...new Map(options.map(line=>[JSON.stringify(line),line])).values()].slice(0,6);
}

export function EggMatchingHub({ groupId, viewerAccountId: me, species, members, snapshots = [], onGoPlan, openStock = false, onStockOpened, onStockBack, stockBackLabel }: EggMatchingHubProps) {
  const api = useEggMatching(groupId, me);
  const state = api.data?.state ?? emptyEggWorkflow();
  // 横屏三栏：需求卡在左、搜索与条件收进右侧可折叠栏、最右纵向标题栏（2026-11-22 规范）
  const landscape = useLandscape();
  const swapRail = useRailCollapsed(SWAP_RAIL_KEY);
  const [tab, setTab] = useState<'mine' | 'market'>('mine');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState<'stock' | 'tasks' | null>(null);
  /** 「我的」页蛋仓入口的直达请求：打开一次就回报，避免返回后被弹回来（2026-11-25 U2） */
  const stockOpenedRef = useRef(onStockOpened);
  stockOpenedRef.current = onStockOpened;
  useEffect(() => {
    if (!openStock) return;
    setPage('stock');
    stockOpenedRef.current?.();
  }, [openStock]);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [editor, setEditor] = useState<EggDemand | null>(null);
  const [withdraw, setWithdraw] = useState(false);
  const [proposal, setProposal] = useState<{ give?: WorkflowEgg; line?: EggLine; lineId?:string; supplier?: string } | null>(null);
  /** 需求方点「看他的需求」：列出对方需求里我能提供的蛋。 */
  const [peer, setPeer] = useState<string | null>(null);
  /** 发起前的确认（原型「发起换蛋」弹窗）；换回的一侧由系统自动带入。 */
  const [confirming, setConfirming] = useState<{ back: WorkflowEgg | { line: EggLine; id?: string }; returnDemandId?: string } | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const lineAttempt=useRef('');
  /** 产线同步（不是蛋仓同步）的错误与重试计数，两者分开，重试按钮一次都重来。 */
  const [lineError,setLineError]=useState('');
  const [retryTick,setRetryTick]=useState(0);
  const name = (id: number) => species.find(s => s.gameId === id)?.name ?? '未收录精灵';
  const owner = (id: string) => id === me ? '我' : members.find(m => m.accountId === id)?.displayName ?? '已退出成员';
  const statusOfMine = (value: EggDemand): string => {
    const related = state.trades.filter((trade) => trade.demandId === value.id);
    const accepted = related.find((trade) => trade.status === 'accepted');
    if (accepted) return `${owner(accepted.supplierAccountId)}已接单`;
    const incoming = related.find(
      (trade) => trade.status === 'proposed' && trade.initiatorAccountId !== me,
    );
    if (incoming) return `${owner(incoming.supplierAccountId)}想换`;
    const outgoing = related.find(
      (trade) => trade.status === 'proposed' && trade.initiatorAccountId === me,
    );
    if (outgoing) return `等${owner(outgoing.supplierAccountId)}回应`;
    if (state.eggs.some((egg) => egg.accountId !== me && egg.location !== 'home' && egg.listed && canCirculateEgg(egg) && canMatchDemand(value, egg))) {
      return '已有匹配';
    }
    return '等待组员回应';
  };
  const act = async (action: unknown) => { setError(''); try { await api.mutate(action); } catch (e) { setError(e instanceof Error ? e.message : '操作失败'); throw e; } };
  const run = (action: unknown, done?: () => void) => { void act(action).then(done).catch(() => {}); };

  // 蛋仓同步（2026-11-22 与家园页共用）：本机采集 → 服务器水印增量推送。
  const stock = useEggStockSync({ api, groupId, me, snapshots });

  const sharedAccountKeys=members.find(m=>m.accountId===me)?.resource?.accounts.map(a=>a.accountKey)??[];
  const sharedSnapshots=snapshots.filter(s=>sharedAccountKeys.includes(accountKeyOf(s)));
  // 产线只在需求/快照变化时重算；改筛选、开关弹窗不再把所有需求重跑一遍配对
  const sharedLines:PublishedEggLine[]=useMemo(()=>state.demands.filter(d=>d.status==='open').flatMap(d=>localLinesForDemand(d,sharedSnapshots,species)).map(line=>({...line,accountId:me,id:JSON.stringify([line.gameAccountKey,line.motherId,line.fatherId,line.eggGameId,line.nature,line.body,line.voice,line.greenParentId??''])}))
    ,[state.demands,sharedSnapshots,species,me]);
  const linePayload=JSON.stringify([...new Map(sharedLines.map(l=>[l.id,l])).values()].slice(0,1024));
  useEffect(()=>{
    if(!api.data||api.busy||stock.syncing.current)return;
    const signature=JSON.stringify([groupId,me,linePayload]);
    if(lineAttempt.current===signature)return;
    const current=JSON.stringify((api.data.state.lines??[]).filter(l=>l.accountId===me));
    if(current===linePayload)return;
    lineAttempt.current=signature;
    void api.mutate({type:'line-sync',lines:JSON.parse(linePayload)}).then(()=>setLineError('')).catch(e=>setLineError(e instanceof Error?e.message:'产线同步失败'));
  },[api.data,api.busy,api.mutate,groupId,me,linePayload,retryTick]);

  const demand = state.demands.find(d => d.id === detailId);
  const mine = demand?.demanderAccountId === me;
  const locked = !!demand && state.trades.some(t => t.status === 'accepted' && (t.demandId === demand.id || t.returnDemandId === demand.id));
  const ownEggs = state.eggs.filter(e => e.accountId === me && e.status !== 'transferred');
  const offers = demand ? state.eggs.filter(e => e.location !== 'home' && canCirculateEgg(e) && canMatchDemand(demand, e) &&
    (mine ? e.accountId !== me && e.listed : e.accountId === me)) : [];
  const groupLines=demand&&mine?(state.lines??[]).filter(l=>l.accountId!==me&&canMatchDemand(demand,l)&&(!demand.greenNest||l.greenParentId)):[];
  const lines=useMemo(()=>demand&&demand.demanderAccountId!==me?localLinesForDemand(demand,snapshots,species).map(line=>({line})):[],[demand,me,snapshots,species]);
  /** 我这一侧能提供的现蛋 / 产线：需求详情里的「组内现蛋」用。 */
  const myEggs=useMemo(()=>state.eggs.filter(e=>e.accountId===me&&e.location!=='home'&&canCirculateEgg(e)),[state.eggs,me]);
  const myLines=useMemo(()=>(state.lines??[]).filter(l=>l.accountId===me),[state.lines,me]);
  /** 我的收集：只列自己发的需求（组内广场已换成集市）。 */
  const visible=useMemo(()=>state.demands.filter(d => d.demanderAccountId === me &&
    d.status === 'open' && (!query || name(d.eggGameId).includes(query) || owner(d.demanderAccountId).includes(query))),
    [state.demands,me,query]);
  const completed=state.demands.filter(d=>d.demanderAccountId===me&&d.status==='fulfilled');
  const propose = (back: WorkflowEgg | {line:EggLine;id?:string}, returnDemandId?: string) => {
    if (!proposal || !demand) return;
    const backAction='line' in back?(mine?{returnLine:back.line}:{returnLineId:back.id}):{receiveId:back.id};
    run({ type: mine ? 'request' : 'propose', id: newUuid(), demandId: demand.id,
      supplierAccountId: proposal.supplier, giveId: proposal.give?.id, line: proposal.line,lineId:proposal.lineId,...backAction,returnDemandId },
    () => { setProposal(null); setConfirming(null); setPeer(null); setDetailId(null); setPage('tasks'); setNotice('已提出换蛋'); });
  };
  /** 产线只作推荐配窝：每个账号 / 每颗蛋只留一条，避免弹窗里铺一大堆。 */
  const bestPerOwner = (values: readonly PublishedEggLine[]): PublishedEggLine[] => {
    const seen = new Set<string>();
    return values.filter(line => !seen.has(line.accountId) && (seen.add(line.accountId), true));
  };
  const bestPerEgg = <T extends EggLine>(values: readonly T[]): T[] => {
    const seen = new Set<number>();
    return values.filter(line => !seen.has(line.eggGameId) && (seen.add(line.eggGameId), true));
  };
  /** 需求方点「看他的需求」：对方 open 需求里，我能提供的蛋与产线（产线每颗蛋只留一条）。 */
  const peerDemands = peer ? state.demands.filter(d => d.demanderAccountId === peer && d.status === 'open') : [];
  const peerEggs = peer ? myEggs.filter(egg => peerDemands.some(d => canMatchDemand(d, egg))) : [];
  const peerLines = peer ? bestPerEgg(myLines.filter(line => peerDemands.some(d => canMatchDemand(d, line) && (!d.greenNest || line.greenParentId)))) : [];
  /** 接单方换回：从对方已挂出的现蛋 / 产线里自动挑一颗能满足我需求单的。 */
  const myOpenDemands = state.demands.filter(d => d.demanderAccountId === me && d.status === 'open');
  const autoReturnEggs = demand && !mine
    ? state.eggs.filter(e => e.accountId === demand.demanderAccountId && e.location !== 'home' && e.listed && canCirculateEgg(e) && myOpenDemands.some(d => canMatchDemand(d, e)))
    : [];
  const autoReturnLines = demand && !mine
    ? (state.lines ?? []).filter(l => l.accountId === demand.demanderAccountId && myOpenDemands.some(d => canMatchDemand(d, l) && (!d.greenNest || l.greenParentId)))
    : [];
  const chooseSupply = (item: { egg: WorkflowEgg } | { line: EggLine }) => {
    if (!demand) return;
    setProposal('egg' in item ? { give: item.egg, supplier: me } : { line: item.line, supplier: me });
    const backEgg = autoReturnEggs[0];
    const backLine = autoReturnLines[0];
    if (backEgg) setConfirming({ back: backEgg, returnDemandId: myOpenDemands.find(d => canMatchDemand(d, backEgg))?.id });
    else if (backLine) setConfirming({ back: { line: backLine, id: backLine.id }, returnDemandId: myOpenDemands.find(d => canMatchDemand(d, backLine))?.id });
    else { setConfirming(null); setError('对方暂时没有你需要的蛋，先让对方挂出一颗再发起'); }
  };
  const supplyEggs = demand && !mine ? myEggs.filter(egg => canMatchDemand(demand, egg)) : [];
  const supplyLines = demand && !mine ? bestPerEgg(lines.map(entry => entry.line)) : [];
  const groupLinesBest = bestPerOwner(groupLines);
  const eggRow = (egg: EggRecord, action?: React.ReactNode) => <div className="flex items-center gap-2 py-2" key={egg.accountId + egg.id}>
    <EggArt eggGameId={egg.eggGameId} name={name(egg.eggGameId)} size={32} kind={egg.kind} itemConfId={egg.itemConfId}/>
    <div className="min-w-0 flex-1"><strong className="text-xs">{name(egg.eggGameId)}的蛋</strong><div className="flex items-center gap-1 text-[10px] text-slate-500">{egg.nature || '性格未标注'}<EggMedals body={egg.body} voice={egg.voice}/><span>{owner(egg.accountId)}</span></div></div>{action}</div>;
  /** 推荐配窝只占一行：蛋图 + 谁 + 父母 + 概率，不铺开一张亲本卡（按原型）。 */
  const lineRow = (line: EggLine, accountLabel: string, action: React.ReactNode) => {
    const mother = line.parents?.find(parent => parent.id === line.motherId)?.name || '母本';
    const father = line.parents?.find(parent => parent.id === line.fatherId)?.name || '父本';
    return <div className="flex items-center gap-2 border-b border-slate-100 py-2 last:border-0" key={accountLabel + line.eggGameId + line.motherId + line.fatherId}>
      <EggArt eggGameId={line.eggGameId} name={name(line.eggGameId)} size={32}/>
      <div className="min-w-0 flex-1">
        <div className="text-xs font-semibold">{name(line.eggGameId)}的蛋</div>
        <div className="truncate text-[10px] text-slate-500">{accountLabel} · 推荐配窝 {mother} × {father}{line.natureChance != null ? ` · ${Math.round(line.natureChance * 100)}%` : ''}</div>
      </div>
      {action}
    </div>;
  };

  // 2026-12-06 入口改版：原来的「组内广场」位置直接换成「集市」，不再有第三个 tab。
  // 2026-12-07 用户批注 2：我的收集 / 集市 / 蛋仓 / 我的换蛋 合并成一个四段控件、同款样式，
  // 不再「分段控件 + 两个描边按钮」混排。蛋仓与我的换蛋是进入独立屏，所以自身始终非选中态。
  const SEGMENT = 'flex min-h-8 min-w-0 items-center justify-center gap-0.5 rounded-md px-1 text-xs';
  const segmentOn = `${SEGMENT} bg-white font-semibold text-emerald-700 shadow-sm`;
  const segmentOff = `${SEGMENT} text-slate-500`;
  const headerBar = <div className="grid min-w-0 flex-1 grid-cols-4 rounded-lg bg-slate-100 p-1" role="group" aria-label="换蛋入口" data-testid="egg-hub-header">
    <button type="button" aria-pressed={!page && tab === 'mine'} data-testid="egg-hub-tab-mine" onClick={() => { setPage(null); setTab('mine'); setQuery(''); }} className={!page && tab === 'mine' ? segmentOn : segmentOff}>我的收集</button>
    <button type="button" aria-pressed={!page && tab === 'market'} data-testid="egg-hub-tab-market" data-tour="egg-hub-market-tab" onClick={() => { setPage(null); setTab('market'); setQuery(''); }} className={!page && tab === 'market' ? segmentOn : segmentOff}>集市</button>
    <button type="button" aria-pressed={page === 'stock'} data-testid="egg-hub-page-stock" onClick={() => setPage('stock')} className={page === 'stock' ? segmentOn : segmentOff}>蛋仓<span className="tabular-nums text-[10px] text-slate-400">{ownEggs.length}</span></button>
    <button type="button" aria-pressed={page === 'tasks'} data-testid="egg-hub-page-tasks" onClick={() => setPage('tasks')} className={page === 'tasks' ? segmentOn : segmentOff}>我的换蛋<span className="tabular-nums text-[10px] text-amber-600">{state.trades.filter(t => ['proposed','accepted'].includes(t.status)).length}</span></button>
  </div>;
  const searchField = <SearchField label="搜索需求" value={query} onValueChange={setQuery} placeholder="搜索精灵名" className="text-left [&_input]:text-left" />;
  // 我的收集：搜索 + 去计划添加；集市有自己的搜索/筛选，不共用这一行。
  const planAction = <div className="flex items-center justify-end"><Button variant="text" size="sm" disabled={!onGoPlan} onClick={onGoPlan}>去计划添加</Button></div>;
  // 2026-12-07 用户批注 3：搜索框与「去计划添加」放同一行，省掉一整行高度（425 宽小屏）。
  const searchRow = <div className="flex items-center gap-2" data-testid="egg-hub-search-row">
    <SearchField label="搜索需求" value={query} onValueChange={setQuery} placeholder="搜索精灵名" className="min-w-0 flex-1 text-left [&_input]:text-left" />
    <Button variant="text" size="sm" className="shrink-0" disabled={!onGoPlan} onClick={onGoPlan}>去计划添加</Button>
  </div>;
  const cardList = api.loading ? <div className={empty}>正在读取…</div> : visible.length ? <div className="egg-demand-grid grid grid-cols-3 gap-[7px]">{visible.map(d => <EggDemandCard key={d.id} demand={d} name={name(d.eggGameId)}
    statusLabel={statusOfMine(d)}
    onOpen={d => { setDetailId(d.id); setError(''); }} />)}</div> : <div className={empty}>还没有想收的精灵</div>;
  const completedList = completed.length?<details className="rounded-xl border border-slate-200 p-2"><summary className="cursor-pointer text-xs text-slate-500">已完成 · {completed.length}</summary><div className="egg-demand-grid mt-2 grid grid-cols-3 gap-[7px]">{completed.map(d=><EggDemandCard key={d.id} demand={d} name={name(d.eggGameId)} statusLabel="已完成" onOpen={d=>setDetailId(d.id)}/>)}</div></details>:null;
  // 我的收集 / 集市是换蛋页的两个视角，横屏进纵向标题栏（2026-11-22 规范）
  const railTabs = <RailNav label="换蛋视图">
    {(['mine','market'] as const).map(t => <RailNavItem
      key={t}
      active={tab === t}
      title={t === 'mine' ? '我的收集' : '集市'}
      testId={`egg-hub-tab-${t}`}
      onClick={() => { setTab(t); setQuery(''); }}
    >{t === 'mine' ? '我的收集' : '集市'}</RailNavItem>)}
  </RailNav>;
  // 蛋仓 / 我的换蛋也是换蛋页的一级入口，横屏同样进标题栏（纯文本，不画按钮）
  const railPages = <RailNav label="换蛋页面">
    <RailNavItem
      active={false}
      title="蛋仓"
      testId="egg-hub-page-stock"
      onClick={() => setPage('stock')}
    >蛋仓<span className="rail-nav-count">{ownEggs.length}</span></RailNavItem>
    <RailNavItem
      active={false}
      title="我的换蛋"
      testId="egg-hub-page-tasks"
      onClick={() => setPage('tasks')}
    >我的换蛋<span className="rail-nav-count">{state.trades.filter(t => ['proposed','accepted'].includes(t.status)).length}</span></RailNavItem>
  </RailNav>;
  const rail = <RailAside
    title="换蛋"
    hideTitle
    collapse={{ collapsed: swapRail.collapsed, toggle: swapRail.toggle }}
    testIds={{ aside: 'egg-hub-rail', toggle: 'egg-hub-rail-toggle' }}
  >{railTabs}{railPages}</RailAside>;

  /**
   * 蛋仓屏的「返回」（2026-11-25 U3）：**默认回换蛋页**（现有行为）；
   * 调用方传了 `onStockBack` 就按来源走——例如「我的 → 蛋仓」进来时要回「我的」，
   * 否则用户一点返回就掉到换蛋页（U2 新入口会踩到）。「我的换蛋」那屏不受影响。
   */
  const leaveStock = () => {
    if (onStockBack) {
      onStockBack();
      return;
    }
    setPage(null);
  };

  return <div className="flex min-w-0 flex-col gap-2" data-testid="egg-matching-hub" data-tour="egg-matching-hub">
    {stock.syncError||lineError?<div role="alert" className="flex items-center justify-between rounded-lg bg-amber-50 p-2 text-xs text-amber-800"><span>{stock.syncError?`蛋仓同步失败：${stock.syncError}`:`产线同步失败：${lineError}`}</span><Button size="sm" variant="text" disabled={api.busy} onClick={()=>{lineAttempt.current='';setLineError('');setRetryTick(n=>n+1);stock.retrySync();}}>重试同步</Button></div>:null}
    {api.error || error ? <div role="alert" className="flex items-center justify-between rounded-lg bg-rose-50 p-2 text-xs text-rose-700"><span>{error || api.error}</span><Button variant="text" size="sm" onClick={() => void api.refresh()}>重试</Button></div> : null}
    {notice ? <div role="status" className="text-xs text-emerald-700">{notice}<button type="button" aria-label="关闭提示" onClick={() => setNotice('')} className="ml-2 min-h-7 px-2">×</button></div> : null}
    {page ? (landscape ? (page === 'stock' ? null : <div className="flex items-center gap-2"><Button variant="text" size="sm" onClick={() => setPage(null)}>‹ 返回</Button><h3 className="text-sm font-semibold">我的换蛋</h3></div>) : headerBar) : landscape ? (
      tab === 'market' ? (
        <RailLayout
          collapsed={swapRail.collapsed}
          aside={rail}
          testIds={{ scope: 'egg-hub-scope', main: 'egg-hub-main' }}
        >
          <MarketPane
            eggs={state.eggs}
            me={me}
            busy={api.busy}
            onToggleListed={async (eggId, listed) => { await api.mutate({ type: 'list', id: eggId, listed }); }}
          />
        </RailLayout>
      ) : (
        <RailLayout
          collapsed={swapRail.collapsed}
          filters={<>{searchField}{planAction}</>}
          aside={rail}
          testIds={{ scope: 'egg-hub-scope', main: 'egg-hub-main', filters: 'egg-hub-filters' }}
        >
          {cardList}
          {completedList}
        </RailLayout>
      )
    ) : (
      <>
        {headerBar}
        {tab === 'market' ? <MarketPane
          eggs={state.eggs}
          me={me}
          busy={api.busy}
          onToggleListed={async (eggId, listed) => { await api.mutate({ type: 'list', id: eggId, listed }); }}
        /> : <>
          {searchRow}
          {cardList}
          {completedList}
        </>}
      </>
    )}
    {page === 'stock' ? <EggStockPanel eggs={ownEggs} species={species} busy={api.busy} mutate={act} collapsibleFilterRail railBack={{ label: stockBackLabel ?? '返回换蛋', onClick: leaveStock }} /> : null}
    {page === 'tasks' ? <EggTasksPanel state={state} me={me} snapshots={snapshots} species={species} members={members} busy={api.busy} mutate={act} /> : null}
    {demand ? <ModalSurface open title={mine?'需求详情':'接单详情'} onClose={() => { setDetailId(null); setProposal(null); }} size="lg"><div className="flex flex-col gap-2 p-3">
      <div className="flex items-center gap-2"><PetAvatar gameId={demand.eggGameId} name={name(demand.eggGameId)} size={44} /><div><strong className="text-sm">{name(demand.eggGameId)}</strong><div className="text-xs text-slate-500">{owner(demand.demanderAccountId)} · 已收 {demand.fulfilled}/{demand.quantity}</div><div className="flex items-center gap-1 text-[11px] text-slate-600">{demand.natures.join(' / ')}<EggMedals body={demand.body} voice={demand.voice}/></div></div></div>
      {mine && !locked && demand.status === 'open' ? <div className="flex justify-end gap-2"><Button variant="text" size="sm" onClick={() => setEditor(demand)}>调整需求</Button><Button variant="danger" size="sm" onClick={() => setWithdraw(true)}>撤回</Button></div> : null}
      {demand.status==='open'?<>
        {mine?<>
          <h4 className="text-xs font-semibold">组内现蛋<span className="ml-1 text-[10px] font-normal text-slate-400">{offers.length} 颗 · 谁有</span></h4>
          <div className={box}>{offers.length ? offers.map(egg => eggRow(egg, <Button size="sm" variant="secondary" onClick={() => { setProposal({ give: egg, supplier: egg.accountId }); setPeer(egg.accountId); }}>看他的需求</Button>)) : <p className="text-xs text-slate-400">暂无匹配现蛋</p>}</div>
          <h4 className="text-xs font-semibold">组内能帮我孵<span className="ml-1 text-[10px] font-normal text-slate-400">{groupLinesBest.length} 人 · 谁能</span></h4>
          <div className={box}>{groupLinesBest.length?groupLinesBest.map(line=>lineRow(line, owner(line.accountId), <Button size="sm" variant="secondary" onClick={()=>{setProposal({lineId:line.id,supplier:line.accountId});setPeer(line.accountId);}}>看他的需求</Button>)):<p className="text-xs text-slate-400">暂无可用产线</p>}</div>

        </>:<>
          <h4 className="text-xs font-semibold">我能提供<span className="ml-1 text-[10px] font-normal text-slate-400">{supplyEggs.length + supplyLines.length} 个蛋</span></h4>
          <div className={box}>
            {supplyEggs.map(egg => eggRow(egg, <Button size="sm" busy={api.busy} onClick={()=>chooseSupply({ egg })}>选这颗</Button>))}
            {supplyLines.map(line => lineRow(line, '我能孵', <Button size="sm" busy={api.busy} onClick={()=>chooseSupply({ line })}>选这颗</Button>))}
            {supplyEggs.length + supplyLines.length ? null : <p className="text-xs text-slate-400">我暂时给不了这颗蛋</p>}
          </div>
        </>}
      </>:null}
    </div></ModalSurface> : null}
    {peer && demand ? <ModalSurface open title="我能满足他的需求" onClose={() => { setPeer(null); setProposal(null); }} size="lg"><div className="p-3">
      <p className="mb-2 text-[10px] text-slate-500">{owner(peer)} 有 {peerDemands.length} 条需求；下面是我能提供的蛋，选一颗发起换蛋。产线只是推荐配窝。</p>
      {peerEggs.length || peerLines.length ? <>{peerEggs.map(egg => { const match = peerDemands.find(d => canMatchDemand(d, egg)); return eggRow(egg, <Button size="sm" busy={api.busy} onClick={() => setConfirming({ back: egg, returnDemandId: match?.id })}>选这颗</Button>); })}
        {peerLines.map(line => lineRow(line, '我能孵', <Button size="sm" busy={api.busy} onClick={() => setConfirming({ back: { line, id: line.id }, returnDemandId: peerDemands.find(d => canMatchDemand(d, line) && (!d.greenNest || line.greenParentId))?.id })}>选这颗</Button>))}
      </> : <p className="py-2 text-center text-xs text-slate-500">他的需求我都满足不了</p>}
      {error ? <p role="alert" className="text-xs text-rose-600">{error}</p> : null}
    </div></ModalSurface> : null}
    {proposal && demand && confirming ? (() => {
      const back = confirming.back;
      const givenEggId = mine
        ? ('line' in back ? back.line.eggGameId : back.eggGameId)
        : (proposal.give?.eggGameId || proposal.line?.eggGameId || demand.eggGameId);
      const form = ('line' in back) || !!proposal.line || !!proposal.lineId ? '蛋换代孵' : '蛋换蛋';
      const peerName = owner(mine ? proposal.supplier ?? demand.demanderAccountId : demand.demanderAccountId);
      return <ModalSurface open title="发起换蛋" onClose={() => setConfirming(null)} size="md"><div className="flex flex-col gap-2 p-3">
        <div className="grid grid-cols-[minmax(0,1fr)_18px_minmax(0,1fr)] items-center gap-1">
          <div className="flex min-w-0 items-center gap-1"><PetAvatar gameId={givenEggId} name={name(givenEggId)} size={32}/><div className="min-w-0"><strong className="block truncate text-[11px]">{name(givenEggId)}的蛋</strong><div className="text-[10px] text-slate-400">我给 · {form==='蛋换代孵'?'上窝孵化':'现蛋'}</div></div></div>
          <span className="self-center text-center text-lg leading-none text-slate-400">⇄</span>
          <div className="flex min-w-0 items-center gap-1"><span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-slate-100 text-xs font-semibold text-slate-500">{peerName.slice(0,1)}</span><div className="min-w-0"><strong className="block truncate text-[11px]">{peerName}</strong><div className="text-[10px] text-slate-400">{form}</div></div></div>
        </div>
        <div className="flex items-center justify-between text-[11px] text-slate-600"><span>交换形式</span><b className="font-semibold text-slate-900">{form}</b></div>
        <div className="flex items-center justify-between text-[11px] text-slate-600"><span>我这一侧</span><b className="font-semibold text-slate-900">{form==='蛋换代孵'?'家园上窝':'交出现蛋'}</b></div>
        <div className="flex items-center justify-between text-[11px] text-slate-600"><span>对方确认后</span><b className="font-semibold text-slate-900">进入巡查</b></div>
        <Button busy={api.busy} onClick={() => propose(confirming.back, confirming.returnDemandId)}>确认发起</Button>
        {error ? <p role="alert" className="text-xs text-rose-600">{error}</p> : null}
      </div></ModalSurface>;
    })() : null}
    {editor ? <EggDemandEditor demand={editor} species={species} busy={api.busy} onClose={() => setEditor(null)} onSave={async drafts => { await act({type:'edit',demand:drafts[0]}); setEditor(null); }} /> : null}
    {withdraw && demand ? <ModalSurface open title="撤回需求" onClose={() => setWithdraw(false)} footer={<Button variant="danger" busy={api.busy} onClick={() => run({type:'withdraw',id:demand.id}, () => {setWithdraw(false);setDetailId(null);})}>确认撤回</Button>}><p className="p-3 text-sm">撤回{name(demand.eggGameId)}需求？</p>{error ? <p role="alert" className="px-3 text-xs text-rose-600">{error}</p> : null}</ModalSurface> : null}
  </div>;
}
