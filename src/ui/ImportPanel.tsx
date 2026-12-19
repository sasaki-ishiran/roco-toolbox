import { useRef, useState } from 'react';
import { CATALOG_VERSION } from '../data/catalog';
import {
  backupFileName,
  buildBackup,
} from '../domain/backup';
import { shareToNative } from '../share/nativeShare';
import { useSnapshots } from './useSnapshots';
import { getTargetMode } from './targetModeStore';
import { getMotherPlan } from './motherPlanStore';
import { setImportMessage, useImportMessage } from './importMessageStore';
import { SourceNotice } from './SourceNotice';
import { isEavonOffline } from '../shared/eavonOffline';
import { importFileForOffline } from '../import/offlineFileImport';

/**
 * 「设置」里的数据与来源（2026-11-28 CLEAN2）。
 *
 * 数据入口收敛为「壳内采集 + 同账号登录同步」后，这里只保留：
 * - 导出（只做备份 / 排障，收在「更多」里）
 * - 数据来源署名（CC BY-SA 4.0 的合规要求）
 *
 * 文件导入入口（JSON / pcap）只在开发版（`import.meta.env.DEV`）与 eavon 离线自持包
 * （`VITE_EAVON_OFFLINE=1`）渲染；其它生产构建看不到入口。
 * 匿名统计开关已移到设置分组的「使用统计」一行（见 SettingsSection）。
 * 入库链路见 `src/import/captureIngest.ts`。
 */
export function ImportPanel() {
  const { snapshots } = useSnapshots();
  const dataMessage = useImportMessage();
  // 离线自持包没有登录 / 同步：导入入口必须开放，导出提示也不再说「换设备请登录同步」。
  const devImport = import.meta.env.DEV || isEavonOffline();
  const offlineOnly = !import.meta.env.DEV && isEavonOffline();
  // 导出是低频操作：默认收起，避免设置里一进来就是一排按钮
  const [moreOpen, setMoreOpen] = useState(false);
  const devInputRef = useRef<HTMLInputElement>(null);
  const [devMessage, setDevMessage] = useState<string | null>(null);
  const [devError, setDevError] = useState<string | null>(null);

  /**
   * 开发版 / 离线自持包的文件导入（2026-12-16 用户要求；离线包见 VITE_EAVON_OFFLINE）。
   * 其它生产构建里入口不渲染，本函数也不会被调用。
   * 解析 / 入库逻辑统一在 `importFileForOffline`（与「分享到小布助手」外部分享共用）。
   */
  const handleDevImport = async (file: File) => {
    setDevMessage(`正在导入 ${file.name}…`);
    setDevError(null);
    try {
      const result = await importFileForOffline(file, snapshots);
      setDevMessage(result.message);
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
      {devImport ? (
        <section className="rounded-2xl bg-white shadow-sm" data-testid="import-dev-json">
          <div className="space-y-2 px-3 py-3">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-medium text-slate-600">导入 JSON / pcap</p>
                <p className="text-xs text-ink-muted">
                  {offlineOnly
                    ? '离线版 · 支持备份 JSON、抓包 JSON 与 .pcap'
                    : '仅开发版 · 支持备份 JSON、抓包 JSON 与 .pcap'}
                </p>
              </div>
              <button
                type="button"
                data-testid="import-dev-json-button"
                onClick={() => devInputRef.current?.click()}
                className="min-h-[44px] shrink-0 rounded-lg border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700"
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
              {offlineOnly
                ? '导出只用于离线备份 / 排障；导入请在上方选文件（支持备份 JSON、抓包 JSON 与 .pcap）。'
                : '导出只用于离线备份 / 排障；本应用不能再导入，换设备请用同账号登录同步。'}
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
