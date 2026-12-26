import { useRef, useState } from 'react';
import { CATALOG_VERSION } from '../data/catalog';
import {
  backupFileName,
  buildBackup,
  isToolboxBackup,
  mergeSnapshots,
  parseToolboxBackup,
} from '../domain/backup';
import { shareToNative } from '../share/nativeShare';
import { useSnapshots } from './useSnapshots';
import { adoptBackupTargetMode, getTargetMode } from './targetModeStore';
import { getMotherPlan, mergeMotherPlan } from './motherPlanStore';
import { setImportMessage, useImportMessage } from './importMessageStore';
import { SourceNotice } from './SourceNotice';
import { writeSnapshots } from '../storage/snapshots';
import { refreshSnapshots } from '../storage/snapshotStore';
import { ingestCaptureFiles } from '../import/captureIngest';
import { getImportOutcome } from './importOutcomeStore';
import { detectCaptureFormat } from '../pcap/readCaptureFile';

/**
 * 「设置」里的数据与来源（2026-11-28 CLEAN2）。
 *
 * 数据入口收敛为「壳内采集 + 同账号登录同步」后，这里只保留：
 * - 导出（只做备份 / 排障，收在「更多」里；本应用不再提供文件导入）
 * - 数据来源署名（CC BY-SA 4.0 的合规要求）
 *
 * 匿名统计开关已移到设置分组的「使用统计」一行（见 SettingsSection）。
 * 文件导入 / 合并导入 / 导入历史 / 重置入口已删除，入库链路见 `src/import/captureIngest.ts`。
 */
