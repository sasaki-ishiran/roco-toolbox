import { observeSceneEggs, observeScenePlacements, parsePatrolScene, patrolWindowOpen, type PatrolSpeciesIndex } from '../../src/shared/eggPatrol';
import { activePatrolTasks, patrolTaskKey } from './eggPatrolStore';
import { recordProducedPatrolEggs, type ProducedPatrolEgg } from './eggPatrolStock';
import { StockCapacityError } from './eggStateCapacity';
import { homeSceneJson } from './homePairs';
import { applyHomeInfoToScene, applyStoredParentDetails, fetchHomeInfo } from './homeInfo';
import type { EggLabelIndex } from '../../src/shared/eggPatrolStock';
import { type Env, newToken } from './util';
import { species as catalogSpecies } from '../../src/data/catalog';
import catalog from '../../src/data/catalog.gen.json';

/** 巡查判定用的图鉴索引：物种→蛋、物种→体型阈值、性格 id→名字（模块级构建一次）。 */
const patrolIndex: PatrolSpeciesIndex = {
  eggGameIdByGameId: new Map(
    catalogSpecies.flatMap(entry => entry.eggGameId != null && entry.eggGameId > 0
      ? [[entry.gameId, entry.eggGameId] as [number, number]] : []),
  ),
  bodySizeByGameId: new Map(
    catalogSpecies.flatMap(entry => entry.bodySize
      ? [[entry.gameId, entry.bodySize] as [number, { small: number; big: number }]] : []),
  ),
  natureNameById: new Map(catalog.natures.map(nature => [nature.id, nature.name])),
};

/** 物种（pet_cfg_id）对应哪种蛋；查不到返回 undefined。 */
export function eggGameIdOfSpecies(speciesGameId: number | null): number | undefined {
  return speciesGameId === null ? undefined : patrolIndex.eggGameIdByGameId.get(speciesGameId);
}

/** 机器人上报时给蛋/父母本做自动标注用的索引。 */
export const eggLabelIndex: EggLabelIndex = {
  bodySizeByGameId: patrolIndex.bodySizeByGameId,
  natureNameById: patrolIndex.natureNameById,
  speciesNameByGameId: new Map(catalogSpecies.map(entry => [entry.gameId, entry.name])),
  heightSizeByGameId: new Map(
    catalogSpecies.flatMap(entry => entry.heightSize
      ? [[entry.gameId, entry.heightSize] as [number, { min: number; max: number }]] : []),
  ),
};

const INTERVAL = 1800000;
const REMIND_INTERVAL = 7200000;
const REMIND_DAILY_MAX = 4;
const ENDPOINT = 'https://wegame.shallow.ink/api/v1/games/rocom/ingame/';
interface CacheRow { uid: string; next_at: number; scene_json: string | null; task_keys_json: string; pending_task_id: string | null; lease_token: string }

function pendingTask(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object' || !('data' in raw)) return null;
  const data = raw.data;
  if (!data || typeof data !== 'object' || !('task_id' in data)) return null;
  return typeof data.task_id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(data.task_id) ? data.task_id : null;
}
function queued(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object' || !('data' in raw) || !raw.data || typeof raw.data !== 'object') return false;
  return 'status' in raw.data && ['running', 'queued'].includes(String(raw.data.status));
}
function sceneResult(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || !('data' in raw) || !raw.data || typeof raw.data !== 'object') return raw;
  const data = raw.data;
  if ('result' in data && data.result && typeof data.result === 'object') {
    if ('code' in data.result) return data.result;
    return { code: 0, data: data.result };
  }
  return raw;
}

