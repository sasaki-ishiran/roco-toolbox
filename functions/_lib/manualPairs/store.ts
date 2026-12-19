/**
 * 待标注「手动指定父母」服务端存储层（2026-12-18，Q-122）。
 *
 * 口径（全部来自已拍板结论，见 docs/验收/待标注批量配对-验收用例-2026-12-13.md）：
 * - 一对父母 + N 颗蛋 → 每颗蛋一行 manual_pairs，归属 account_id（服务端账号，跨设备同步）；
 * - uid 是游戏账号 / 角色，候选池按「账号 + 角色」收口，别号精灵不能混进来（RV-50 / AC-B7）；
 * - 已上架 / 已下单 / 已完成的蛋不进绑定（Q-115 / AC-B9）；
 * - 同一颗蛋重复绑定不产生重复行：UNIQUE(account_id, egg_key) + INSERT OR IGNORE；
 * - 「推算不符」不强制拒绝：算出来放进响应的 mismatches，交前端列清单让用户确认（Q-121 / AC-B13）。
 *
 * 读写都只碰 manual_pairs 一张表；推算规则复用 src/shared/eggLabeling 的同一份实现。
 */
import {
  inferLabelsFromParents,
  type ParentConclusion,
} from '../../../src/shared/eggLabeling';
import type { EggParentInfo, EggParentsInfo } from '../../../src/shared/eggMatching';
import { LIST_BODY_MEDALS, LIST_VOICE_MEDALS } from '../../../src/shared/eggStore';
import { newId } from '../util';

export type ManualPairsErrorCode =
  | 'UNAUTHENTICATED'
  | 'INVALID_INPUT'
  | 'NOT_FOUND';

export class ManualPairsError extends Error {
  constructor(
    readonly code: ManualPairsErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ManualPairsError';
  }
}

export interface ManualPairParentInput {
  id: string;
  name?: string;
  /** 物种（游戏图鉴 id）；「物种随母方」用它做推算不符判定。 */
  gameId?: number;
  nature?: string;
  body?: string;
  voice?: string;
  voiceDb?: number | null;
  academy?: boolean;
  nestName?: string;
}

export interface ManualPairEggInput {
  /** 蛋的唯一标识，与 market_listings.egg_key 同一口径。 */
  eggKey: string;
  /** 蛋实际归属的服务端账号；与登录账号不符 = 别号精灵，跳过。 */
  accountId?: string;
  /** 蛋实际归属的游戏角色；与本次 uid 不符 = 别号精灵，跳过。 */
  uid?: string;
  gameAccountKey?: string;
  /** 蛋的物种；与母本物种不符 = 推算不符。 */
  eggGameId?: number;
  nature?: string;
  body?: string;
  voice?: string;
  /** 本地「已挂出」标记，true = 已上架（Q-115 排除）。 */
  listed?: boolean;
  /** 蛋仓状态：reserved = 已下单，transferred = 已完成（Q-115 排除）。 */
  status?: string;
  /** 集市挂单状态：active = 已上架，ordered = 已下单，sold / completed = 已完成（Q-115 排除）。 */
  listingStatus?: string;
}

export interface ManualPairView {
  id: string;
  accountId: string;
  uid: string;
  eggKey: string;
  motherId: string;
  fatherId: string;
  createdAt: number;
  updatedAt: number;
}

interface ManualPairRow {
  id: string;
  account_id: string;
  uid: string;
  egg_key: string;
  mother_id: string;
  father_id: string;
  created_at: number;
  updated_at: number;
}

export interface SkippedEntry {
  eggKey: string;
  /** foreign: 'account' | 'role'；ineligible: 'listed' | 'ordered' | 'completed'。 */
  reason: string;
}

export interface BindSkipped {
  foreign: SkippedEntry[];
  ineligible: SkippedEntry[];
  /** 已绑定过的 egg_key（幂等命中）。 */
  duplicate: string[];
}

export interface MismatchEntry {
  eggKey: string;
  /** 'species' | 'nature' | 'body' | 'voice'，可多项。 */
  reasons: string[];
}

