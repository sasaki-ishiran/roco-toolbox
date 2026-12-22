import type { EggWorkflowState, WorkflowTrade } from '../../src/shared/eggWorkflow';
import { tradeLines } from '../../src/shared/eggWorkflow';
import { patrolWindowOpen, type PatrolTask, type PatrolTaskStatus } from '../../src/shared/eggPatrol';
import { loadGroupStates } from './eggGroupState';

export interface ActivePatrolTask extends PatrolTask {
  bindingVersion: string; qqGroupId: string; botId: string;
  recipientName: string; eggName: string;
}
export const patrolTaskKey = (task: PatrolTask): string => JSON.stringify([task.groupId, task.tradeId, task.side, task.uid,
  task.producerAccountId, task.recipientAccountId, task.motherId, task.fatherId, task.eggGameId]);

type PatrolEntry = {
  accountId: string; side: 'give' | 'return';
  line: { gameAccountKey: string; motherId: string; fatherId: string; eggGameId: number; nature: string; body: string; voice: string };
};

/**
 * 巡查要看的「产蛋方账号 + 目标」。
 *
 * 只巡查**需要上窝**的一侧（2026-11-18 用户口径）：现蛋换现蛋不走巡查，
 * 所以这里只取 trade.line / returnLine，不再按家园蛋的父母兜底。
 *
 * 亲本编号只是发布时的推荐配窝，判定按目标（蛋 / 性格 / 体型 / 声音）进行。
 */
function patrolEntries(trade: WorkflowTrade): PatrolEntry[] {
  return tradeLines(trade).map(entry => ({
    accountId: entry.accountId, side: entry.side,
    line: {
      gameAccountKey: entry.line.gameAccountKey, motherId: entry.line.motherId, fatherId: entry.line.fatherId,
      eggGameId: entry.line.eggGameId, nature: entry.line.nature, body: entry.line.body, voice: entry.line.voice,
    },
  }));
}

/** Read current parties and group binding again before delivering queued observations. */
export async function activePatrolTasks(db: D1Database, groupIds?: readonly string[]): Promise<ActivePatrolTask[]> {
  const filter = groupIds ? [...new Set(groupIds)] : null;
  if (filter && filter.length === 0) return [];
  const where = filter ? ` WHERE e.group_id IN (${filter.map(() => '?').join(',')})` : '';
  const rows = await db.prepare(`SELECT e.group_id,b.binding_version,b.qq_group_id,b.bot_id
    FROM egg_matching_groups e JOIN egg_bot_bindings b ON b.group_id=e.group_id AND b.enabled=1${where}`)
    .bind(...(filter ?? [])).all<{
    group_id: string; binding_version: string; qq_group_id: string; bot_id: string;
  }>();
  if (!rows.results.length) return [];
  // 成员一次批量查回来，按小组分组；不再每个小组一条 SQL
  const ids = [...new Set(rows.results.map(row => row.group_id))];
  const states = await loadGroupStates(db, ids, { includeEggs: false });
  const members = await db.prepare(`SELECT group_id,account_id,display_name FROM mother_group_members
    WHERE group_id IN (${ids.map(() => '?').join(',')})`)
    .bind(...ids).all<{ group_id: string; account_id: string; display_name: string }>();
  const namesByGroup = new Map<string, Map<string, string>>();
  for (const member of members.results) {
    const names = namesByGroup.get(member.group_id) ?? new Map<string, string>();
    names.set(member.account_id, member.display_name);
    namesByGroup.set(member.group_id, names);
  }
  const tasks: ActivePatrolTask[] = [];
  for (const row of rows.results) {
    const state = states.get(row.group_id)?.state;
    if (!state) continue;
    const names = namesByGroup.get(row.group_id) ?? new Map<string, string>();
    for (const trade of state.trades) {
      if (trade.status !== 'accepted' || !names.has(trade.supplierAccountId) || !names.has(trade.demanderAccountId)) continue;
      for (const entry of patrolEntries(trade)) {
        if (entry.side === 'give' ? !!trade.giveEggId : !!trade.returnEggId) continue;
        const match = /^uid:(\d{6,24})$/.exec(entry.line.gameAccountKey);
        if (!match) continue;
        const recipientAccountId = entry.side === 'give' ? trade.demanderAccountId : trade.supplierAccountId;
        tasks.push({ groupId: row.group_id, tradeId: trade.id, side: entry.side, uid: match[1],
          producerAccountId: entry.accountId, recipientAccountId, motherId: entry.line.motherId, fatherId: entry.line.fatherId,
          eggGameId: entry.line.eggGameId, nature: entry.line.nature, body: entry.line.body, voice: entry.line.voice,
          bindingVersion: row.binding_version, qqGroupId: row.qq_group_id, botId: row.bot_id,
          recipientName: names.get(recipientAccountId)!, eggName: '' });
      }
    }
  }
  return tasks;
}

