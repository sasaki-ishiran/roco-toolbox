import { isDemandBody, isDemandVoice, type DemandBody, type DemandVoice } from './collectionGroups';
import { canCirculateEgg, type EggParentInfo, type EggParentsInfo } from './eggMatching';
import { averageVoice, voiceLabelOf } from './eggLabels';
import type { EggWorkflowState, WorkflowEgg } from './eggWorkflow';
import type { BirthRecord } from './birthLog';

/**
 * 父母 → 子代结论（性格 / 体型 / 声音 / 窝型 / 串窝）。
 *
 * 口径见 `docs/方案/生蛋记录-取蛋时间-待标注候选-v4-2026-12-06.md` §4/§9/§10：
 * - 父母结论一致才落值，冲突不猜；
 * - 多亲本（1 母 + 2 父以上）任一项冲突 = 串窝；
 * - 单亲本不一致只是「标不全」，不标串窝；
 * - 多亲本 + 窝型不一致（绿窝 + 普窝）→ 子代记普窝；单亲本绿窝保持绿窝。
 */
export interface ParentConclusion {
  nature: string;
  body: DemandBody | 'unknown';
  voice: DemandVoice | 'unknown';
  /** 声音推算不出来时给出可读原因，详情页直接展示。 */
  voiceReason?: 'no-parents' | 'no-voice-data' | 'voice-mismatch';
  greenNest?: boolean;
  chuanwo: boolean;
}

const allParentsOf = (parents: EggParentsInfo | undefined): EggParentInfo[] =>
  [parents?.mother, ...(parents?.fathers ?? [])].filter((parent): parent is EggParentInfo => !!parent);

/** 已知值（去掉空串与「判不了」的 unknown）；冲突判定只看已知值。 */
const knownValues = (values: readonly string[]): string[] =>
  [...new Set(values.filter(value => !!value && value !== 'unknown'))];

function nestFlagOf(parent: EggParentInfo): boolean | undefined {
  if (parent.academy === true || parent.nestName === '学院小窝') return true;
  if (parent.academy === false || parent.nestName === '普通小窝') return false;
  return undefined;
}

/** 多亲本且性格 / 体型 / 声音任一项结论冲突。单父本一律不标。 */
export function chuanwoOfParents(parents: EggParentsInfo | undefined): boolean {
  const fathers = parents?.fathers ?? [];
  if (fathers.length < 2) return false;
  const all = allParentsOf(parents);
  return knownValues(all.map(parent => parent.nature)).length > 1 ||
    knownValues(all.map(parent => parent.body)).length > 1 ||
    knownValues(all.map(parent => parent.voice)).length > 1;
}

/**
 * 子代窝型（绿窝 = 学院小窝）。
 *
 * 多亲本窝型不一致时不允许标绿窝（不知道哪个父本是生父），降级为普窝；
 * 单亲本只要有一只来自学院小窝就算绿窝。亲本没带窝信息 → 判不了，返回 undefined。
 */
export function greenNestOfParents(parents: EggParentsInfo | undefined): boolean | undefined {
  const parents_ = allParentsOf(parents);
  const flags = parents_.map(nestFlagOf).filter((flag): flag is boolean => flag !== undefined);
  if (flags.length === 0) return undefined;
  const academy = flags.filter(Boolean).length;
  if (academy === 0) return false;
  // 多亲本：只要有一只来自学院小窝、又不是所有亲本都在学院小窝 → 窝型不一致，降级为普窝。
  // 学院小窝一个家园只有一个，所以多亲本里出现学院 + 其它（含窝信息缺失）就是混窝。
  if ((parents?.fathers?.length ?? 0) >= 2 && academy < parents_.length) return false;
  return true;
}