export interface BindManualPairsInput {
  accountId: string;
  /** 游戏账号 / 角色，规范形式 uid:<正整数>。 */
  uid: string;
  mother: ManualPairParentInput;
  father: ManualPairParentInput;
  eggs: ManualPairEggInput[];
  /**
   * true = 只算提醒不写库（提交前列出 N 颗不符让用户确认）。
   * 正常提交保持 false：仍写库并把 mismatches 放进响应，服务端不强制拒绝。
   */
  preview?: boolean;
  now?: number;
}

export interface BindManualPairsResult {
  /** 通过账号 / 角色 / 资格过滤的蛋数（含已绑定过的）。 */
  bound: number;
  /** 真正新增的行数。 */
  inserted: number;
  mismatches: MismatchEntry[];
  skipped: BindSkipped;
  /** 绑定后本账号（可限定角色）的全部手动配对，供前端跨设备对账。 */
  pairs: ManualPairView[];
}

const SELECT_COLUMNS =
  'id, account_id, uid, egg_key, mother_id, father_id, created_at, updated_at';

const toView = (row: ManualPairRow): ManualPairView => ({
  id: row.id,
  accountId: row.account_id,
  uid: row.uid,
  eggKey: row.egg_key,
  motherId: row.mother_id,
  fatherId: row.father_id,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const requireText = (value: unknown, field: string, maxLength = 256): string => {
  if (typeof value !== 'string' || !value.trim() || value.length > maxLength) {
    throw new ManualPairsError('INVALID_INPUT', `${field} 无效`);
  }
  return value.trim();
};

/** 跨设备查询：只按登录账号过滤；给了 uid 时再收口到本角色，别号精灵不返回。 */
export async function listManualPairs(
  db: D1Database,
  accountId: string,
  uid?: string,
): Promise<ManualPairView[]> {
  const statement = uid
    ? db
        .prepare(
          `SELECT ${SELECT_COLUMNS} FROM manual_pairs
            WHERE account_id = ? AND uid = ?
            ORDER BY created_at DESC, id DESC`,
        )
        .bind(accountId, uid)
    : db
        .prepare(
          `SELECT ${SELECT_COLUMNS} FROM manual_pairs
            WHERE account_id = ?
            ORDER BY created_at DESC, id DESC`,
        )
        .bind(accountId);
  const { results } = await statement.all<ManualPairRow>();
  return results.map(toView);
}

/** 已上架 / 已下单 / 已完成：本地 listed / status 与集市 listingStatus 两条路都判。 */
export function ineligibleReason(egg: ManualPairEggInput): string | null {
  if (egg.listed === true) return 'listed';
  if (egg.listingStatus === 'active') return 'listed';
  if (egg.listingStatus === 'ordered' || egg.status === 'reserved') return 'ordered';
  if (
    egg.listingStatus === 'sold' ||
    egg.listingStatus === 'completed' ||
    egg.status === 'transferred'
  ) {
    return 'completed';
  }
  return null;
}

const toParentInfo = (parent: ManualPairParentInput): EggParentInfo => ({
  id: parent.id,
  gameId: typeof parent.gameId === 'number' ? parent.gameId : 0,
  name: parent.name ?? '',
  nature: parent.nature ?? '',
  body: parent.body ?? '',
  voice: parent.voice ?? '',
  ...(typeof parent.voiceDb === 'number' ? { voiceDb: parent.voiceDb } : {}),
  ...(typeof parent.academy === 'boolean' ? { academy: parent.academy } : {}),
  ...(parent.nestName ? { nestName: parent.nestName } : {}),
});

/**
 * 推算不符：物种随母方（原型里的「名字 != 母本」是真规则的简化），
 * 外加父母推算出的性格 / 体型 / 声音与蛋上已知值的冲突。
 * 只返回原因码，不决定拒绝与否——那是响应提醒，由前端确认。
 */
export function mismatchReasons(
  mother: ManualPairParentInput,
  father: ManualPairParentInput,
  egg: ManualPairEggInput,
): string[] {
  const reasons: string[] = [];
  const parents: EggParentsInfo = {
    mother: toParentInfo(mother),
    fathers: [toParentInfo(father)],
  };
  const inferred: ParentConclusion = inferLabelsFromParents(parents);

  if (
    Number.isSafeInteger(mother.gameId) && (mother.gameId as number) > 0 &&
    Number.isSafeInteger(egg.eggGameId) && (egg.eggGameId as number) > 0 &&
    egg.eggGameId !== mother.gameId
  ) {
    reasons.push('species');
  }
  if (inferred.nature && egg.nature && egg.nature !== inferred.nature) reasons.push('nature');
  if (
    inferred.body !== 'unknown' &&
    egg.body && LIST_BODY_MEDALS.includes(egg.body) &&
    egg.body !== inferred.body
  ) {
    reasons.push('body');
  }
  if (
    inferred.voice !== 'unknown' &&
    egg.voice && LIST_VOICE_MEDALS.includes(egg.voice) &&
    egg.voice !== inferred.voice
  ) {
    reasons.push('voice');
  }
  return reasons;
}

/** 批量绑定：一对父母 + N 颗蛋。filters → preview/写入 → 返回提醒与对账数据。 */
export async function bindManualPairs(
  db: D1Database,
  input: BindManualPairsInput,
): Promise<BindManualPairsResult> {
  const now = input.now ?? Date.now();
  const accountId = requireText(input.accountId, 'accountId', 128);
  const uid = requireText(input.uid, 'uid', 128);
  const motherId = requireText(input.mother?.id, 'mother.id', 128);
  const fatherId = requireText(input.father?.id, 'father.id', 128);
  if (!Array.isArray(input.eggs) || input.eggs.length === 0 || input.eggs.length > 100) {
    throw new ManualPairsError('INVALID_INPUT', '一次要绑定 1~100 颗蛋');
  }
  const mother = { ...input.mother, id: motherId };
  const father = { ...input.father, id: fatherId };

  const foreign: SkippedEntry[] = [];
  const ineligible: SkippedEntry[] = [];
  const eligible: ManualPairEggInput[] = [];
  const seen = new Set<string>();
  for (const raw of input.eggs) {
    const item = (raw ?? {}) as Partial<ManualPairEggInput>;
    const eggKey = requireText(item.eggKey, 'eggKey');
    if (seen.has(eggKey)) continue; // 同一次请求里重复给的蛋按一条处理
    seen.add(eggKey);
    const egg: ManualPairEggInput = { ...item, eggKey };

    const eggAccount = item.accountId;
    const eggRole = item.gameAccountKey ?? item.uid;
    if (eggAccount && eggAccount !== accountId) {
      foreign.push({ eggKey, reason: 'account' });
      continue;
    }
    if (eggRole && eggRole !== uid) {
      foreign.push({ eggKey, reason: 'role' });
      continue;
    }
    const reason = ineligibleReason(egg);
    if (reason) {
      ineligible.push({ eggKey, reason });
      continue;
    }
    eligible.push(egg);
  }

  const mismatches: MismatchEntry[] = [];
  for (const egg of eligible) {
    const reasons = mismatchReasons(mother, father, egg);
    if (reasons.length) mismatches.push({ eggKey: egg.eggKey, reasons });
  }

  const duplicate: string[] = [];
  let inserted = 0;
  if (input.preview === true) {
    const existing = await db
      .prepare('SELECT egg_key FROM manual_pairs WHERE account_id = ?')
      .bind(accountId)
      .all<{ egg_key: string }>();
    const existingKeys = new Set(existing.results.map((row) => row.egg_key));
    for (const egg of eligible) if (existingKeys.has(egg.eggKey)) duplicate.push(egg.eggKey);
  } else if (eligible.length) {
    // 一个 batch = 一个事务；INSERT OR IGNORE 让重复绑定静默命中唯一索引，不产生重复行。
    const results = await db.batch(
      eligible.map((egg) =>
        db
          .prepare(
            `INSERT OR IGNORE INTO manual_pairs
               (id, account_id, uid, egg_key, mother_id, father_id, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(newId(), accountId, uid, egg.eggKey, motherId, fatherId, now, now),
      ),
    );
    results.forEach((result, index) => {
      if ((result.meta.changes ?? 0) > 0) inserted += 1;
      else duplicate.push(eligible[index].eggKey);
    });
  }

  return {
    bound: eligible.length,
    inserted,
    mismatches,
    skipped: { foreign, ineligible, duplicate },
    pairs: await listManualPairs(db, accountId, uid),
  };
}
