/**
 * 精灵赐福 · 云端清单（2026-12-28）
 *
 * 规则（用户口径）：
 * - 异色精灵可赐福异色蛋，一次 3 个祝福项坠；普通精灵只能赐福普通蛋，一次 1 个，不能赐福异色蛋；
 * - 赐福复制：性格、三维（个体资质种类）、特长；
 * - 传说精灵、通行证精灵不能赐福（客户端自动剔除 + 服务端拒绝写入）；
 * - 可赐福精灵只由发布者手动发出，未发布不可见；发布后所有登录用户互相可见；
 * - 抓包分辨不出性格是否用道具改过：发布者手动改性格后落 `nature_by_item=1`（「使用道具修改」）。
 *
 * 路由：
 *   GET    /api/blessings        云端清单列表（登录可选；带登录时返回 mine）
 *   POST   /api/blessings        发布可赐福精灵（需登录，批量 1..20）
 *   PATCH  /api/blessings/:id    手动改性格并标注「使用道具修改」（仅发布者）
 *   DELETE /api/blessings/:id    下架（仅发布者）
 */
import {
  extractGameUid,
  loadCachedOnlineStatuses,
  type CachedOnlineStatusSummary,
} from './onlineStatus';
import { evaluateAndGrantRewards } from './pointsRewards';
import { authenticate, clientIp, fail, json, newId, rateLimit, readJson, type Env } from './util';

export interface BlessingBonus {
  name: string;
  value: number;
}

export interface BlessingItem {
  id: string;
  ownerId: string;
  ownerName: string;
  petKey: string;
  gameAccount: string;
  /** 可选：发布者对应游戏账号的数字 UID（用于按需付费查在线；未关联时为 null）。 */
  gameUid?: string | null;
  /** 可选：发布者游戏 UID 上次被查到的在线状态缓存（零上游调用、仅读缓存）。 */
  lastOnlineStatus?: CachedOnlineStatusSummary | null;
  speciesId: number;
  speciesName: string;
  isShiny: boolean;
  nature: string;
  natureByItem: boolean;
  speciality: string;
  specialityId: number | null;
  bonuses: BlessingBonus[];
  note: string;
  createdAt: number;
  updatedAt: number;
  mine: boolean;
}

/** 30 种性格（与前端 catalog 的 natureNamesById 一致）。 */
export const BLESSING_NATURES = new Set([
  '大胆', '固执', '调皮', '勇敢', '逞强', '稳重', '天真', '懒散', '悠闲', '坦率',
  '聪明', '专注', '偏执', '冷静', '理性', '警惕', '温顺', '害羞', '慎重', '焦虑',
  '胆小', '急躁', '开朗', '莽撞', '热情', '沉默', '忧郁', '平和', '粗心', '踏实',
]);

/**
 * 不能赐福的物种（不能生蛋的特殊精灵，共 60 个）。与前端 `src/domain/blessing.ts` 同一份名单，改动两边同步：
 * 判定来源：`data/pets.json` 里没有蛋重尺寸（`egg_size` 为空）的物种——传说挑战、通行证、迪莫、学院呱呱、阿布等典藏特殊精灵：
 * - 传说：诅咒狼灵/新月狼灵/银月狼王、小帕尔/帕尔萨斯/龙息帕尔、里奥/灵羽勇士/圣羽翼王、
 *   凡雀/紫翎鹰/凡鹰、加灵/加益、加尔/黑化加尔；
 * - 通行证：绒绒/小绒茧/绒仙子、犀角鸟/光纤兽/疾光千兽、小雪人/雪怪、爆焰仔/爆焰喷喷、
 *   咬咬小子/胡桃王子、足尖元件/离心舞者、热团团/焰米龙/圣凯布米龙、新月鹭/月辉鹭/月使鹭纳、
 *   地银链/地底银鳞/地绡银龙、沉金兽/龙头金/龙嵴金脉；
 * - 典藏/特殊：迪莫/圣光迪莫/圣草迪莫/圣火迪莫/圣水迪莫、学院呱呱、阿布/超能阿布、
 *   钨丝贝贝/辉光幕机/机幕方舟、睡铃雪影娃娃、果实立方人、小冥龙/冥古龙、琉璃君主/圣冠布鲁斯、涟漪白发路路。
 */