/** 父母 → 子代推算值；拿不到 / 不一致的不写。 */
export function inferLabelsFromParents(parents: EggParentsInfo | undefined): ParentConclusion {
  const mother = parents?.mother;
  const fathers = parents?.fathers ?? [];
  const all = allParentsOf(parents);

  const academyNatures = [...new Set(all.filter(parent => nestFlagOf(parent) === true && !!parent.nature)
    .map(parent => parent.nature))];
  let nature = '';
  if (academyNatures.length === 1) nature = academyNatures[0];
  else if (mother?.nature && fathers.length > 0 && fathers.every(father => father.nature === mother.nature)) {
    nature = mother.nature;
  }

  const motherBody = mother && isDemandBody(mother.body) && mother.body !== '' ? mother.body : undefined;
  const fatherBodies = fathers.map(father => isDemandBody(father.body) && father.body !== '' ? father.body : undefined);
  const body: DemandBody | 'unknown' = motherBody && fatherBodies.length > 0 &&
    fatherBodies.every(value => value === motherBody) ? motherBody : 'unknown';

  let voice: DemandVoice | 'unknown' = 'unknown';
  let voiceReason: ParentConclusion['voiceReason'];
  const motherDb = mother?.voiceDb;
  const fatherDbs = fathers.map(father => father.voiceDb);
  if (!all.length) {
    voiceReason = 'no-parents';
  } else if (mother && typeof motherDb === 'number' && fathers.length > 0 &&
    fatherDbs.every((db): db is number => typeof db === 'number')) {
    const labels = new Set(fatherDbs.map(db => voiceLabelOf(averageVoice(db, motherDb))));
    if (labels.size === 1) voice = [...labels][0] as DemandVoice | 'unknown';
    else voiceReason = 'voice-mismatch';
  } else {
    // 拿不到分贝（迁移前旧记录 / 抓包）时退回档位字符串：父母档位一致才落值。
    const labels = knownValues(all.map(parent => parent.voice));
    if (all.length > 0 && labels.length === 1 && all.every(parent => isDemandVoice(parent.voice))) {
      voice = labels[0] as DemandVoice;
    } else {
      const hasAnyVoiceData = all.some(parent =>
        typeof parent.voiceDb === 'number' || (!!parent.voice && parent.voice !== 'unknown'));
      voiceReason = hasAnyVoiceData ? 'voice-mismatch' : 'no-voice-data';
    }
  }

  return {
    nature,
    body,
    voice,
    ...(voiceReason ? { voiceReason } : {}),
    greenNest: greenNestOfParents(parents),
    chuanwo: chuanwoOfParents(parents),
  };
}

/**
 * 父母组合结论签名：父母个体 + 推算结论，用来判断「候选是否唯一」。
 *
 * 声音不参与候选过滤（AC-C6）：蛋本身没有声音数据，声音只在真正标注时按父母分贝算；
 * 声音冲突已经体现在 `chuanwo` 上。
 */
function conclusionKey(record: BirthRecord): string {
  const parents = record.parents;
  const inferred = inferLabelsFromParents(parents);
  return JSON.stringify([
    parents.mother?.id ?? '',
    ...(parents.fathers ?? []).map(father => father.id).sort(),
    inferred.nature,
    inferred.body,
    inferred.chuanwo,
    inferred.greenNest ?? 'unknown',
  ]);
}

function eligibleEggs(state: EggWorkflowState, accountId: string, gameAccountKey: string): WorkflowEgg[] {
  return state.eggs.filter(egg => egg.accountId === accountId && egg.gameAccountKey === gameAccountKey &&
    // 2026-12-26 用户口径：只有家园来源明确的自产蛋参与自动标注（不分 kind，自产异色/特殊蛋不因 kind 被排除）。
    egg.provenance === 'self-bred' &&
    egg.incubating !== true &&
    (egg.location ?? 'bag') === 'bag' &&
    egg.labelSource !== 'manual' && egg.labelSource !== 'system' &&
    egg.chuanwo !== true);
}

