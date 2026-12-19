import { readAccountId } from '../api/session';
import { syncNow } from '../api/sync';
import { eggGroupNames, species } from '../data/catalog';
import { analyzeImport } from '../domain/importDiff';
import { accountKeyOf, parseBackup, type AccountSnapshot } from '../domain/parseBackup';
import { mergeImportedSnapshot } from '../domain/backup';
import { groupMothersByEgg, plannedAchievements, type TargetMode } from '../domain/petFilters';
import { isCollectorCaptureUrl } from '../pcap/collectorUrl';
import { decodeUrlInWorker } from '../pcap/decodeInWorker';
import { readCaptureFile } from '../pcap/readCaptureFile';
import { fetchShellCapture, takeNativeShare } from '../share/nativeShare';
import { setLastImportResult } from '../storage/lastImportStore';
import { refreshSnapshots } from '../storage/snapshotStore';
import { saveSnapshot } from '../storage/snapshots';
import { setImportMessage } from '../ui/importMessageStore';
import { beginImport, updateImportOutcome } from '../ui/importOutcomeStore';
import { getMotherPlan } from '../ui/motherPlanStore';
import { setSyncConflict, setSyncNotice } from '../ui/syncNoticeStore';
import { recordSyncedPets } from '../ui/syncAdditions';
import { getTargetMode } from '../ui/targetModeStore';

/**
 * 采集入库（2026-11-28 从 `ImportPanel` 抽出，Stage 0）。
 *
 * 这里是**壳内采集与「解析并导入」共用的唯一入库链路**：
 * `roco-share` → 解码 → 按账号写库 → 刷新快照 → 本次新增 / 三阶段反馈 → 自动同步 / 小组发布。
 *
 * 抽出的原因：文件导入 UI 要删，但这条链路是安卓 / 桌面采集的主流程。
 * 本模块只搬代码、不改行为；`ImportPanel` 与壳内采集都调它。
 */

const speciesByGameId = new Map(species.map((entry) => [entry.gameId, entry]));

export interface IngestCaptureOptions {
  files: File[];
  /** 导入前的本机快照：「本次新增」与计划达成都要和它比 */
  snapshots: AccountSnapshot[];
  /** 目标模式（默认读全局 store）：决定「本次新增」的分类口径 */
  mode?: TargetMode;
  /** 来源说明，放在结果最前面（分享 / 采集 / 手选） */
  sourceLabel?: string;
  /** 读文件方式：默认 readCaptureFile（按魔数分流 pcap / JSON） */
  readFile?: (file: File) => Promise<unknown>;
}

/** 计划收集的达成提示：只报这次导入「从不合格变合格」的链 */
function achievementMessages(
  previous: AccountSnapshot[],
  next: AccountSnapshot[],
  planBefore: readonly string[],
): string[] {
  if (planBefore.length === 0) return [];
  const modeNow = getTargetMode();
  const groupsOf = (list: AccountSnapshot[]) =>
    groupMothersByEgg(list.flatMap((item) => item.pets), speciesByGameId, species, modeNow);
  const beforeKeys = new Set(
    plannedAchievements(groupsOf(previous), planBefore).map((group) => group.chainKey),
  );
  const achieved = plannedAchievements(groupsOf(next), planBefore).filter(
    (group) => !beforeKeys.has(group.chainKey),
  );
  if (achieved.length === 0) return [];
  const names = achieved.slice(0, 3).map((group) => group.formLabel || '未知精灵');
  return [`计划收集达成 ${achieved.length} 个：${names.join('、')}${achieved.length > 3 ? ' 等' : ''}`];
}

/** 导入后把「本次新增里符合看板分类的」记下来，给顶部那张卡片用；然后自动云同步 */
function reportNewPets(
  previous: AccountSnapshot[],
  imported: AccountSnapshot[],
  operationId: number,
  mode: TargetMode,
): void {
  setLastImportResult(
    analyzeImport({
      previous,
      imported,
      species,
      eggGroupNames,
      mode,
    }),
  );
  // 埋点（2026-11-28 CLEAN2）：`import_success` 已随文件导入一起下线；
  // 采集入库的进度由 importOutcomeStore 的三阶段反馈承担。
  // 开了云同步的话，导入成功后直接做一次「云同步」（拉云端 → 与本机合并 → 推回云端，
  // 2026-10-07）：分享导入是跨设备的主路径，顺手对齐就不必让用户再去「云同步」点一次。
  // 尽力而为：失败不影响本地，也不打断用户操作。
  // 2026-10-06 修：遇 409 是**正常返回 `{ok:false}` 而不是抛异常**，
  // 原来的 `.catch(() => {})` 因此永远不触发 → 冲突被静默吞掉，用户以为同步好了。
  // 现在把冲突交给「云同步」面板展示（用户在那里二选一），并在顶部给一条提示。
  if (readAccountId()) {
    updateImportOutcome(operationId, { cloud: 'syncing' });
    void syncNow()
      .then((result) => {
        if (!result.ok) {
          updateImportOutcome(operationId, { cloud: 'conflict' });
          setSyncConflict(result.conflict);
          return;
        }
        updateImportOutcome(operationId, { cloud: 'synced' });
        // 从云端补上了本机没有的设置键：这些键是模块级 store 启动时读的，刷新才生效。
        // 这里**不刷新**——分享导入后还要跳看板看「本次新增」，刷新会把它冲掉；
        // 所以只给一条提示，用户想立刻生效就自己刷新。
        if (result.prefsAdopted.length > 0) {
          setSyncNotice('设置已按云端更新，刷新页面后生效。');
        }
        // 同步带进来的精灵也算进「本次新增」：比的是**这次导入前**的本机快照，
        // 所以导入 + 同步合并起来一起展示（覆盖掉上面只按导入内容写的卡片）
        if (result.added.length > 0 || result.updated.length > 0) {
          void recordSyncedPets(previous);
        }
      })
      // 网络/服务端异常也要留一条提示：这是导入后自动触发的，用户没主动点过任何按钮
      .catch(() => {
        updateImportOutcome(operationId, { cloud: 'failed' });
        setSyncNotice('自动同步没成功（网络异常），到「我的 · 私有同步」点一次「立即同步」重试。');
      });
  }
}

