import { activePatrolTasks, patrolTaskKey, readPatrolStatus, type ActivePatrolTask } from './eggPatrolStore';
import { eggGameIdOfSpecies, eggLabelIndex, runEggPatrol } from './eggPatrol';
import { recordIngestedHomeEggs } from './eggPatrolStock';
import { EGG_STATE_FULL_ERROR, StockCapacityError } from './eggStateCapacity';
import { saveIngestedHomePairs } from './homePairs';
import { parsePatrolScene, type PatrolScene } from '../../src/shared/eggPatrol';
import type { IngestedHomeEgg } from '../../src/shared/eggPatrolStock';
import { reminderCurrent, type ReminderPayload } from './eggReminders';
import { exchangeNotificationCurrent, type ExchangeNotificationPayload } from './eggExchangeNotifications';
import { marketNotificationCurrent } from './market/events';
import { handleEggBotPointsAction } from './botPoints';
import { type Env, json, newToken, newRecoveryCode, sha256Hex, rateLimit } from './util';

type Row = Record<string, unknown>;
const validId = (value: unknown): value is string => typeof value === 'string' && /^\d{5,24}$/.test(value);
async function body(request: Request, maxLength = 8192): Promise<Row | null> {
  const raw = await request.text();
  if (raw.length > maxLength) return null;
  try { const value: unknown = JSON.parse(raw); return value && typeof value === 'object' && !Array.isArray(value) ? value as Row : null; } catch { return null; }
}
const invalid = (status: number, error: string, origin: string | null = null) => json({ ok: false, error }, status, origin);

export async function handleEggBotSettings(request: Request, env: Env, origin: string | null,
  accountId: string, groupId: string, now = Date.now()): Promise<Response> {
  const member = await env.DB.prepare('SELECT 1 FROM mother_group_members WHERE group_id=? AND account_id=?').bind(groupId, accountId).first();
  if (!member) return invalid(403, '不是该组成员', origin);
  if (request.method === 'GET') {
    const binding = await env.DB.prepare('SELECT qq_group_id AS qqGroupId,updated_at AS updatedAt FROM egg_bot_bindings WHERE group_id=? AND enabled=1').bind(groupId).first();
    const day = new Date(now + 28800000).toISOString().slice(0, 10);
    const quota = await env.DB.prepare('SELECT used FROM egg_patrol_quota WHERE day=?').bind(day).first<{used:number}>();
    return json({ ok: true, binding, quotaUsed:quota?.used??0,patrol:await readPatrolStatus(env.DB,groupId,accountId,now) }, 200, origin);
  }
  const owner = await env.DB.prepare('SELECT 1 FROM mother_groups WHERE id=? AND owner_account_id=?').bind(groupId, accountId).first();
  if (!owner) return invalid(403, '仅组主可管理机器人接入', origin);
  if (!['POST', 'DELETE'].includes(request.method)) return invalid(405, '不支持的请求', origin);
  if (!(await rateLimit(env, `egg-bot-settings:${accountId}`, 30, 3600000))) return invalid(429, '操作太快，请稍后重试', origin);
  if (request.method === 'DELETE') {
    await env.DB.batch([
      env.DB.prepare('UPDATE egg_bot_bindings SET enabled=0,binding_version=?,updated_at=? WHERE group_id=?').bind(newToken(), now, groupId),
      env.DB.prepare('UPDATE egg_bot_codes SET consumed_at=? WHERE group_id=?').bind(now, groupId),
    ]);
    return json({ ok: true, binding: null }, 200, origin);
  }
  const code = newRecoveryCode();
  const hash = await sha256Hex(code.replace(/-/g, ''));
  await env.DB.prepare(`INSERT INTO egg_bot_codes(group_id,code_hash,expires_at,owner_account_id) VALUES(?,?,?,?)
    ON CONFLICT(group_id) DO UPDATE SET code_hash=excluded.code_hash,expires_at=excluded.expires_at,owner_account_id=excluded.owner_account_id,consumed_at=NULL`)
    .bind(groupId, hash, now + 600000, accountId).run();
  return json({ ok: true, code, expiresAt: now + 600000 }, 200, origin);
}