/** 本角色本物种里「已取走且还没标给任何蛋」的生蛋记录。 */
function labelCandidates(state: EggWorkflowState, accountId: string, gameAccountKey: string, eggGameId: number): BirthRecord[] {
  return (state.birthLog ?? []).filter(record => record.accountId === accountId &&
    record.gameAccountKey === gameAccountKey && record.eggGameId === eggGameId &&
    record.takenAt !== undefined && record.matchedEggId === undefined);
}

export interface AutoLabelResult {
  state: EggWorkflowState;
  /** 本次自动标注的蛋数。 */
  labeled: number;
  /** 候选不唯一、需要用户精确标注的蛋数。 */
  pending: number;
  /** 本次打上串窝标记的蛋数。 */
  chuanwo: number;
}

/**
 * 旧规则误标活动/礼包蛋的识别（2026-12-26 用户确认口径）。
 *
 * 只认礼包活动蛋（`kind==='special' && specialCategory==='activity'`）、非 self-bred，
 * 且带旧规则自动写入痕迹（`labelSource==='system'`）；旧规则记录耗尽后多余蛋没有
 * `birthRecordId` 也按同口径自愈（2026-12-27 RV-163）。
 * 异色蛋 / 自产蛋 / 所有 self-bred 蛋一律不算，避免把真实家园孵出的异色蛋误清。
 */
export const isAutoMislabeledActivityEgg = (egg: WorkflowEgg): boolean =>
  egg.kind === 'special' && egg.specialCategory === 'activity' &&
  egg.provenance !== 'self-bred' && egg.labelSource === 'system';

/**
 * 旧规则误标活动/礼包蛋的自愈：清掉自动写入的推断值与标注来源，并释放它占用的生蛋记录。
 *
 * 只处理 `isAutoMislabeledActivityEgg` 的蛋；无命中时返回原 state（幂等）。
 * 读取/展示层与 `autoLabelEggs` 共用这一份同口径逻辑。
 */
export function healAutoLabeledActivityEggs(state: EggWorkflowState): EggWorkflowState {
  const healedRecordIds = new Map<string, string>(); // birthRecordId -> eggId
  let changed = false;
  const eggs = state.eggs.map(egg => {
    if (!isAutoMislabeledActivityEgg(egg)) return egg;
    changed = true;
    if (egg.birthRecordId) healedRecordIds.set(egg.birthRecordId, egg.id);
    const next: WorkflowEgg = {
      ...egg,
      nature: '',
      body: 'unknown',
      voice: 'unknown',
      labelSource: 'unknown',
      confidence: 'unknown',
    };
    delete next.parents;
    delete next.birthRecordId;
    delete next.chuanwo;
    delete next.greenNest;
    return next;
  });
  if (!changed) return state;
  const birthLog = state.birthLog?.map(record => {
    const eggId = healedRecordIds.get(record.id);
    if (!eggId || record.matchedEggId !== eggId) return record;
    const next = { ...record };
    delete next.matchedEggId;
    return next;
  });
  return {
    ...state,
    eggs,
    ...(birthLog && birthLog.some((record, index) => record !== state.birthLog?.[index]) ? { birthLog } : {}),
  };
}

/**
 * 自动标注：按生蛋记录匹配背包蛋。
 *
 * 2026-12-26 用户确认口径：只给 `provenance==='self-bred'`（家园来源明确）的蛋自动标注，不分 kind；
 * external / unknown（含活动/礼包蛋与来源不明背包蛋）不标、不占生蛋记录。
 * 运行前先自愈旧规则误标的活动/礼包蛋（清自动字段并释放出生蛋记录）。
 *
 * 同一物种的候选记录结论完全一致（或只有一条）→ 本批未标注蛋全部标注；
 * 候选父母不同 → 留空进待标注；多亲本冲突 → 打串窝标记、不标值。
 * 命中多条记录时用「最近未匹配」的一条回写；手动标注的蛋永不覆盖。
 */
