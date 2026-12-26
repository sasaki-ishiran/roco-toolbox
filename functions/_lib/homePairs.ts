import {
  remoteHomeFromScene,
  type RemoteHomePairs,
} from '../../src/shared/homePairs';
import type { PatrolScene, PatrolSceneSource } from '../../src/shared/eggPatrol';
import { applyStoredParentDetails } from './homeInfo';
import { authenticate, fail, json, type Env } from './util';

interface HomePairCacheRow {
  uid: string;
  sceneJson: string | null;
  accountName: string | null;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/**
 * 只有「完整且至少有 1 对有效配窝」的 scene 才能写进缓存。
 *
 * - `skippedPairs > 0`：有配窝解析失败，宁可不写，保留上一次有效快照；
 * - `pairs === []`：没有配窝（或 scene 没带 breeding_pairs），也不覆盖旧快照。
 *
 * 这样 rc 上报、服务端巡查任意一方拿到坏数据时，都不会把 Home 的配窝清空。
 */
export function homeSceneJson(
  scene: PatrolScene,
  source: PatrolSceneSource,
): string | null {
  if (!scene || !Array.isArray(scene.pairs) || scene.pairs.length === 0) return null;
  if ((scene.skippedPairs ?? 0) > 0) return null;
  if (!Number.isFinite(scene.capturedAt) || scene.capturedAt <= 0) return null;
  return JSON.stringify({ ...scene, source });
}

/** rc ingest 的有效配窝写进 egg_patrol_cache.scene_json；无有效配窝时什么都不做。 */
export async function saveIngestedHomePairs(
  db: D1Database,
  uid: string,
  scene: PatrolScene,
): Promise<boolean> {
  if (!homeSceneJson(scene, 'rc-ingest')) return false;
  // rc 上报的 scene 只有 scene-info：写前把上轮同 petId 的三维/缺失 mutationName 补回来（新值优先）。
  let cachedSceneJson: string | null = null;
  try {
    const row = await db
      .prepare('SELECT scene_json FROM egg_patrol_cache WHERE uid = ?')
      .bind(uid)
      .first<{ scene_json: string | null }>();
    cachedSceneJson = row?.scene_json ?? null;
  } catch {
    cachedSceneJson = null;
  }
  applyStoredParentDetails(scene, cachedSceneJson);
  const sceneJson = homeSceneJson(scene, 'rc-ingest');
  if (!sceneJson) return false;
  await db
    .prepare(
      `INSERT INTO egg_patrol_cache (uid, scene_json)
       VALUES (?, ?)
       ON CONFLICT(uid) DO UPDATE SET scene_json = excluded.scene_json`,
    )
    .bind(uid, sceneJson)
    .run();
  return true;
}

function parseStoredScene(raw: string | null): PatrolScene | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObject(parsed) || !Array.isArray(parsed.pairs) || parsed.pairs.length === 0) return null;
  if (!Array.isArray(parsed.eggs)) return null;
  if (!Number.isFinite(parsed.capturedAt) || (parsed.capturedAt as number) <= 0) return null;
  if (typeof parsed.skippedPairs === 'number' && parsed.skippedPairs > 0) return null;
  return parsed as unknown as PatrolScene;
}

/**
 * GET /api/home-pairs：当前登录站点账号绑定的游戏账号 → 最新有效家园配窝。
 *
 * 只查 `mother_group_accounts.member_account_id = 当前登录账号` 的行，且必须是仍在小组成员表里的绑定；
 * 因此不能借这个接口读别人的家园。没有绑定/没有 ingest 或巡查数据时返回空数组。
 */
export async function handleHomePairs(
  request: Request,
  env: Env,
  origin: string | null,
): Promise<Response> {
  const accountId = await authenticate(request, env);
  if (!accountId) return fail('未登录', 401, origin);
  if (request.method.toUpperCase() !== 'GET') return fail('不支持的请求', 405, origin);

  const rows = await env.DB
    .prepare(
      `SELECT c.uid AS uid, c.scene_json AS sceneJson, MAX(a.account_name) AS accountName
         FROM egg_patrol_cache c
         JOIN mother_group_accounts a ON a.game_account_key = 'uid:' || c.uid
         JOIN mother_group_members m ON m.group_id = a.group_id AND m.account_id = a.member_account_id
        WHERE a.member_account_id = ?
        GROUP BY c.uid`,
    )
    .bind(accountId)
    .all<HomePairCacheRow>();

  const homes: RemoteHomePairs[] = [];
  for (const row of rows.results) {
    const scene = parseStoredScene(row.sceneJson);
    if (!scene) continue;
    const source: PatrolSceneSource = scene.source === 'rc-ingest' ? 'rc-ingest' : 'patrol';
    homes.push(remoteHomeFromScene(row.uid, row.accountName || row.uid, scene, source));
  }
  homes.sort((left, right) => left.uid.localeCompare(right.uid));
  return json({ ok: true, homes }, 200, origin);
}