export const BLESSING_EXCLUDED_SPECIES: ReadonlySet<number> = new Set([
  // 迪莫系 / 学院呱呱 / 阿布系
  3004, 5025, 5026, 5027, 5028, 3620, 3168, 5068,
  // 传说链
  3180, 3181, 3182, 3230, 3231, 3232, 3233, 3392, 3393, 3394, 3395, 3396, 3397, 3761, 3762, 3763,
  // 通行证链
  3244, 3245, 3246, 3309, 3310, 3311, 3531, 3532, 3572, 3573, 3574, 3575, 3576, 3710, 3711, 3718, 3719,
  3764, 3765, 3766, 3799, 3800, 3801, 3802, 3803, 3804,
  // 其它不能生蛋的特殊/典藏精灵
  3733, 3734, 3735, 3746, 3796, 3797, 3798, 3831, 5066, 5067,
]);

const BONUS_NAMES = new Set(['生命', '物攻', '魔攻', '物防', '魔防', '速度']);
const MAX_ITEMS_PER_PUBLISH = 100;
const MAX_REVOKE_PER_REQUEST = 500;
const MAX_LIST = 500;
const MAX_SPECIES_NAME_LEN = 30;
const MAX_SPECIALITY_LEN = 12;
const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/g;
const INVALID_SPECIES_CHARS_RE = /[<>]/;
/** D1 单条语句最多 100 个绑定参数：IN (...) 分批查/删，每批 50 个键 */
const KEY_CHUNK = 50;

const chunked = <T,>(list: readonly T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
};

export type BlessingErrorCode =
  | 'UNAUTHENTICATED'
  | 'INVALID_INPUT'
  | 'SPECIES_NOT_BLESSABLE'
  | 'NOT_FOUND'
  | 'NOT_OWNER'
  | 'RATE_LIMITED';

export class BlessingError extends Error {
  constructor(readonly code: BlessingErrorCode, message: string) {
    super(message);
    this.name = 'BlessingError';
  }
}

interface BlessingRow {
  id: string;
  owner_id: string;
  owner_username?: string | null;
  pet_key: string;
  game_account: string;
  game_uid?: string | null;
  species_id: number;
  species_name: string;
  is_shiny: number;
  nature: string;
  nature_by_item: number;
  speciality: string;
  speciality_id: number | null;
  bonuses_json: string;
  note: string;
  created_at: number;
  updated_at: number;
}

const toItem = (
  row: BlessingRow,
  viewerId: string | null,
  onlineStatusByUid?: ReadonlyMap<string, CachedOnlineStatusSummary>,
): BlessingItem => {
  let bonuses: BlessingBonus[] = [];
  try {
    const parsed = JSON.parse(row.bonuses_json || '[]');
    if (Array.isArray(parsed)) {
      bonuses = parsed
        .filter((entry): entry is { name: string; value: number } => (
          entry && typeof entry.name === 'string' && typeof entry.value === 'number'
        ))
        .slice(0, 3)
        .map((entry) => ({ name: entry.name, value: entry.value }));
    }
  } catch {
    bonuses = [];
  }
  const uid = extractGameUid(row.game_uid) ?? extractGameUid(row.game_account);
  const lastOnlineStatus = uid && onlineStatusByUid ? onlineStatusByUid.get(uid) : undefined;
  return {
    id: row.id,
    ownerId: row.owner_id,
    ownerName: row.owner_username || '小布玩家',
    petKey: row.pet_key,
    gameAccount: row.game_account,
    ...(row.game_uid ? { gameUid: row.game_uid } : {}),
    ...(lastOnlineStatus ? { lastOnlineStatus } : {}),
    speciesId: row.species_id,
    speciesName: row.species_name,
    isShiny: row.is_shiny === 1,
    nature: row.nature,
    natureByItem: row.nature_by_item === 1,
    speciality: row.speciality,
    specialityId: row.speciality_id,
    bonuses,
    note: row.note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    mine: viewerId != null && row.owner_id === viewerId,
  };
};

const text = (value: unknown, max: number): string =>
  typeof value === 'string'
    ? value.replace(CONTROL_CHARS_RE, '').replace(/\s+/g, ' ').trim().slice(0, max)
    : '';