export function autoLabelEggs(state: EggWorkflowState, accountId: string, gameAccountKey: string): AutoLabelResult {
  const base = healAutoLabeledActivityEggs(state);
  // 2026-12-12：自产且带亲本的蛋已有确定结论，不再被自动标注改写（特殊蛋本来就不上架）。
  const eggs = eligibleEggs(base, accountId, gameAccountKey)
    .filter(egg => !(egg.provenance === 'self-bred' && !!egg.parents?.mother));
  if (!eggs.length) return { state: base, labeled: 0, pending: 0, chuanwo: 0 };

  const bySpecies = new Map<number, WorkflowEgg[]>();
  for (const egg of eggs) bySpecies.set(egg.eggGameId, [...(bySpecies.get(egg.eggGameId) ?? []), egg]);

  const nextEggs = new Map<string, WorkflowEgg>();
  const nextLog = new Map<string, BirthRecord>();
  let labeled = 0;
  let pending = 0;
  let chuanwo = 0;

  for (const [eggGameId, batch] of bySpecies) {
    const candidates = labelCandidates(base, accountId, gameAccountKey, eggGameId);
    if (!candidates.length) continue;
    const distinct = new Map<string, BirthRecord[]>();
    for (const record of candidates) {
      const key = conclusionKey(record);
      distinct.set(key, [...(distinct.get(key) ?? []), record]);
    }
    if (distinct.size !== 1) {
      pending += batch.length;
      continue;
    }
    const records = [...distinct.values()][0];
    const inferred = inferLabelsFromParents(records[0].parents);
    if (inferred.chuanwo) {
      for (const egg of batch) {
        nextEggs.set(egg.id, { ...egg, chuanwo: true });
        chuanwo += 1;
      }
      continue;
    }
    const hasValue = !!inferred.nature || inferred.body !== 'unknown' || inferred.voice !== 'unknown';
    if (!hasValue) {
      pending += batch.length;
      continue;
    }
    // 「命中多条用最近未匹配的一条」：最近发现的记录先认领。
    const unmatched = [...records].sort((a, b) => b.firstSeenAt - a.firstSeenAt);
    for (const egg of batch) {
      const record = unmatched.shift();
      // 满体重 / 零体重是蛋自身已知的极端体型档，父母推断出的普通档（大块头 / 小不点）不得覆盖。
      const extremeBody = egg.body === '满体重' || egg.body === '零体重';
      const next: WorkflowEgg = {
        ...egg,
        ...(inferred.nature ? { nature: inferred.nature } : {}),
        ...(inferred.body !== 'unknown' && !extremeBody ? { body: inferred.body } : {}),
        ...(inferred.voice !== 'unknown' ? { voice: inferred.voice } : {}),
        ...(inferred.greenNest !== undefined ? { greenNest: inferred.greenNest } : {}),
        parents: record?.parents ?? egg.parents,
        labelSource: 'system',
        confidence: 'system',
      };
      if (record) {
        next.birthRecordId = record.id;
        nextLog.set(record.id, { ...record, matchedEggId: egg.id });
      }
      nextEggs.set(egg.id, next);
      labeled += 1;
    }
  }

  if (labeled === 0 && chuanwo === 0) return { state: base, labeled, pending, chuanwo };
  const eggsOut = base.eggs.map(egg => nextEggs.get(egg.id) ?? egg);
  const birthLog = base.birthLog?.map(record => nextLog.get(record.id) ?? record);
  return {
    state: { ...base, eggs: eggsOut, ...(birthLog ? { birthLog } : {}) },
    labeled,
    pending,
    chuanwo,
  };
}

/**
 * 一颗蛋的标注是否「完整」（2026-12-18 统一口径）：
 * 已标注（手动 / 系统）+ 双奖牌（体型/声音）+ 父母齐全。
 * 与可上架门槛对齐（`eggTradability` / `listBlockedReason`）；性格不参与该门槛。
 */