/**
 * 入库入口（壳内采集 / 桌面「解析并导入」共用）。
 *
 * 只认采集器抓包（.pcap / 抓包 JSON）：按账号替换该账号的快照（「重新抓了一次」的正确语义）。
 * 工具箱备份的合并导入已随数据入口收敛删除（2026-11-28）；换设备走同账号登录同步。
 */
export async function ingestCaptureFiles({
  files,
  snapshots,
  mode = getTargetMode(),
  sourceLabel,
  readFile = readCaptureFile,
}: IngestCaptureOptions): Promise<AccountSnapshot[] | null> {
  const operationId = beginImport();
  try {
    // 先记住导入前的数据，"本次新增"才有得比
    const previous = snapshots;
    // 计划收集的达成判定要用「导入前」的计划
    const planBefore = [...getMotherPlan()];
    let working = [...snapshots];
    const imported: AccountSnapshot[] = [];
    const messages: string[] = [];

    for (const file of files) {
      // 抓包文件（.pcap）会自动交给采集器那套解析器解成 JSON，其余按 JSON 读
      const raw = await readFile(file);

      const parsed = parseBackup(raw, new Date().toISOString());
      // 按**账号身份（游戏 UID）**替换：重名但不同 UID 的两个账号是两个账号，互不顶掉
      const key = accountKeyOf(parsed);
      // 这次抓包没进家园场景时不要丢掉本机已有的家园（2026-11-01 用户反馈）
      const snapshot = mergeImportedSnapshot(
        parsed,
        working.find((item) => accountKeyOf(item) === key),
      );
      await saveSnapshot(snapshot);
      working = [...working.filter((item) => accountKeyOf(item) !== key), snapshot];
      imported.push(snapshot);
    }

    await refreshSnapshots();
    reportNewPets(previous, working, operationId, mode);
    // 抓包导入也可能让计划里的链达标
    messages.push(...achievementMessages(previous, working, planBefore));
    // 分享进来的来源说明放最前面，后面接计划达成的说明
    const parts = sourceLabel ? [sourceLabel, ...messages] : messages;
    const text = parts.length > 0 ? parts.join('；') : null;
    if (text) setImportMessage(text);
    updateImportOutcome(operationId, {
      local: 'saved',
      message: text,
      cloud: readAccountId() ? 'syncing' : 'not-enabled',
    });
    return imported;
  } catch (error) {
    updateImportOutcome(operationId, {
      local: 'failed',
      message: error instanceof Error ? error.message : '导入失败',
    });
    return null;
  }
}

/** 导入一个待消费的文件（壳 / 浏览器分享共用），由调用方提供最新的入库函数。 */
export type PendingShareIngest = (
  file: File,
  sourceLabel: string,
  readFile?: (file: File) => Promise<unknown>,
) => Promise<AccountSnapshot[] | null>;

/**
 * 消费壳内采集 / 系统分享进来的内容（`roco-share` → 壳拦下的文件字节或文本）。
 *
 * - 抓包（capture）：壳内采集 URL 走 Worker 解码，其它地址 fetch 字节后入库；
 * - 文本（text，备份 JSON / 抓包 JSON）：仅 eavon 离线自持包会拿到（`takeNativeShare` 其它构建丢弃），
 *   包成 application/json 的 File 交给调用方的入库回调，由离线文件导入区分备份合并 / 抓包替换。
 * 由调用方保证「本机数据已读完」再调；解码失败会抛错，让调用方展示可读提示。
 */
export async function consumePendingShares(ingest: PendingShareIngest): Promise<void> {
  const fromShell = takeNativeShare();
  if (!fromShell) return;

  if (fromShell.kind === 'text') {
    // 离线自持包恢复的文本分享（备份 JSON / 抓包 JSON）：包成 File 交给离线文件导入回调
    const name = fromShell.name || 'shared.json';
    await ingest(
      new File([fromShell.text], name, { type: 'application/json' }),
      `已导入分享进来的数据（${name}）`,
    );
    return;
  }

  const name = fromShell.name || 'capture.pcap';
  if (isCollectorCaptureUrl(fromShell.url)) {
    // Metadata only on the UI thread: Worker streams the native file and decodes there.
    await ingest(
      new File([], name),
      `已解析并导入本机采集数据（${name}）`,
      async () => (await decodeUrlInWorker(fromShell.url, name)).payload,
    );
    return;
  }
  const bytes = await fetchShellCapture(fromShell.url);
  await ingest(
    new File([bytes], name, { type: 'application/octet-stream' }),
    `已解析并导入分享进来的抓包数据（${name}）`,
  );
}