export interface NotificationRow { id: string; group_id: string; binding_version: string; trade_id: string; side: string; payload_json: string; attempts: number; lease_token: string; lease_until: number; status: string }

/** claim 选行：集市事件可按机器人开关过滤（2026-12-08，BOT `includeMarket`）。 */
export async function claimNotificationRows(
  db: D1Database,
  input: { botId: string; qqGroupId: string; includeMarket?: number; now: number },
): Promise<NotificationRow[]> {
  const { results } = await db.prepare(`SELECT n.* FROM egg_patrol_notifications n JOIN egg_bot_bindings b
      ON b.group_id=n.group_id AND b.binding_version=n.binding_version AND b.enabled=1
      WHERE b.bot_id=? AND b.qq_group_id=? AND (? = 1 OR n.side NOT LIKE 'market-%')
      AND n.status IN ('pending','leased') AND n.next_at<=? AND n.lease_until<=? ORDER BY n.created_at LIMIT 20`)
    .bind(input.botId, input.qqGroupId, input.includeMarket ?? 1, input.now, input.now)
    .all<NotificationRow>();
  return results;
}

/** claim 请求体里的开关：缺省 1（老机器人不带该字段时行为不变）。 */
export function includeMarketOf(input: Row): number {
  return input.includeMarket === false || input.includeMarket === 0 || input.includeMarket === '0' ? 0 : 1;
}
async function currentNotification(db: D1Database, row: NotificationRow, tasks: ActivePatrolTask[]): Promise<boolean> {
  let payload: Row;
  try {
    payload = JSON.parse(row.payload_json) as Row;
  } catch (error) {
    // 单条坏 payload 不能让 claim / validate / ack 整批 500；标记 failed 并跳过该条通知
    console.error('egg-bot bridge invalid payload:', row.id, error);
    await db
      .prepare("UPDATE egg_patrol_notifications SET status='failed', error_code='invalid-payload', lease_until=0 WHERE id=? AND status IN ('pending','leased')")
      .bind(row.id)
      .run();
    return false;
  }
  if (payload.kind === 'reminder') return reminderCurrent(db, row.group_id, row.trade_id, payload as unknown as ReminderPayload);
  if (payload.kind === 'exchange') return exchangeNotificationCurrent(db, row.group_id, row.trade_id, payload as unknown as ExchangeNotificationPayload);
  if (typeof payload.kind === 'string' && payload.kind.startsWith('market.')) {
    return marketNotificationCurrent(db, payload);
  }
  return tasks.some(task => task.groupId === row.group_id && task.tradeId === row.trade_id && task.side === row.side &&
    task.bindingVersion === row.binding_version && patrolTaskKey(task) === payload.taskKey);
}

export async function handleEggBotBridge(request: Request, env: Env, now = Date.now(), fetcher: typeof fetch = fetch): Promise<Response> {
  try {
    return await handleEggBotBridgeInner(request, env, now, fetcher);
  } catch (error) {
    console.error('[egg-bot-bridge] unhandled error', error);
    return json({ ok: false, error: '服务暂时开小差，请稍后重试' }, 500, null);
  }
}