export const isEggFullyAnnotated = (egg: WorkflowEgg): boolean =>
  (egg.labelSource === 'manual' || egg.labelSource === 'system') &&
  isDemandBody(egg.body) && egg.body !== '' &&
  isDemandVoice(egg.voice) && egg.voice !== '' &&
  !!egg.parents?.mother;

/**
 * 是否处于「真缺标注」状态（2026-12-18 统一口径，与 `eggTradability === 'labelable'` 同判定）：
 * - 不在待标注：特殊 / 异色 / 串窝 / 不可流通 / 不在背包 / 已上架 / 已完整标注；
 * - 在待标注：未标注、缺奖牌、缺父母、系统标注但不完整等。
 */
export function isEggLabelable(egg: WorkflowEgg): boolean {
  if (egg.incubating === true || egg.listed === true) return false;
  if (egg.kind === 'shiny' || egg.kind === 'special' || egg.chuanwo === true) return false;
  if (!canCirculateEgg(egg) || (egg.location ?? 'bag') !== 'bag') return false;
  return !isEggFullyAnnotated(egg);
}

/**
 * 不需要用户标注的蛋（2026-12-18 改）：
 * - 特殊蛋（`kind === 'special'`）：不可交易，标了也没用；
 * - 自产 + 有父母 + 已完整标注（trusted + 双奖牌 + 父母）：完整系统标注已可直接上架。
 * 自产带父母但缺奖牌 / 缺值 / 系统值不全的仍要进待标注让用户补；
 * 自产但无父母 / 未标注的同样进待标注。
 */
export const needsNoPendingLabel = (egg: WorkflowEgg): boolean =>
  egg.incubating === true || egg.kind === 'special'
  || (egg.provenance === 'self-bred' && isEggFullyAnnotated(egg));

/**
 * 待标注清单（2026-12-18 统一口径）：与卡面 `eggTradability === 'labelable'`、
 * 待标注页签 `pendingEggsOf` 用同一最终判定。
 * 不再按「候选是否唯一」另算：`autoLabelEggs` 跑完后仍剩 unknown（候选不唯一 /
 * 推算不出 / 没记录）就是 labelable；系统标注但不完整（缺奖牌 / 缺父母 / 无父母）也是 labelable。
 * 保留 stock 过滤：孵化中的蛋不在待标注；已上架的不待标注；串窝/特殊/异色/不可流通不待标注。
 */
export function pendingLabelEggIds(state: EggWorkflowState, accountId: string, gameAccountKey: string): string[] {
  return state.eggs
    .filter(egg => egg.accountId === accountId && egg.gameAccountKey === gameAccountKey)
    .filter(egg => egg.incubating !== true && !needsNoPendingLabel(egg) && isEggLabelable(egg))
    .map(egg => egg.id);
}

export interface ManualLabelInput {
  nature: string;
  body: DemandBody;
  voice: DemandVoice;
  parents?: EggParentsInfo;
  greenNest?: boolean;
}

/**
 * 用户手动标注（可改；串窝蛋也允许标）。
 *
 * 串窝标记一旦打上就保留（用户 2026-12-06 定稿）；带父母时窝型按绿窝降级规则重算。
 */
export function labelEggManually(
  state: EggWorkflowState,
  accountId: string,
  eggId: string,
  input: ManualLabelInput,
): EggWorkflowState {
  const target = state.eggs.find(egg => egg.accountId === accountId && egg.id === eggId);
  if (!target) throw new Error('蛋不存在或不属于当前账号');
  const parents = input.parents ?? target.parents;
  const chuanwo = target.chuanwo === true || (input.parents ? chuanwoOfParents(input.parents) : false);
  const greenNest = input.parents
    ? greenNestOfParents(input.parents)
    : input.greenNest ?? target.greenNest;
  return {
    ...state,
    eggs: state.eggs.map(egg => egg.id !== target.id ? egg : {
      ...egg,
      nature: input.nature,
      body: input.body,
      voice: input.voice,
      ...(greenNest === undefined ? {} : { greenNest }),
      ...(parents ? { parents } : {}),
      labelSource: 'manual' as const,
      confidence: 'manual' as const,
      ...(chuanwo ? { chuanwo: true } : {}),
    }),
  };
}