const strictText = (value: unknown): string =>
  typeof value === 'string'
    ? value.replace(CONTROL_CHARS_RE, '').replace(/\s+/g, ' ').trim()
    : '';

const readBonuses = (value: unknown): BlessingBonus[] => {
  if (!Array.isArray(value)) return [];
  const out: BlessingBonus[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue;
    const entry = raw as { name?: unknown; value?: unknown };
    if (typeof entry.name !== 'string' || !BONUS_NAMES.has(entry.name) || seen.has(entry.name)) continue;
    const num = Number(entry.value);
    if (!Number.isFinite(num)) continue;
    seen.add(entry.name);
    out.push({ name: entry.name, value: Math.max(0, Math.min(999, Math.round(num))) });
    if (out.length >= 3) break;
  }
  return out;
};

interface PublishInput {
  petKey: string;
  gameAccount: string;
  /** 可选：发布者对应游戏账号的数字 UID（用于按需付费查在线；未关联时为 null）。 */
  gameUid?: string | null;
  /** 可选：发布者游戏 UID 上次被查到的在线状态缓存（零上游调用、仅读缓存）。 */
  lastOnlineStatus?: CachedOnlineStatusSummary | null;
  speciesId: number;
  speciesName: string;
  isShiny: boolean;
  nature: string;
  natureByItem: boolean;
  speciality: string;
  specialityId: number | null;
  bonuses: BlessingBonus[];
  note: string;
}

const parsePublishItem = (raw: unknown): PublishInput => {
  if (!raw || typeof raw !== 'object') throw new BlessingError('INVALID_INPUT', '发布内容格式不正确');
  const input = raw as Record<string, unknown>;
  const petKey = text(input.petKey, 160);
  if (!petKey) throw new BlessingError('INVALID_INPUT', '缺少精灵标识 petKey');
  const speciesId = Number(input.speciesId);
  if (!Number.isInteger(speciesId) || speciesId <= 0 || speciesId > 9_999_999) {
    throw new BlessingError('INVALID_INPUT', '精灵物种编号不正确');
  }
  if (BLESSING_EXCLUDED_SPECIES.has(speciesId)) {
    throw new BlessingError('SPECIES_NOT_BLESSABLE', '传说精灵和通行证精灵不能赐福');
  }
  const speciesName = strictText(input.speciesName);
  if (!speciesName || speciesName.length > MAX_SPECIES_NAME_LEN || INVALID_SPECIES_CHARS_RE.test(speciesName)) {
    throw new BlessingError('INVALID_INPUT', `精灵名称需为 1–${MAX_SPECIES_NAME_LEN} 字且不含特殊符号`);
  }
  const nature = text(input.nature, 8);
  if (!BLESSING_NATURES.has(nature)) throw new BlessingError('INVALID_INPUT', '性格不在 30 种性格内');
  const isShiny = input.isShiny === true;
  const rawSpeciality = strictText(input.speciality);
  const speciality = rawSpeciality === '无' ? '' : rawSpeciality;
  if (!isShiny && !speciality) {
    throw new BlessingError('INVALID_INPUT', '普通精灵需带有合法特长才能发布（异色精灵无特长也可发布）');
  }
  if (speciality && (speciality.length > MAX_SPECIALITY_LEN || INVALID_SPECIES_CHARS_RE.test(speciality))) {
    throw new BlessingError('INVALID_INPUT', `特长需为 1–${MAX_SPECIALITY_LEN} 字且不含特殊符号`);
  }
  const specialityRaw = Number(input.specialityId);
  const specialityId = speciality && Number.isInteger(specialityRaw) && specialityRaw > 1 ? specialityRaw : null;
  return {
    petKey,
    gameAccount: text(input.gameAccount, 40),
    speciesId,
    speciesName,
    isShiny,
    nature,
    natureByItem: input.natureByItem === true,
    speciality,
    specialityId,
    bonuses: readBonuses(input.bonuses),
    note: text(input.note, 80),
  };
};

const STATUS: Record<BlessingErrorCode, number> = {
  UNAUTHENTICATED: 401,
  INVALID_INPUT: 400,
  SPECIES_NOT_BLESSABLE: 400,
  NOT_FOUND: 404,
  NOT_OWNER: 403,
  RATE_LIMITED: 429,
};