async function handleEggBotBridgeInner(request: Request, env: Env, now = Date.now(), fetcher: typeof fetch = fetch): Promise<Response> {
  const secret = env.EGG_BOT_BRIDGE_TOKEN;
  const provided = request.headers.get('Authorization') ?? '';
  if (!secret || secret.length < 24 || await sha256Hex(provided) !== await sha256Hex(`Bearer ${secret}`)) return invalid(401, '机器人凭据无效');
  if (request.method !== 'POST') return invalid(405, '不支持的请求');
  const { pathname } = new URL(request.url);
  const action = pathname.split('/').at(-1);
  // 家园场景整包（蛋 + 家园宠物）比普通动作大得多，单独放宽到 1MB
  const input = await body(request, action === 'ingest' ? 1024 * 1024 : 8192);
  if (!input) return invalid(400, '参数无效');
  // 小阿布 QQ 群积分桥接（2026-12-27）：/api/egg-bot/points/{bind,balance,charge,refund}
  if (pathname.startsWith('/api/egg-bot/points/')) {
    const result = await handleEggBotPointsAction(action ?? '', input, env, now);
    return json(result.body, result.status, null);
  }
  if (action === 'tick') {
    const force = input.force === true || input.force === '1';
    // 强刷只在内测部署生效（正式部署 CF_PAGES_BRANCH=main）
    if (force && env.CF_PAGES_BRANCH !== 'test') return invalid(403, '强制巡查仅内测可用');
    const { stockFull, ...patrolResult } = await runEggPatrol(env, now, fetcher, force);
    if (stockFull) {
      return json({
        ok: false,
        code: 'stock-full',
        error: EGG_STATE_FULL_ERROR,
        queried: patrolResult.queried,
        queued: patrolResult.queued,
        ...(patrolResult.skippedPairs !== undefined ? { skippedPairs: patrolResult.skippedPairs } : {}),
      }, 200, null);
    }
    return json({ ok: true, ...patrolResult }, 200, null);
  }
  if (action === 'ingest') {
    if (!validId(input.uid) || !validId(input.qqGroupId) || !validId(input.botId)) {
      return invalid(400, '上报参数无效');
    }
    const binding = await env.DB.prepare(
      'SELECT group_id AS groupId FROM egg_bot_bindings WHERE qq_group_id=? AND bot_id=? AND enabled=1',
    ).bind(input.qqGroupId, input.botId).first<{ groupId: string }>();
    // code 给机器人按码选引导文案（2026-11-27）；error 保留原句，旧机器人忽略新字段照常工作
    if (!binding) return json({ ok: false, code: 'group-unbound', error: '这个群还没接入换蛋提醒' }, 200, null);
    // 2026-12-27 小组已下线：不再要求 UID 属于「接入群绑定的小组」成员。
    // 先读账号资源表（UID 全局归属）；老数据还没投影过去时回退旧表，但不再限定 group_id。
    const gameAccountKey = `uid:${input.uid}`;
    const account = await env.DB.prepare(
      'SELECT owner_account_id AS accountId FROM account_resources WHERE game_account_key=?',
    ).bind(gameAccountKey).first<{ accountId: string }>() ?? await env.DB.prepare(
      `SELECT member_account_id AS accountId FROM mother_group_accounts
        WHERE game_account_key=?
        ORDER BY CASE WHEN group_id=? THEN 0 ELSE 1 END, group_id ASC LIMIT 1`,
    ).bind(gameAccountKey, binding.groupId).first<{ accountId: string }>();
    if (!account) return json({ ok: false, code: 'uid-unbound', error: '这个游戏号还没同步到你的小布助手账号' }, 200, null);
    let scene: PatrolScene;
    try {
      scene = parsePatrolScene(input.scene, now);
    } catch {
      return json({ ok: false, error: '家园场景还没准备好，请稍后再试' }, 200, null);
    }
    // 先保存本次有效配窝（至少 1 对、skippedPairs=0）；不完整/无配窝的 scene 不覆盖旧快照。
    await saveIngestedHomePairs(env.DB, input.uid, scene);
    const eggs: IngestedHomeEgg[] = [];
    for (const egg of scene.eggs) {
      const eggGameId = eggGameIdOfSpecies(egg.mother?.speciesGameId ?? null);
      if (eggGameId) eggs.push({ egg, eggGameId });
    }
    let result: Awaited<ReturnType<typeof recordIngestedHomeEggs>>;
    // `parsePatrolScene` 只在 snapshot_status=valid 且 egg_count 与解析到的蛋数一致时返回；
    // 蛋条目/配对异常会抛错由上面的 try 转成「场景还没准备好」，不会走到这里。
    // 因此这里拿到的 scene.eggs 是完整家园快照，可据此把不在场的生蛋记录标已取走。
    const presentNestKeys = scene.eggs.map(egg => egg.nestId);
    try {
      result = await recordIngestedHomeEggs(
        env.DB, binding.groupId, account.accountId, input.uid, eggs, now, eggLabelIndex, presentNestKeys,
      );
    } catch (error) {
      if (error instanceof StockCapacityError) {
        return json({ ok: false, code: 'stock-full', error: EGG_STATE_FULL_ERROR }, 200, null);
      }
      if (error instanceof Error && error.message === 'INGEST_STATE_CONFLICT') {
        return json({ ok: false, code: 'conflict', error: '蛋仓正在更新，请稍后重试' }, 409, null);
      }
      throw error;
    }
    return json({
      ok: true, written: result.written, labeled: result.labeled, seen: scene.eggs.length,
    }, 200, null);
  }
  if (action === 'redeem') {
    if (typeof input.code !== 'string' || input.code.length > 64 || !validId(input.qqGroupId) || !validId(input.botId) || !validId(input.operatorQq)) return invalid(400, '接入参数无效');
    const codeHash = await sha256Hex(input.code.replace(/[-\s]/g, '').toUpperCase());
    const version = newToken();
    const result = await env.DB.batch([
      env.DB.prepare(`INSERT INTO egg_bot_bindings(group_id,qq_group_id,bot_id,binding_version,updated_at)
        SELECT c.group_id,?,?,?,? FROM egg_bot_codes c JOIN mother_groups g ON g.id=c.group_id AND g.owner_account_id=c.owner_account_id
        WHERE c.code_hash=? AND c.consumed_at IS NULL AND c.expires_at>?
        ON CONFLICT(group_id) DO UPDATE SET qq_group_id=excluded.qq_group_id,bot_id=excluded.bot_id,binding_version=excluded.binding_version,enabled=1,updated_at=excluded.updated_at`)
        .bind(input.qqGroupId, input.botId, version, now, codeHash, now),
      env.DB.prepare(`UPDATE egg_bot_codes SET consumed_at=? WHERE code_hash=? AND EXISTS
        (SELECT 1 FROM egg_bot_bindings WHERE group_id=egg_bot_codes.group_id AND binding_version=?)`).bind(now, codeHash, version),
    ]);
    if (!result[0].meta.changes) return invalid(409, '接入码已失效，请组主重新生成');
    const row = await env.DB.prepare(`SELECT b.group_id AS groupId,g.name AS groupName,b.qq_group_id AS qqGroupId,b.binding_version AS bindingVersion
      FROM egg_bot_bindings b JOIN mother_groups g ON g.id=b.group_id WHERE b.binding_version=?`).bind(version).first();
    return json({ ok: true, ...row }, 200, null);
  }
  if (action === 'disable') {
    if (!validId(input.botId) || !validId(input.qqGroupId) || typeof input.groupId !== 'string') return invalid(400, '参数无效');
    await env.DB.prepare('UPDATE egg_bot_bindings SET enabled=0,binding_version=?,updated_at=? WHERE group_id=? AND bot_id=? AND qq_group_id=?')
      .bind(newToken(), now, input.groupId, input.botId, input.qqGroupId).run();
    return json({ ok: true }, 200, null);
  }
  if (action === 'claim') {
    if (!validId(input.botId) || !validId(input.qqGroupId)) return invalid(400, '参数无效');
    const rows = await claimNotificationRows(env.DB, {
      botId: input.botId,
      qqGroupId: input.qqGroupId,
      includeMarket: includeMarketOf(input),
      now,
    });
    // 只读这批通知所属的小组，不扫全站任务
    const tasks = rows.length ? await activePatrolTasks(env.DB, rows.map(row => row.group_id)) : [];
    const events: Row[] = [];
    const staleIds: string[] = [];
    for (const row of rows) {
      if (typeof input.groupId === 'string' && row.group_id !== input.groupId) continue;
      if (typeof input.bindingVersion === 'string' && row.binding_version !== input.bindingVersion) continue;
      // 过期的租约（消息没发出去 / ack 丢了）必须能重新领走；bot 侧按 event_id 去重，
      // 不会重复发。租约 2 分钟，这里只处理 lease_until 已过期的行。
      if (!(await currentNotification(env.DB, row, tasks))) { staleIds.push(row.id); continue; }
      const lease = newToken();
      const result = await env.DB.prepare(`UPDATE egg_patrol_notifications SET status='leased',lease_token=?,lease_until=?
        WHERE id=? AND status IN ('pending','leased') AND lease_until<=?`).bind(lease, now + 120000, row.id, now).run();
      if (result.meta.changes) events.push({ ...JSON.parse(row.payload_json) as Row, id: row.id, leaseToken: lease, bindingVersion: row.binding_version });
    }
    if (staleIds.length) {
      await env.DB.batch(staleIds.map(id => env.DB.prepare(`UPDATE egg_patrol_notifications
        SET status='expired',error_code='stale',lease_until=0
        WHERE id=? AND status IN ('pending','leased') AND lease_until<=?`).bind(id, now)));
    }
    return json({ ok: true, events }, 200, null);
  }
  if (action === 'validate') {
    if (typeof input.id !== 'string' || typeof input.leaseToken !== 'string' || !validId(input.botId) || !validId(input.qqGroupId)) return invalid(400, '参数无效');
    const row = await env.DB.prepare(`SELECT n.* FROM egg_patrol_notifications n JOIN egg_bot_bindings b
      ON b.group_id=n.group_id AND b.binding_version=n.binding_version AND b.enabled=1
      WHERE n.id=? AND n.lease_token=? AND n.status='leased' AND n.lease_until>? AND b.bot_id=? AND b.qq_group_id=?`)
      .bind(input.id, input.leaseToken, now, input.botId, input.qqGroupId).first<NotificationRow>();
    const tasks = row ? await activePatrolTasks(env.DB, [row.group_id]) : [];
    const valid = !!row && await currentNotification(env.DB, row, tasks);
    return json({ ok: true, valid }, 200, null);
  }
  if (action === 'ack') {
    if (typeof input.id !== 'string' || typeof input.leaseToken !== 'string' || !['sent','failed','unbound'].includes(String(input.outcome))) return invalid(400, '参数无效');
    const row = await env.DB.prepare('SELECT * FROM egg_patrol_notifications WHERE id=? AND lease_token=?').bind(input.id, input.leaseToken).first<NotificationRow>();
    if (!row) return invalid(409, '提醒租约已失效');
    if (row.status === 'sent') return json({ ok: true }, 200, null);
    const tasks = await activePatrolTasks(env.DB, [row.group_id]);
    if (!(await currentNotification(env.DB, row, tasks))) return invalid(409, '任务或群关联已变化');
    const sent = input.outcome === 'sent';
    if (row.side.startsWith('exchange-')) {
      if (row.status !== 'leased') return json({ ok: true }, 200, null);
      const sent = input.outcome === 'sent';
      const retry = input.outcome === 'failed';
      await env.DB.prepare(
        `UPDATE egg_patrol_notifications
         SET status=?,attempts=attempts+1,next_at=?,lease_until=0,sent_at=?,error_code=?
         WHERE id=? AND lease_token=? AND status='leased'`,
      ).bind(
        sent ? 'sent' : retry ? 'pending' : 'failed',
        retry ? now + Math.min(3600000, 60000 * 2 ** Math.min(row.attempts, 6)) : now,
        sent ? now : null,
        sent ? null : input.outcome,
        row.id,
        input.leaseToken,
      ).run();
      return json({ ok: true }, 200, null);
    }
    if (row.side === 'reminder') {
      if (row.status !== 'leased') return json({ ok: true }, 200, null);
      await env.DB.prepare("UPDATE egg_patrol_notifications SET status=?,attempts=attempts+1,lease_until=0,sent_at=?,error_code=? WHERE id=? AND lease_token=? AND status='leased'")
        .bind(sent ? 'sent' : 'failed', sent ? now : null, sent ? null : input.outcome, row.id, input.leaseToken).run();
      return json({ ok: true }, 200, null);
    }
    await env.DB.prepare(`UPDATE egg_patrol_notifications SET status=?,attempts=attempts+1,next_at=?,lease_until=0,sent_at=?,error_code=? WHERE id=? AND lease_token=?`)
      .bind(sent ? 'sent' : 'pending', now + Math.min(3600000, 60000 * 2 ** Math.min(row.attempts, 6)), sent ? now : null, sent ? null : input.outcome, row.id, input.leaseToken).run();
    return json({ ok: true }, 200, null);
  }
  return invalid(404, '没有这个接口');
}