export interface BatchLabelInput {
  eggGameId: number;
  nature: string;
  body: DemandBody;
  voice: DemandVoice;
}

export interface BatchLabelScope {
  editable: string[];
  skipped: { labeled: number; pending: number };
}

/** 角色筛选：新调用方传数组（多选）；旧的单字符串调用也兼容（2026-12-08）。 */
export type GameAccountKeys = readonly string[] | string;

const keysOf = (keys: GameAccountKeys): readonly string[] =>
  typeof keys === 'string' ? [keys] : keys;

/**
 * 批量标注的作用域（2026-12-06 方案 A）：选中角色 + 同物种，
 * 只改「未标注 / 系统标注」，跳过手动标注与待标注清单里的蛋，绿窝不批量写。
 * 多个角色时逐角色算完合并（2026-12-08 多选口径）。
 */
export function batchLabelScope(
  state: EggWorkflowState,
  accountId: string,
  gameAccountKeys: GameAccountKeys,
  eggGameId: number,
): BatchLabelScope {
  const editable: string[] = [];
  const skipped = { labeled: 0, pending: 0 };
  for (const gameAccountKey of keysOf(gameAccountKeys)) {
    const scope = batchLabelScopeOfRole(state, accountId, gameAccountKey, eggGameId);
    editable.push(...scope.editable);
    skipped.labeled += scope.skipped.labeled;
    skipped.pending += scope.skipped.pending;
  }
  return { editable, skipped };
}

function batchLabelScopeOfRole(
  state: EggWorkflowState,
  accountId: string,
  gameAccountKey: string,
  eggGameId: number,
): BatchLabelScope {
  const pending = new Set(pendingLabelEggIds(state, accountId, gameAccountKey));
  const editable: string[] = [];
  let labeled = 0;
  let pendingCount = 0;
  for (const egg of state.eggs) {
    if (egg.accountId !== accountId || egg.gameAccountKey !== gameAccountKey || egg.eggGameId !== eggGameId) continue;
    // 孵化装置里的蛋不进入批量标注作用域（RV-125：不写值、不计跳过）。
    if (egg.incubating === true) continue;
    if (egg.labelSource === 'manual') {
      labeled += 1;
      continue;
    }
    if (pending.has(egg.id)) {
      pendingCount += 1;
      continue;
    }
    // 已上架的蛋标注只读（AC-F7）：批量标注不能改它。
    if (egg.listed === true) continue;
    if (!canCirculateEgg(egg)) continue;
    editable.push(egg.id);
  }
  return { editable, skipped: { labeled, pending: pendingCount } };
}

/** 批量标注：写入给定标注值，返回改动数与跳过原因（已标注 / 待标注）。 */
export function batchLabelEggs(
  state: EggWorkflowState,
  accountId: string,
  gameAccountKeys: GameAccountKeys,
  input: BatchLabelInput,
): { state: EggWorkflowState; changed: number; skipped: BatchLabelScope['skipped'] } {
  const scope = batchLabelScope(state, accountId, gameAccountKeys, input.eggGameId);
  if (!scope.editable.length) return { state, changed: 0, skipped: scope.skipped };
  const targets = new Set(scope.editable);
  return {
    state: {
      ...state,
      eggs: state.eggs.map(egg => !targets.has(egg.id) ? egg : {
        ...egg,
        nature: input.nature,
        body: input.body,
        voice: input.voice,
        labelSource: 'manual' as const,
        confidence: 'manual' as const,
      }),
    },
    changed: targets.size,
    skipped: scope.skipped,
  };
}