export interface PatrolReadContext {
  /** 调用方已读到的 meta state（仅需 trades）与成员集合，避免 GET 再次读组/成员。 */
  state: EggWorkflowState;
  members: ReadonlySet<string>;
}

export async function readPatrolStatus(
  db: D1Database,
  groupId: string,
  accountId: string,
  now: number,
  context?: PatrolReadContext,
): Promise<PatrolTaskStatus[]> {
  let tasks: ActivePatrolTask[];
  if (context) {
    // 先用手里已有的 meta/members 过滤出与该账号有关的候选任务；没有候选时连绑定表都不查。
    const candidates: ActivePatrolTask[] = [];
    for (const trade of context.state.trades) {
      if (trade.status !== 'accepted' || !context.members.has(trade.supplierAccountId) || !context.members.has(trade.demanderAccountId)) continue;
      for (const entry of patrolEntries(trade)) {
        if (entry.side === 'give' ? !!trade.giveEggId : !!trade.returnEggId) continue;
        const match = /^uid:(\d{6,24})$/.exec(entry.line.gameAccountKey);
        if (!match) continue;
        const recipientAccountId = entry.side === 'give' ? trade.demanderAccountId : trade.supplierAccountId;
        if (![entry.accountId, recipientAccountId].includes(accountId)) continue;
        candidates.push({
          groupId, tradeId: trade.id, side: entry.side, uid: match[1],
          producerAccountId: entry.accountId, recipientAccountId,
          motherId: entry.line.motherId, fatherId: entry.line.fatherId,
          eggGameId: entry.line.eggGameId, nature: entry.line.nature, body: entry.line.body, voice: entry.line.voice,
          bindingVersion: '', qqGroupId: '', botId: '', recipientName: '', eggName: '',
        });
      }
    }
    if (!candidates.length) return [];
    const binding = await db.prepare(`SELECT b.binding_version, b.qq_group_id, b.bot_id
      FROM egg_matching_groups e JOIN egg_bot_bindings b ON b.group_id=e.group_id AND b.enabled=1
      WHERE e.group_id=?`).bind(groupId).first<{ binding_version: string; qq_group_id: string; bot_id: string }>();
    if (!binding) return [];
    tasks = candidates.map((task) => ({
      ...task,
      bindingVersion: binding.binding_version,
      qqGroupId: binding.qq_group_id,
      botId: binding.bot_id,
    }));
  } else {
    tasks = (await activePatrolTasks(db, [groupId])).filter(task => [task.producerAccountId, task.recipientAccountId].includes(accountId));
  }
  const result: PatrolTaskStatus[] = [];
  for (const task of tasks) {
    const cache = await db.prepare('SELECT success_at,status FROM egg_patrol_cache WHERE uid=?').bind(task.uid).first<{success_at:number|null;status:PatrolTaskStatus['status']}>();
    const observation = await db.prepare('SELECT status FROM egg_patrol_observations WHERE task_key=? ORDER BY observed_at DESC LIMIT 1')
      .bind(patrolTaskKey(task)).first<{status:'placed'|'produced'|'ambiguous'}>();
    const notification = await db.prepare(`SELECT status,error_code FROM egg_patrol_notifications WHERE group_id=? AND trade_id=? AND side=? AND binding_version=?
      AND json_extract(payload_json,'$.taskKey')=? ORDER BY created_at DESC LIMIT 1`)
      .bind(groupId, task.tradeId, task.side, task.bindingVersion, patrolTaskKey(task)).first<{status:'pending'|'leased'|'sent';error_code:'failed'|'unbound'|null}>();
    result.push({tradeId:task.tradeId,side:task.side,checkedAt:cache?.success_at??null,
      status:observation?.status??(!patrolWindowOpen(now)?'quiet':cache?.status??'pending'),notification:notification?.status==='sent'?'sent':notification?.error_code??notification?.status??null});
  }
  return result;
}