export async function runEggPatrol(env: Env, now: number, fetcher: typeof fetch = fetch, force = false): Promise<{ queried: number; queued: number; error?: string; skippedPairs?: number; stockFull?: boolean }> {
  const count: { queried: number; queued: number; error?: string; skippedPairs?: number; stockFull?: boolean } = { queried: 0, queued: 0 };
  // force 只给内测强刷用：跳过夜间窗口与 30 分钟缓存，但配额、租约、去重照旧
  if ((!force && !patrolWindowOpen(now)) || !env.ROCOM_PATROL_API_KEY) return count;
  const tasks = await activePatrolTasks(env.DB);
  const uids = [...new Set(tasks.map(task => task.uid))];
  for (const uid of uids) await env.DB.prepare('INSERT INTO egg_patrol_cache(uid) VALUES(?) ON CONFLICT(uid) DO NOTHING').bind(uid).run();
  const due = force
    ? await env.DB.prepare('SELECT * FROM egg_patrol_cache WHERE lease_until<=? ORDER BY next_at,uid').bind(now).all<CacheRow>()
    : await env.DB.prepare('SELECT * FROM egg_patrol_cache WHERE next_at<=? AND lease_until<=? ORDER BY next_at,uid').bind(now, now).all<CacheRow>();
  const day = new Date(now + 28800000).toISOString().slice(0, 10);
  for (const cache of due.results.filter(row => uids.includes(row.uid)).slice(0, 3)) {
    const lease = newToken();
    const taken = force
      ? await env.DB.prepare('UPDATE egg_patrol_cache SET lease_token=?,lease_until=? WHERE uid=? AND lease_until<=?')
        .bind(lease, now + 60000, cache.uid, now).run()
      : await env.DB.prepare('UPDATE egg_patrol_cache SET lease_token=?,lease_until=? WHERE uid=? AND next_at<=? AND lease_until<=?')
        .bind(lease, now + 60000, cache.uid, now, now).run();
    if (!taken.meta.changes) continue;
    const quota = await env.DB.prepare(`INSERT INTO egg_patrol_quota(day,used) VALUES(?,1)
      ON CONFLICT(day) DO UPDATE SET used=used+1 WHERE used<100`).bind(day).run();
    if (!quota.meta.changes) {
      await env.DB.prepare("UPDATE egg_patrol_cache SET lease_until=0,status='quota' WHERE uid=? AND lease_token=?").bind(cache.uid, lease).run();
      continue;
    }
    count.queried++;
    try {
      const url = cache.pending_task_id ? ENDPOINT + 'tasks/' + encodeURIComponent(cache.pending_task_id)
        : ENDPOINT + 'home/scene-info?uid=' + encodeURIComponent(cache.uid) + '&wait_ms=0';
      // Workers 运行时只接受 follow / manual（redirect:'error' 会直接抛错）
      const response = await fetcher(url, { headers: { 'X-API-Key': env.ROCOM_PATROL_API_KEY }, signal: AbortSignal.timeout(10000), redirect: 'manual' });
      if (!response.ok) throw new Error('UPSTREAM_' + response.status);
      const raw: unknown = await response.json();
      if (response.status === 202 || queued(raw)) {
        const taskId = pendingTask(raw) ?? cache.pending_task_id;
        if (!taskId) throw new Error('INVALID_TASK');
        await env.DB.prepare("UPDATE egg_patrol_cache SET pending_task_id=?,next_at=?,lease_until=0,status='queued' WHERE uid=? AND lease_token=?")
          .bind(taskId, now + 60000, cache.uid, lease).run();
        continue;
      }
      const scene = parsePatrolScene(sceneResult(raw), now);
      if (force && scene.skippedPairs) count.skippedPairs = (count.skippedPairs ?? 0) + scene.skippedPairs;
      // 额外 1 次 home/info 调用（用户 2026-12-26 12:03 批准）：scene-info 成功解析后才原子占第 2 个配额。
      // 配额不足/上游失败/202/坏 JSON 都只跳过三维补齐，本轮巡查、提醒与 scene-info 配额口径不变。
      try {
        const extraQuota = await env.DB.prepare('UPDATE egg_patrol_quota SET used=used+1 WHERE day=? AND used<100')
          .bind(day).run();
        if (extraQuota.meta.changes) {
          const homeInfo = await fetchHomeInfo(fetcher, ENDPOINT, env.ROCOM_PATROL_API_KEY ?? '', cache.uid);
          if (homeInfo.size > 0) applyHomeInfoToScene(scene, homeInfo);
        }
      } catch {
        // 补齐三维是附加信息：额外失败不打断原巡查/提醒。
      }
      // 复用 tick 开头读到的任务列表，不再每个账号重读全站
      const latestTasks = tasks.filter(task => task.uid === cache.uid);
      // 不再按「与上次基线的差集」判定：每轮都看当前还在地上的蛋，收走即停，也不需要重置命令
      const observations = observeSceneEggs(scene, latestTasks, patrolIndex);
      const reminded = new Map((await env.DB.prepare('SELECT actor_id,task_key,day,sent_today,last_sent_at FROM egg_patrol_reminders WHERE uid=?')
        .bind(cache.uid).all<{ actor_id: string; task_key: string; day: string; sent_today: number; last_sent_at: number }>()).results
        .map(row => [row.actor_id + '\n' + row.task_key, row]));
      const statements: D1PreparedStatement[] = [];
      const notificationIndexes: number[] = [];
      // 已上窝只更新任务状态，不产生群提醒；已经产出的同一任务不再回写「上窝」
      const producedKeys = new Set(observations.map(observation => patrolTaskKey(observation.task)));
      for (const task of observeScenePlacements(scene, latestTasks, patrolIndex)) {
        const key = patrolTaskKey(task);
        if (producedKeys.has(key)) continue;
        // 蛋收走后本轮看不到产出，但历史产出记录仍然是事实：已有 produced 时不再写 placed，避免状态回退
        statements.push(env.DB.prepare(`INSERT INTO egg_patrol_observations(uid,actor_id,task_key,group_id,trade_id,side,status,observed_at)
          SELECT ?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM egg_patrol_cache WHERE uid=? AND lease_token=?)
          AND NOT EXISTS(SELECT 1 FROM egg_patrol_observations WHERE task_key=? AND status='produced')
          ON CONFLICT(uid,actor_id,task_key) DO UPDATE SET status=excluded.status,observed_at=excluded.observed_at`)
          .bind(cache.uid, '', key, task.groupId, task.tradeId, task.side, 'placed', now, cache.uid, lease, key));
      }
      for (const observation of observations) {
        const task = latestTasks.find(value => patrolTaskKey(value) === patrolTaskKey(observation.task))!;
        const key = patrolTaskKey(task);
        // 同一颗蛋只允许绑定一笔任务：任务重建（ID 变了）时先让位
        if (observation.status === 'produced') {
          statements.push(env.DB.prepare(`DELETE FROM egg_patrol_observations WHERE uid=? AND actor_id=? AND status='produced' AND task_key<>?`)
            .bind(cache.uid, observation.actorId, key));
        }
        statements.push(env.DB.prepare(`INSERT INTO egg_patrol_observations(uid,actor_id,task_key,group_id,trade_id,side,status,observed_at)
          SELECT ?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM egg_patrol_cache WHERE uid=? AND lease_token=?)
          ON CONFLICT(uid,actor_id,task_key) DO UPDATE SET status=excluded.status,observed_at=excluded.observed_at`)
          .bind(cache.uid, observation.actorId, key, task.groupId, task.tradeId, task.side, observation.status, now, cache.uid, lease));
        if (observation.status !== 'produced') continue;
        // 同一颗蛋 2 小时内只提醒一次、当天最多 4 次；超过 2 小时且未满 4 次继续提醒
        const previous = reminded.get(observation.actorId + '\n' + key);
        const sentToday = previous?.day === day ? previous.sent_today : 0;
        if (previous && now - previous.last_sent_at < REMIND_INTERVAL) continue;
        if (sentToday >= REMIND_DAILY_MAX) continue;
        const id = JSON.stringify([task.groupId, task.tradeId, task.side, cache.uid, observation.actorId, day, sentToday + 1]);
        const payload = { groupId: task.groupId, tradeId: task.tradeId, side: task.side, uid: cache.uid, taskKey: key,
          actorId: observation.actorId, eggName: catalog.species.find(species => species.gameId === task.eggGameId)?.name ?? '任务精灵',
          recipientName: task.recipientName, producerAccountId: task.producerAccountId };
        notificationIndexes.push(statements.length);
        statements.push(env.DB.prepare(`INSERT INTO egg_patrol_notifications(id,group_id,binding_version,trade_id,side,uid,actor_id,payload_json,next_at,created_at)
          SELECT ?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM egg_patrol_observations WHERE uid=? AND actor_id=? AND task_key=? AND status='produced')
          AND EXISTS(SELECT 1 FROM egg_bot_bindings WHERE group_id=? AND binding_version=? AND enabled=1) ON CONFLICT(id) DO NOTHING`)
          .bind(id, task.groupId, task.bindingVersion, task.tradeId, task.side, cache.uid, observation.actorId, JSON.stringify(payload), now, now,
            cache.uid, observation.actorId, key, task.groupId, task.bindingVersion));
        statements.push(env.DB.prepare(`INSERT INTO egg_patrol_reminders(uid,actor_id,task_key,day,sent_today,last_sent_at)
          SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM egg_patrol_notifications WHERE id=?)
          ON CONFLICT(uid,actor_id,task_key) DO UPDATE SET
            sent_today=CASE WHEN egg_patrol_reminders.day=excluded.day THEN egg_patrol_reminders.sent_today+1 ELSE 1 END,
            day=excluded.day,last_sent_at=excluded.last_sent_at`)
          .bind(cache.uid, observation.actorId, key, day, 1, now, id));
      }
      // 蛋已经收走的排队提醒直接作废，避免收完还收到一条旧消息（手动催办不受影响）
      const present = scene.eggs.map(egg => egg.actorId);
      statements.push(present.length
        ? env.DB.prepare(`DELETE FROM egg_patrol_notifications WHERE uid=? AND side IN ('give','return') AND status='pending'
          AND actor_id NOT IN (${present.map(() => '?').join(',')})`).bind(cache.uid, ...present)
        : env.DB.prepare("DELETE FROM egg_patrol_notifications WHERE uid=? AND side IN ('give','return') AND status='pending'").bind(cache.uid));
      // 临时 home/info 失败/配额跳过/rc 上报后，旧 cache 里同 petId 的有效三维与缺失 mutationName 仍保留。
      applyStoredParentDetails(scene, cache.scene_json);
      const homeScene = homeSceneJson(scene, 'patrol');
      statements.push(env.DB.prepare(`UPDATE egg_patrol_cache SET scene_json=COALESCE(?,scene_json),task_keys_json=?,success_at=?,next_at=?,lease_until=0,pending_task_id=NULL,status='ok'
        WHERE uid=? AND lease_token=?`).bind(homeScene, JSON.stringify(latestTasks.map(patrolTaskKey)), now, now + INTERVAL, cache.uid, lease));
      const results = await env.DB.batch(statements);
      count.queued += notificationIndexes.reduce((sum, index) => sum + results[index].meta.changes, 0);
      /**
       * 入库按「小组」分组，并且**每个小组都调一次**（哪怕本轮没有产出蛋）：
       * 一次完整家园场景是判定「这颗蛋还在不在家园」的唯一依据，
       * `recordProducedPatrolEggs` 会先按 scene 里还在的 `actorId` 给空巢的家园行写 `leftHomeAt`。
       */
      const homeByGroup = new Map<string, { accountId: string; inputs: ProducedPatrolEgg[] }>();
      for (const task of latestTasks) {
        if (!homeByGroup.has(task.groupId)) homeByGroup.set(task.groupId, { accountId: task.producerAccountId, inputs: [] });
      }
      const seenProduced = new Set<string>();
      for (const observation of observations) {
        if (observation.status !== 'produced') continue;
        const egg = scene.eggs.find(value => value.actorId === observation.actorId);
        if (!egg) continue;
        const group = homeByGroup.get(observation.task.groupId);
        if (!group) continue;
        const dedupe = observation.task.groupId + '\n' + patrolTaskKey(observation.task) + '\n' + observation.actorId;
        if (seenProduced.has(dedupe)) continue;
        seenProduced.add(dedupe);
        group.inputs.push({ task: observation.task, observation, egg });
      }
      const presentActorIds = scene.eggs.map(egg => egg.actorId);
      // `parsePatrolScene` 只在 snapshot_status='valid' 且 egg_count === eggs.length 时返回；
      // `skippedPairs` 只影响配窝对（breeding_pairs），蛋清单完整，可以作为「已取走」判定依据。
      const presentNestKeys = scene.eggs.map(egg => egg.nestId);
      for (const [groupId, group] of homeByGroup) {
        try {
          await recordProducedPatrolEggs(env.DB, groupId, group.inputs, now, {
            accountId: group.accountId,
            uid: cache.uid,
            actorIds: presentActorIds,
            nestKeys: presentNestKeys,
          }, eggLabelIndex);
        } catch (error) {
          // 单个小组撞容量不打断本轮巡查：其它小组照常入库，已产生的提醒/计数保留，
          // 由 handleEggBotBridge 返回 200 + stock-full 让机器人显示可读原因。
          if (error instanceof StockCapacityError) { count.stockFull = true; continue; }
          throw error;
        }
      }
    } catch (error) {
      if (error instanceof StockCapacityError) count.stockFull = true;
      // 强刷时把失败原因带回响应，方便内测排查（正式 tick 不返回，避免泄露上游细节）
      if (force && !(error instanceof StockCapacityError)) count.error = error instanceof Error ? error.message : 'UPSTREAM';
      await env.DB.prepare("UPDATE egg_patrol_cache SET next_at=?,lease_until=0,pending_task_id=NULL,status='error' WHERE uid=? AND lease_token=?")
        .bind(now + INTERVAL, cache.uid, lease).run();
    }
  }
  return count;
}