const ok = (origin: string | null, data: Record<string, unknown>): Response => {
  const response = json({ ok: true, ...data }, 200, origin);
  response.headers.set('Cache-Control', 'no-store');
  return response;
};

const errorResponse = (origin: string | null, error: unknown): Response => {
  if (error instanceof BlessingError) {
    const response = json({ ok: false, code: error.code, error: error.message }, STATUS[error.code] ?? 500, origin);
    response.headers.set('Cache-Control', 'no-store');
    return response;
  }
  console.error('blessings:', error);
  return fail('服务器出错了', 500, origin);
};

const segmentsOf = (request: Request): string[] =>
  new URL(request.url).pathname.split('/').filter(Boolean).slice(2);

const selectRows = async (
  env: Env,
  where: string,
  binds: unknown[],
  options?: { limit?: number; offset?: number },
): Promise<BlessingRow[]> => {
  const limitClause = options?.limit != null ? ' LIMIT ? OFFSET ?' : '';
  const allBinds = options?.limit != null
    ? [...binds, options.limit, options.offset ?? 0]
    : binds;
  const result = await env.DB.prepare(
    `SELECT b.*, a.username AS owner_username FROM blessings b
     LEFT JOIN accounts a ON a.id = b.owner_id
     WHERE ${where} ORDER BY b.created_at DESC, b.id DESC${limitClause}`,
  ).bind(...allBinds).all<BlessingRow>();
  const rows = result.results ?? [];
  await attachBlessingGameUids(env.DB, rows);
  return rows;
};

/** 补齐发布者对应的游戏数字 UID（仅从 account_resources 的 uid:<digits> 匹配；缺表静默跳过）。 */
async function attachBlessingGameUids(db: D1Database, rows: BlessingRow[]): Promise<void> {
  if (rows.length === 0) return;
  const ownerIds = [...new Set(rows.map((row) => row.owner_id).filter(Boolean))];
  if (ownerIds.length === 0) return;
  const byOwnerName = new Map<string, string>();
  const byOwnerUids = new Map<string, Set<string>>();
  try {
    for (const chunk of chunked(ownerIds, KEY_CHUNK)) {
      const placeholders = chunk.map(() => '?').join(', ');
      const res = await db
        .prepare(
          `SELECT owner_account_id, game_account_key, account_name
             FROM account_resources
            WHERE owner_account_id IN (${placeholders})
              AND game_account_key LIKE 'uid:%'`,
        )
        .bind(...chunk)
        .all<{ owner_account_id: string; game_account_key: string; account_name: string }>();
      for (const rec of res.results ?? []) {
        const uid = rec.game_account_key.slice(4).trim();
        if (!/^[1-9]\d{4,19}$/.test(uid)) continue;
        const name = (rec.account_name ?? '').trim();
        if (name && !byOwnerName.has(`${rec.owner_account_id}\0${name}`)) {
          byOwnerName.set(`${rec.owner_account_id}\0${name}`, uid);
        }
        let set = byOwnerUids.get(rec.owner_account_id);
        if (!set) {
          set = new Set();
          byOwnerUids.set(rec.owner_account_id, set);
        }
        set.add(uid);
      }
    }
  } catch {
    return;
  }
  for (const row of rows) {
    const exact = row.game_account ? byOwnerName.get(`${row.owner_id}\0${row.game_account}`) : undefined;
    if (exact) {
      row.game_uid = exact;
      continue;
    }
    const uids = byOwnerUids.get(row.owner_id);
    if (uids && uids.size === 1) {
      row.game_uid = [...uids][0];
    }
  }
}

const parseBoundedInt = (raw: string | null, fallback: number, min: number, max: number): number => {
  if (raw == null || raw.trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n)) return fallback;
  return Math.max(min, Math.min(max, n));
};