export function ImportPanel() {
  const { snapshots } = useSnapshots();
  const dataMessage = useImportMessage();
  // 导出是低频操作：默认收起，避免设置里一进来就是一排按钮
  const [moreOpen, setMoreOpen] = useState(false);
  const devInputRef = useRef<HTMLInputElement>(null);
  const [devMessage, setDevMessage] = useState<string | null>(null);
  const [devError, setDevError] = useState<string | null>(null);

  /**
   * dev 版专用的文件导入（2026-12-16 用户要求）：生产构建里入口不渲染，本函数也不会被调用。
   * 自动区分两类 JSON：
   * - 小布助手备份（type=roco-toolbox-backup）：合并导入，本地独有账号保留，并采用备份里的目标模式 / 收集计划；
   * - 抓包文件（.pcap 或抓包 JSON）：走 `ingestCaptureFiles`，按账号身份替换该账号快照。
   */
  const handleDevImport = async (file: File) => {
    setDevMessage(`正在导入 ${file.name}…`);
    setDevError(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const format = detectCaptureFormat(bytes);
      if (format === 'pcapng') {
        throw new Error('这是 PCAPNG 格式的抓包，暂时只支持 .pcap：请在采集器里选择 .pcap 文件');
      }
      // .pcap 是二进制抓包：不经过 JSON 解析，直接交给采集链路按魔数解码（Worker 内解析）
      if (format === 'pcap') {
        const imported = await ingestCaptureFiles({ files: [file], snapshots });
        if (!imported) {
          throw new Error(getImportOutcome().message ?? '抓包数据解析失败');
        }
        setDevMessage(`已导入 ${file.name}：${imported.length} 个账号`);
        return;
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
        setDevMessage(
          `已合并 ${file.name}：新增 ${merged.added.length} · 更新 ${merged.updated.length} · 保留本地 ${merged.kept.length}` +
            (addedPlan > 0 ? ` · 新增计划 ${addedPlan}` : ''),
        );
        return;
      }
      const imported = await ingestCaptureFiles({
        files: [file],
        snapshots,
        readFile: async () => raw,
      });
      if (!imported) {
        throw new Error(getImportOutcome().message ?? '抓包数据解析失败');
      }
      setDevMessage(`已导入 ${file.name}：${imported.length} 个账号`);
    } catch (error) {
      setDevMessage(null);
      setDevError(
        error instanceof SyntaxError
          ? '文件格式无法识别：请选择 .pcap 抓包文件、抓包 JSON 或小布助手备份 JSON'
          : error instanceof Error
            ? error.message
            : '导入失败',
      );
    }
  };

  /** 导出：把本机全部账号数据打包，优先「分享」出去（网页 navigator.share / 壳 JS Bridge），
   *  不支持时兜底下载文件。2026-10-04 用户拍板：APK 里 blob 下载被 WebView 忽略，
   *  改为直接分享到 QQ/微信等。导出只用于备份与排障，换设备请用同账号登录同步。 */
  const handleExport = async () => {
    const backup = buildBackup(snapshots, {
      exportedAt: new Date().toISOString(),
      catalogVersion: CATALOG_VERSION,
      targetMode: getTargetMode(),
      motherPlan: getMotherPlan(),
    });
    const text = JSON.stringify(backup, null, 1);
    const fileName = backupFileName(backup.exportedAt);

    try {
      // 1) 壳 JS Bridge：调起系统分享面板（QQ/微信等）
      if (shareToNative(text, fileName)) {
        setImportMessage(`已发起分享 ${snapshots.length} 个账号的数据`);
        return;
      }
      // 2) 网页 Web Share API（手机浏览器）
      if (typeof navigator !== 'undefined' && navigator.share) {
        const file = new File([text], fileName, { type: 'application/json' });
        if (navigator.canShare?.({ files: [file] })) {
          await navigator.share({ files: [file], title: '小布助手数据备份' });
          setImportMessage(`已分享 ${snapshots.length} 个账号的数据`);
          return;
        }
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return; // 用户取消分享，什么都不提示
      // 分享失败（如权限）不打断，继续走下载兜底
    }

    // 3) 兜底：下载文件（桌面浏览器 / 不支持分享的环境）
    const blob = new Blob([text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(url);
    setImportMessage(`已导出 ${snapshots.length} 个账号的数据`);
  };

  return (
    <div className="space-y-3" data-testid="import-settings">
      {import.meta.env.DEV ? (
        <section className="rounded-2xl bg-white shadow-sm" data-testid="import-dev-json">
          <div className="space-y-2 px-3 py-3">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-medium text-slate-600">导入 JSON / pcap</p>
                <p className="text-xs text-ink-muted">仅开发版 · 支持备份 JSON、抓包 JSON 与 .pcap</p>
              </div>
              <button
                type="button"
                data-testid="import-dev-json-button"
                onClick={() => devInputRef.current?.click()}
                className="min-h-8 shrink-0 rounded-lg border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700"
              >
                选择文件
              </button>
            </div>
            <input
              ref={devInputRef}
              type="file"
              accept=".json,.pcap,.pcapng,application/json,application/vnd.tcpdump.pcap"
              className="hidden"
              data-testid="import-dev-json-input"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (!file) return;
                // 先让 handleDevImport 启动文件读取，再清空 input。
                // Android WebView 返回的是 content:// URI：清空 input 会释放该 URI 的读取授权，
                // 先清空会导致后续 file.arrayBuffer() 失败（JSON / pcap 都读不到）。
                const input = event.target;
                void handleDevImport(file).finally(() => {
                  input.value = '';
                });
              }}
            />
            {devMessage ? (
              <p className="break-all text-xs text-emerald-700" data-testid="import-dev-json-message">
                {devMessage}
              </p>
            ) : null}
            {devError ? (
              <p className="break-all text-xs text-red-600" data-testid="import-dev-json-error">
                {devError}
              </p>
            ) : null}
          </div>
        </section>
      ) : null}
      <section className="rounded-2xl bg-white shadow-sm" data-testid="import-more">
        <button
          type="button"
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen((open) => !open)}
          data-testid="import-more-toggle"
          className="flex min-h-[36px] w-full items-center justify-between px-3 text-left text-sm font-medium text-slate-500"
        >
          <span>更多（导出）</span>
          <span className="text-xs text-ink-muted" aria-hidden>
            {moreOpen ? '▲' : '▼'}
          </span>
        </button>
        {/* ANIM2 ③：常驻 DOM + data-open 切换 clip-path collapse（收起态 visibility:hidden 退出可聚焦树） */}
        <div
          className="roco-collapse-body px-3 pb-3"
          data-open={moreOpen ? 'true' : 'false'}
          aria-hidden={!moreOpen}
          data-testid="import-more-body"
        >
            <button
              type="button"
              data-testid="export-button"
              disabled={snapshots.length === 0}
              onClick={() => void handleExport()}
              className="flex min-h-[36px] w-full items-center justify-center rounded-lg border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700 disabled:text-slate-300"
            >
              导出全部数据
            </button>
            <p className="mt-1 text-xs text-ink-muted">
              导出只用于离线备份 / 排障；本应用不能再导入，换设备请用同账号登录同步。
            </p>
            {dataMessage ? (
              <p className="mt-1 text-xs text-emerald-700" data-testid="data-message">
                {dataMessage}
              </p>
            ) : null}
        </div>
      </section>

      <SourceNotice />
    </div>
  );
}
