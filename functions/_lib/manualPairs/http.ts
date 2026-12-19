/**
 * 待标注手动父母 HTTP 接口（2026-12-18，Q-122）。
 *
 * 统一前缀 `/api/manual-pairs/*`，全部要求登录态，沿用 authenticate() 的 Bearer 令牌校验。
 *   GET  /api/manual-pairs[?uid=uid%3A100001]  查询本账号（可限定角色）的手动配对
 *   POST /api/manual-pairs[/bind]              批量绑定：一对父母 + N 颗蛋
 *
 * 成功：`{ ok:true, ... }`；失败：`{ ok:false, code, error }`。
 * 「推算不符」不是错误：绑定照常写库，提醒放在 `mismatches` 里由前端列清单确认（Q-121 / AC-B13）。
 * `preview:true` 时只返回提醒不写库，供「提交前列出 N 颗不符」那一步使用。
 */
import { authenticate, type Env, json, readJson } from '../util';
import {
  ManualPairsError,
  type ManualPairsErrorCode,
  type ManualPairEggInput,
  type ManualPairParentInput,
  bindManualPairs,
  listManualPairs,
} from './store';

const STATUS: Record<ManualPairsErrorCode, number> = {
  UNAUTHENTICATED: 401,
  INVALID_INPUT: 400,
  NOT_FOUND: 404,
};

const ok = (origin: string | null, data: Record<string, unknown>): Response => {
  const response = json({ ok: true, ...data }, 200, origin);
  response.headers.set('Cache-Control', 'no-store');
  return response;
};

const fail = (
  origin: string | null,
  status: number,
  code: string,
  error: string,
): Response => {
  const response = json({ ok: false, code, error }, status, origin);
  response.headers.set('Cache-Control', 'no-store');
  return response;
};

const toErrorResponse = (error: unknown, origin: string | null): Response => {
  if (error instanceof ManualPairsError) {
    return fail(origin, STATUS[error.code] ?? 500, error.code, error.message);
  }
  console.error('manual-pairs:', error);
  return fail(origin, 500, 'INTERNAL', '服务器出错了');
};

const requiredString = (value: unknown, field: string, maxLength = 256): string => {
  if (typeof value !== 'string' || !value.trim() || value.length > maxLength) {
    throw new ManualPairsError('INVALID_INPUT', `${field} 无效`);
  }
  return value.trim();
};

const requiredParent = (value: unknown, field: string): ManualPairParentInput => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ManualPairsError('INVALID_INPUT', `${field} 无效`);
  }
  const raw = value as Record<string, unknown>;
  const parent: ManualPairParentInput = { id: requiredString(raw.id, `${field}.id`, 128) };
  if (raw.name !== undefined) parent.name = requiredString(raw.name, `${field}.name`, 128);
  if (raw.gameId !== undefined) {
    if (!Number.isSafeInteger(raw.gameId) || (raw.gameId as number) <= 0) {
      throw new ManualPairsError('INVALID_INPUT', `${field}.gameId 无效`);
    }
    parent.gameId = raw.gameId as number;
  }
  for (const key of ['nature', 'body', 'voice', 'nestName'] as const) {
    const item = raw[key];
    if (item !== undefined) parent[key] = requiredString(item, `${field}.${key}`, 64);
  }
  if (raw.voiceDb !== undefined && raw.voiceDb !== null) {
    if (typeof raw.voiceDb !== 'number' || !Number.isFinite(raw.voiceDb)) {
      throw new ManualPairsError('INVALID_INPUT', `${field}.voiceDb 无效`);
    }
    parent.voiceDb = raw.voiceDb;
  }
  if (raw.academy !== undefined) {
    if (typeof raw.academy !== 'boolean') {
      throw new ManualPairsError('INVALID_INPUT', `${field}.academy 无效`);
    }
    parent.academy = raw.academy;
  }
  return parent;
};

const requiredEggs = (value: unknown): ManualPairEggInput[] => {
  if (!Array.isArray(value)) throw new ManualPairsError('INVALID_INPUT', 'eggs 无效');
  return value.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new ManualPairsError('INVALID_INPUT', 'eggs 里有无效项');
    }
    const raw = item as Record<string, unknown>;
    const egg: ManualPairEggInput = { eggKey: requiredString(raw.eggKey, 'eggKey') };
    for (const key of ['accountId', 'uid', 'gameAccountKey', 'nature', 'body', 'voice', 'status', 'listingStatus'] as const) {
      const field = raw[key];
      if (field !== undefined) egg[key] = requiredString(field, key, 128);
    }
    if (raw.eggGameId !== undefined) {
      if (!Number.isSafeInteger(raw.eggGameId) || (raw.eggGameId as number) <= 0) {
        throw new ManualPairsError('INVALID_INPUT', 'eggGameId 无效');
      }
      egg.eggGameId = raw.eggGameId as number;
    }
    if (raw.listed !== undefined) {
      if (typeof raw.listed !== 'boolean') {
        throw new ManualPairsError('INVALID_INPUT', 'listed 无效');
      }
      egg.listed = raw.listed;
    }
    return egg;
  });
};

const segmentsOf = (request: Request): string[] =>
  new URL(request.url).pathname.split('/').filter(Boolean).slice(2);

export async function handleManualPairs(
  request: Request,
  env: Env,
  origin: string | null,
): Promise<Response> {
  try {
    const accountId = await authenticate(request, env);
    if (!accountId) throw new ManualPairsError('UNAUTHENTICATED', '未登录');

    const method = request.method.toUpperCase();
    const rest = segmentsOf(request);

    if (method === 'GET' && rest.length === 0) {
      const uid = new URL(request.url).searchParams.get('uid') ?? undefined;
      return ok(origin, { pairs: await listManualPairs(env.DB, accountId, uid ?? undefined) });
    }

    if (method === 'POST' && (rest.length === 0 || (rest.length === 1 && rest[0] === 'bind'))) {
      const body = (await readJson<Record<string, unknown>>(request)) ?? {};
      const result = await bindManualPairs(env.DB, {
        accountId,
        uid: requiredString(body.uid ?? body.gameAccountKey, 'uid', 128),
        mother: requiredParent(body.mother, 'mother'),
        father: requiredParent(body.father, 'father'),
        eggs: requiredEggs(body.eggs),
        preview: body.preview === true,
      });
      return ok(origin, {
        bound: result.bound,
        inserted: result.inserted,
        mismatches: result.mismatches,
        skipped: result.skipped,
        pairs: result.pairs,
      });
    }

    throw new ManualPairsError('NOT_FOUND', '没有这个接口');
  } catch (error) {
    return toErrorResponse(error, origin);
  }
}