export async function handleBlessings(
  request: Request,
  env: Env,
  origin: string | null,
): Promise<Response> {
  try {
    const method = request.method.toUpperCase();
    const rest = segmentsOf(request);

    if (rest.length === 0 && method === 'GET') {
      const viewerId = await authenticate(request, env);
      const params = new URL(request.url).searchParams;
      const limit = parseBoundedInt(params.get('limit'), MAX_LIST, 1, MAX_LIST);
      const offset = parseBoundedInt(params.get('offset'), 0, 0, 100_000);
      const conditions: string[] = ['1 = 1'];
      const binds: unknown[] = [];

      const nature = text(params.get('nature'), 8);
      if (nature) {
        conditions.push('b.nature = ?');
        binds.push(nature);
      }
      const speciality = text(params.get('speciality'), MAX_SPECIALITY_LEN);
      if (speciality === '__none__') {
        conditions.push("b.speciality = ''");
      } else if (speciality) {
        conditions.push('b.speciality = ?');
        binds.push(speciality);
      }
      const speciesIdRaw = params.get('speciesId');
      if (speciesIdRaw != null && speciesIdRaw.trim() !== '') {
        const speciesId = Number(speciesIdRaw);
        if (Number.isInteger(speciesId) && speciesId > 0) {
          conditions.push('b.species_id = ?');
          binds.push(speciesId);
        }
      }
      const isShinyRaw = params.get('isShiny');
      if (isShinyRaw === '1' || isShinyRaw === 'true') {
        conditions.push('b.is_shiny = 1');
      } else if (isShinyRaw === '0' || isShinyRaw === 'false') {
        conditions.push('b.is_shiny = 0');
      }

      const pageRows = await selectRows(env, conditions.join(' AND '), binds, {
        limit: limit + 1,
        offset,
      });
      const hasMore = pageRows.length > limit;
      const visibleRows = pageRows.slice(0, limit);
      const mineRows = viewerId != null
        ? await selectRows(env, 'b.owner_id = ?', [viewerId])
        : [];
      const onlineStatusByUid = await loadCachedOnlineStatuses(
        env.DB,
        [...visibleRows, ...mineRows].map((row) => row.game_uid ?? row.game_account),
      );
      const items = visibleRows.map((row) => toItem(row, viewerId, onlineStatusByUid));
      const mineItems = mineRows.map((row) => toItem(row, viewerId, onlineStatusByUid));

      return ok(origin, {
        items,
        mineItems,
        hasMore,
        nextOffset: hasMore ? offset + limit : null,
      });
    }

    if (rest.length === 0 && method === 'POST') {
      const accountId = await authenticate(request, env);
      if (!accountId) throw new BlessingError('UNAUTHENTICATED', '请先登录');
      if (!(await rateLimit(env, `blessings:publish:${clientIp(request)}`, 120, 3_600_000))) {
        throw new BlessingError('RATE_LIMITED', '发布太频繁了，稍后再试');
      }
      const body = await readJson<{ items?: unknown }>(request);
      if (!body || !Array.isArray(body.items) || body.items.length === 0) {
        throw new BlessingError('INVALID_INPUT', '请至少选择一只可赐福精灵');
      }
      if (body.items.length > MAX_ITEMS_PER_PUBLISH) {
        throw new BlessingError('INVALID_INPUT', `一次最多发布 ${MAX_ITEMS_PER_PUBLISH} 只精灵`);
      }
      const parsed = new Map<string, PublishInput>();
      for (const raw of body.items) {
        const item = parsePublishItem(raw);
        parsed.set(item.petKey, item);
      }
      const now = Date.now();
      const statements = [...parsed.values()].map((item) => env.DB.prepare(
        `INSERT INTO blessings (
           id, owner_id, pet_key, game_account, species_id, species_name, is_shiny, nature,
           nature_by_item, speciality, speciality_id, bonuses_json, note, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(owner_id, pet_key) DO UPDATE SET
           game_account = excluded.game_account,
           species_id = excluded.species_id,
           species_name = excluded.species_name,
           is_shiny = excluded.is_shiny,
           nature = excluded.nature,
           nature_by_item = excluded.nature_by_item,
           speciality = excluded.speciality,
           speciality_id = excluded.speciality_id,
           bonuses_json = excluded.bonuses_json,
           note = excluded.note,
           updated_at = excluded.updated_at`,
      ).bind(
        newId(),
        accountId,
        item.petKey,
        item.gameAccount,
        item.speciesId,
        item.speciesName,
        item.isShiny ? 1 : 0,
        item.nature,
        item.natureByItem ? 1 : 0,
        item.speciality,
        item.specialityId,
        JSON.stringify(item.bonuses),
        item.note,
        now,
        now,
      ));
      await env.DB.batch(statements);
      await evaluateAndGrantRewards(env.DB, accountId, now).catch(() => {});
      const keys = [...parsed.keys()];
      const rows: BlessingRow[] = [];
      for (const chunk of chunked(keys, KEY_CHUNK)) {
        const placeholders = chunk.map(() => '?').join(', ');
        rows.push(...await selectRows(env, `b.owner_id = ? AND b.pet_key IN (${placeholders})`, [accountId, ...chunk]));
      }
      return ok(origin, { items: rows.map((row) => toItem(row, accountId)) });
    }

    // 批量撤回自己发布的精灵（2026-12-29）：只能删自己的，按 owner_id + id 批量删
    if (rest.length === 1 && rest[0] === 'revoke') {
      if (method !== 'POST') throw new BlessingError('INVALID_INPUT', '不支持的请求方法');
      const accountId = await authenticate(request, env);
      if (!accountId) throw new BlessingError('UNAUTHENTICATED', '请先登录');
      if (!(await rateLimit(env, `blessings:revoke:${clientIp(request)}`, 120, 3_600_000))) {
        throw new BlessingError('RATE_LIMITED', '撤回太频繁了，稍后再试');
      }
      const body = await readJson<{ ids?: unknown }>(request);
      if (!body || !Array.isArray(body.ids)) {
        throw new BlessingError('INVALID_INPUT', '请先选择要撤回的精灵');
      }
      const ids = [...new Set(body.ids.map((value) => text(value, 64)).filter(Boolean))];
      if (ids.length === 0) throw new BlessingError('INVALID_INPUT', '请先选择要撤回的精灵');
      if (ids.length > MAX_REVOKE_PER_REQUEST) {
        throw new BlessingError('INVALID_INPUT', `一次最多撤回 ${MAX_REVOKE_PER_REQUEST} 只精灵`);
      }
      let removed = 0;
      for (const chunk of chunked(ids, KEY_CHUNK)) {
        const placeholders = chunk.map(() => '?').join(', ');
        const result = await env.DB.prepare(
          `DELETE FROM blessings WHERE owner_id = ? AND id IN (${placeholders})`,
        ).bind(accountId, ...chunk).run();
        removed += Number(result.meta?.changes ?? 0);
      }
      return ok(origin, { removed, ids });
    }

    if (rest.length === 1) {
      const id = rest[0];
      const accountId = await authenticate(request, env);
      const rows = await selectRows(env, 'b.id = ?', [id]);
      const row = rows[0];
      if (method === 'PATCH') {
        if (!accountId) throw new BlessingError('UNAUTHENTICATED', '请先登录');
        if (!row) throw new BlessingError('NOT_FOUND', '这条赐福精灵不存在或已下架');
        if (row.owner_id !== accountId) throw new BlessingError('NOT_OWNER', '只能修改自己发布的精灵');
        const body = await readJson<{ nature?: unknown }>(request);
        const nature = text(body?.nature, 8);
        if (!BLESSING_NATURES.has(nature)) throw new BlessingError('INVALID_INPUT', '性格不在 30 种性格内');
        const now = Date.now();
        await env.DB.prepare(
          'UPDATE blessings SET nature = ?, nature_by_item = 1, updated_at = ? WHERE id = ? AND owner_id = ?',
        ).bind(nature, now, id, accountId).run();
        const updated = await selectRows(env, 'b.id = ?', [id]);
        return ok(origin, { item: toItem(updated[0], accountId) });
      }
      if (method === 'DELETE') {
        if (!accountId) throw new BlessingError('UNAUTHENTICATED', '请先登录');
        if (!row) throw new BlessingError('NOT_FOUND', '这条赐福精灵不存在或已下架');
        if (row.owner_id !== accountId) throw new BlessingError('NOT_OWNER', '只能下架自己发布的精灵');
        await env.DB.prepare('DELETE FROM blessings WHERE id = ? AND owner_id = ?').bind(id, accountId).run();
        return ok(origin, { id });
      }
      throw new BlessingError('INVALID_INPUT', '不支持的请求方法');
    }

    throw new BlessingError('NOT_FOUND', '没有这个接口');
  } catch (error) {
    return errorResponse(origin, error);
  }
}
