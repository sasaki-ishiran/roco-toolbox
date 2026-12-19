import { beginImport, getImportOutcome, updateImportOutcome } from '../ui/importOutcomeStore';
import { isToolboxBackup, mergeSnapshots, parseToolboxBackup } from '../domain/backup';
import type { AccountSnapshot } from '../domain/parseBackup';
import { detectCaptureFormat } from '../pcap/readCaptureFile';
import { refreshSnapshots } from '../storage/snapshotStore';
import { writeSnapshots } from '../storage/snapshots';
import { setImportMessage } from '../ui/importMessageStore';
import { mergeMotherPlan } from '../ui/motherPlanStore';
import { adoptBackupTargetMode } from '../ui/targetModeStore';
import { ingestCaptureFiles } from './captureIngest';

export interface OfflineFileImportResult {
  /** 给界面显示的导入结果（「已合并 …」/「已导入 …：N 个账号」） */
  message: string;
  /** 本次入库涉及的快照（抓包：本次写入的账号；备份合并：合并后的全部快照）；失败会 throw，不会返回 null */
  imported: AccountSnapshot[] | null;
}

/**
 * 离线自持包（VITE_EAVON_OFFLINE=1）与开发版的「文件导入」共用逻辑
 * （2026-12-17 从 `ImportPanel.handleDevImport` 抽出，设置里选文件与「从别的 App 分享 / 用其他应用打开」走同一条链路）。
 *
 * 自动区分两类文件：
 * - 小布助手备份 JSON（type=roco-toolbox-backup）：合并导入（本地独有账号保留），并采用备份里的目标模式 / 收集计划；
 *   成功后写 `importMessage` 与导入结果（本机已保存 + 未开启云同步），外部分享后身份卡的 ImportOutcomeNotice 能看到结果；
 * - 抓包文件（.pcap 或抓包 JSON）：走 `ingestCaptureFiles`，按账号身份替换该账号快照（结果反馈由它自己写）。
 * 读不出来 / 格式不对时抛错：SyntaxError 留给调用方翻译成可读文案，其它 Error 直接可读。
 */
export async function importFileForOffline(
  file: File,
  snapshots: AccountSnapshot[],
  sourceLabel?: string,
): Promise<OfflineFileImportResult> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const format = detectCaptureFormat(bytes);
  if (format === 'pcapng') {
    throw new Error('这是 PCAPNG 格式的抓包，暂时只支持 .pcap：请在采集器里选择 .pcap 文件');
  }
  // .pcap 是二进制抓包：不经过 JSON 解析，直接交给采集链路按魔数解码（Worker 内解析）
  if (format === 'pcap') {
    const imported = await ingestCaptureFiles({ files: [file], snapshots, sourceLabel });
    if (!imported) {
      throw new Error(getImportOutcome().message ?? '抓包数据解析失败');
    }
    return { message: `已导入 ${file.name}：${imported.length} 个账号`, imported };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    throw new SyntaxError('invalid json');
  }
  if (isToolboxBackup(raw)) {
    const backup = parseToolboxBackup(raw);
    const merged = mergeSnapshots(snapshots, backup.accounts);
    await writeSnapshots(merged.snapshots);
    await refreshSnapshots();
    adoptBackupTargetMode(backup.targetMode);
    const addedPlan = mergeMotherPlan(backup.motherPlan ?? []);
    const message =
      `已合并 ${file.name}：新增 ${merged.added.length} · 更新 ${merged.updated.length} · 保留本地 ${merged.kept.length}` +
      (addedPlan > 0 ? ` · 新增计划 ${addedPlan}` : '');
    // 备份合并不走 ingestCaptureFiles：这里自己写共享提示与导入结果，供外部分享后的身份卡提示使用
    setImportMessage(message);
    const op = beginImport();
    updateImportOutcome(op, { local: 'saved', message, cloud: 'not-enabled' });
    return { message, imported: merged.snapshots };
  }
  const imported = await ingestCaptureFiles({
    files: [file],
    snapshots,
    readFile: async () => raw,
    sourceLabel,
  });
  if (!imported) {
    throw new Error(getImportOutcome().message ?? '抓包数据解析失败');
  }
  return { message: `已导入 ${file.name}：${imported.length} 个账号`, imported };
}
