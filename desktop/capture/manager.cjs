/**
 * 桌面版采集管理：维护「我的 · 游戏数据 → 本机采集」需要的状态与文件列表。
 *
 * 状态结构与安卓壳的 RocoCapture.getState() 完全一致（version 1），
 * 这样网页端 NativeCollectorPanel / 自动导入 / 附近雷达一行代码都不用改。
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const npcap = require('./npcap.cjs');

const MAX_FILES = 10;
/**
 * 自动清理时永远保留的最新原包数。
 * 与安卓壳 `android-shell/.../capture/CapturePrune.java` 的 KEEP_NEWEST 同口径（2026-12-06）。
 */
const KEEP_NEWEST = 3;
/** 已导入标记的后缀：安卓写 `capture-….pcap.imported`，PC 用同目录 sidecar、同名（2026-12-06） */
const IMPORTED_SUFFIX = '.imported';
const MAX_FILE_BYTES = 128 * 1024 * 1024;
/** 到上限后的可读原因：桌面端不做滚动裁剪，只能提示用户停止后重新开始 */
const CAP_MESSAGE = '已达 128MiB 上限，请停止后重新开始';

const ID_PATTERN = /^capture-(\d+)\.pcap$/;

class CaptureManager {
  constructor({ dir, settingsFile }) {
    this.dir = dir;
    this.settingsFile = settingsFile;
    this.origin = '';
    this.worker = null;
    this.phase = 'idle';
    this.message = '';
    this.packets = 0;
    this.bytes = 0;
    this.openedCount = 0;
    this.activeId = null;
    this.activePath = null;
    this.startedAt = 0;
    this.npcapError = '';
    this.settings = this.readSettings();
    fs.mkdirSync(this.dir, { recursive: true });
    try {
      this.npcapVersion = npcap.version();
      if (!this.npcapVersion) this.npcapError = '未找到 Npcap（wpcap.dll），请先安装 Npcap';
    } catch (cause) {
      this.npcapVersion = '';
      // 2026-11-28：区分「Npcap 没装」与「安装包缺原生模块」——
      // 后者以前也显示成「请安装 Npcap」，用户会白装一遍驱动（本机明明有 Npcap）。
      const message = cause instanceof Error ? cause.message : String(cause);
      this.npcapError = cause && cause.code === 'NPCAP_MISSING'
        ? '未找到 Npcap（wpcap.dll），请先安装 Npcap'
        : `内置抓包组件不可用：${message}`;
    }
  }

  readSettings() {
    try {
      return JSON.parse(fs.readFileSync(this.settingsFile, 'utf8')) || {};
    } catch {
      return {};
    }
  }

  writeSettings(next) {
    this.settings = { ...this.settings, ...next };
    try {
      fs.writeFileSync(this.settingsFile, JSON.stringify(this.settings, null, 2));
    } catch {
      /* 写不进去不影响采集 */
    }
  }

  /** 本地服务启动后由主进程告知，用来拼出可被 fetch 的抓包地址 */
  setOrigin(origin) {
    this.origin = origin;
  }

  get supported() {
    return !this.npcapError;
  }

  devices() {
    if (!this.supported) {
      return { ok: false, error: this.npcapError, devices: [], selected: null, version: '' };
    }
    try {
      const devices = npcap.listDevices();
      const selected = this.resolveDevice(devices);
      return { ok: true, error: '', devices, selected, version: this.npcapVersion };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error), devices: [], selected: null, version: this.npcapVersion };
    }
  }

  resolveDevice(devices) {
    const saved = this.settings.device;
    // 默认自动：一次打开所有物理 / 虚拟（如加速器 TAP）网卡，用户不用猜流量走哪块
    if (!saved || saved === 'auto') return 'auto';
    const picked = devices.find((device) => device.name === saved);
    if (!picked) return 'auto';
    // 旧版本（含测试）可能存过回环网卡：它抓不到游戏流量，直接退回自动
    if (/loopback/i.test(`${picked.name} ${picked.description}`)) {
      this.writeSettings({ device: 'auto' });
      return 'auto';
    }
    return saved;
  }

  selectDevice(name) {
    if (name === 'auto') {
      this.writeSettings({ device: 'auto' });
      return '';
    }
    const { devices } = this.devices();
    const picked = devices.find((device) => device.name === name);
    if (!picked) return '没有找到这块网卡，请刷新后重试';
    if (/loopback/i.test(`${picked.name} ${picked.description}`)) {
      return '回环网卡抓不到游戏流量，请选「自动」或对应的物理 / 加速器网卡';
    }
    this.writeSettings({ device: name });
    return '';
  }

  /** 自动 = 除回环外的所有网卡；手动 = 指定的一块 */
  devicesToOpen() {
    const { devices, error, selected } = this.devices();
    if (error) return { devices: [], error };
    if (selected && selected !== 'auto') return { devices: [selected], error: '' };
    return {
      devices: devices
        .filter((device) => !/loopback/i.test(`${device.name} ${device.description}`))
        .map((device) => device.name),
      error: devices.length === 0 ? '没有可用的网卡' : '',
    };
  }

  /** 文件名即 id，网页端据此拼 URL 与展示 */
  listFiles() {
    return this.readFiles().slice(0, MAX_FILES);
  }

  /** 目录里的全部原包（不截断），按开始时间从新到旧 */
  readFiles() {
    let names = [];
    try {
      names = fs.readdirSync(this.dir);
    } catch {
      return [];
    }
    return names
      .filter((name) => ID_PATTERN.test(name))
      .map((name) => {
        const file = path.join(this.dir, name);
        const stat = fs.statSync(file);
        return {
          id: name,
          name,
          size: stat.size,
          createdAt: Number(ID_PATTERN.exec(name)[1]) || stat.mtimeMs,
          // 只有 pcap 头的文件表示刚开始写就中断了，与安卓的 .incomplete 同义
          valid: name !== this.activeId && stat.size > 24,
        };
      })
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  /**
   * 数量软上限清理（2026-12-06）：与安卓壳 CapturePrune.selectForDeletion 同口径。
   *
   * 开始采集前若已完成原包已满 MAX_FILES，就按下面的顺序清理，用户不必先手动删：
   *   1. 先删最旧的「已导入」原包（数据已进工具箱，原包可丢）；
   *   2. 还不够再删最旧的未导入原包，但永远保留最新 KEEP_NEWEST 个。
   * 「够」= 数量回到 MAX_FILES 以下：安卓 CaptureFiles.create() 就是先 prune 到 9 个、
   * 再创建新文件补回第 10 个；不是一次删到只剩 3 个。
   * 只清已完成的 `.pcap`：正在写的（activeId）与未完成的（只剩 pcap 头，对应安卓的
   * `.incomplete`）一律不动。单个文件删不掉（被占用 / 已被移走）只记一条日志，继续清下一个。
   *
   * @returns {string[]} 实际删掉的文件名，按删除顺序（最旧的已导入在前）
   */
  pruneOldest() {
    const completed = this.readFiles().filter((file) => file.valid);
    if (completed.length < MAX_FILES) return [];
    const entries = completed.map((file) => ({ id: file.id, imported: this.imported(file.id) }));
    const removed = [];
    const deleted = new Set();
    let remaining = entries.length;
    // 删一个；删不掉不回退 remaining，下一轮继续试别的文件
    const drop = (index) => {
      const { id } = entries[index];
      try {
        this.removeFiles(id);
        removed.push(id);
        deleted.add(index);
        remaining -= 1;
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : String(cause);
        console.warn(`[capture] 自动清理原包失败，已跳过 ${id}：${message}`);
      }
    };
    // 列表从新到旧。1) 已导入的最旧优先（安卓第 1 条规则，不设「保留最新 3 个」下限）
    for (let index = entries.length - 1; index >= 0 && remaining >= MAX_FILES; index -= 1) {
      if (entries[index].imported) drop(index);
    }
    // 2) 还不够就删最旧的未导入，但永远保留最新 KEEP_NEWEST 个
    for (let index = entries.length - 1; index >= KEEP_NEWEST && remaining >= MAX_FILES; index -= 1) {
      if (deleted.has(index)) continue;
      drop(index);
    }
    return removed;
  }

  /** 已导入标记的 sidecar（与安卓同名：`capture-….pcap.imported`） */
  importedPath(id) {
    return path.join(this.dir, `${id}${IMPORTED_SUFFIX}`);
  }

  imported(id) {
    return fs.existsSync(this.importedPath(id));
  }

  /**
   * 标记「这个原包已导入工具箱」（2026-12-06，与安卓壳 CaptureFiles.markImported 同语义）。
   * 网页导入成功后会调它；满 10 个时先自动清理带标记的原包。重复标记幂等。
   */
  markImported(id) {
    if (!ID_PATTERN.test(id)) return '无效的采集文件';
    if (!fs.existsSync(path.join(this.dir, id))) return '采集文件不存在';
    try {
      fs.writeFileSync(this.importedPath(id), '1');
      return '';
    } catch {
      return '无法写入导入标记';
    }
  }

  /** 删原包连同它的 `.imported` sidecar（标记缺失 / 删不掉都不算失败） */
  removeFiles(id) {
    fs.unlinkSync(path.join(this.dir, id));
    try {
      fs.unlinkSync(this.importedPath(id));
    } catch {
      /* 没有标记，或标记已被清掉 */
    }
  }

  state() {
    const files = this.listFiles();
    const last = files[0];
    const state = {
      version: 1,
      supported: this.supported,
      phase: this.phase,
      message: this.message || (this.supported ? '准备采集' : this.npcapError),
      packets: this.packets,
      bytes: this.bytes,
      files,
    };
    // 让「采集进度 / 自动导入」能像安卓壳一样拿到增量读取所需的信息
    const session = this.activeId || (this.phase === 'idle' ? last?.id : undefined);
    if (session) {
      state.progressVersion = 1;
      state.fileId = session;
      state.savedBytes = this.activeId ? this.bytes : (files.find((file) => file.id === session)?.size ?? 0);
      // 桌面端不做滚动裁剪：超过上限时网页侧不能再整份判无效，必须带上真实原因
      if (state.savedBytes > MAX_FILE_BYTES) {
        state.capped = true;
        state.message = CAP_MESSAGE;
      }
    }
    return JSON.stringify(state);
  }

  inspect() {
    const id = this.activeId || this.listFiles().find((file) => file.valid)?.id;
    if (!id || !this.origin) return '';
    const file = path.join(this.dir, id);
    let size = 0;
    try {
      size = fs.statSync(file).size;
    } catch {
      return '';
    }
    // 超过上限不再提供增量读取入口（网页 worker 本身也拒绝 >128MiB）；
    // 状态里的 capped / message 负责把原因显示给用户。
    if (size <= 24 || size > MAX_FILE_BYTES) return '';
    return JSON.stringify({ id, size, url: `${this.origin}/capture/${id}` });
  }

  start() {
    if (!this.supported) return this.npcapError;
    if (this.phase !== 'idle' && this.phase !== 'failed') return '已经在采集了';

    const { devices, error } = this.devicesToOpen();
    if (error) return error;
    if (devices.length === 0) return '没有可用的网卡，请先安装 Npcap 并确认网络已连接';

    // 数量软上限（2026-12-06，与安卓 CapturePrune 同口径）：满 MAX_FILES 时先自动清理最旧的，
    // 不再因为「已有 10 个」把用户拦在门口。清理结果随成功响应回给网页，
    // 采集卡会显示「已自动清理 N 个旧原包」（与安卓壳同一套 JSON 协议）。
    const pruned = this.pruneOldest();
    if (this.readFiles().filter((file) => file.valid).length >= MAX_FILES) {
      // 旧文件全被占用、一个都没删掉：仍按旧行为拦住，避免原包无限增长
      return `最多保留 ${MAX_FILES} 个原包，请先删除旧的再开始`;
    }

    const id = `capture-${Date.now()}.pcap`;
    const file = path.join(this.dir, id);

    this.activeId = id;
    this.activePath = file;
    this.phase = 'starting';
    this.message = '正在打开网卡…';
    this.packets = 0;
    this.bytes = 0;
    this.startedAt = Date.now();

    const worker = new Worker(path.join(__dirname, 'worker.cjs'));
    this.worker = worker;
    worker.on('message', (message) => this.onWorkerMessage(message));
    worker.on('error', (error) => this.fail(error instanceof Error ? error.message : String(error)));
    worker.on('exit', () => {
      if (this.worker === worker) this.worker = null;
    });
    worker.postMessage({ type: 'start', devices, file, filter: npcap.DEFAULT_FILTER });
    return pruned.length > 0 ? JSON.stringify({ pruned }) : '';
  }

  onWorkerMessage(message) {
    if (!message || typeof message !== 'object') return;
    if (message.type === 'started') {
      this.phase = 'capturing';
      this.openedCount = message.opened || 0;
      this.message = `正在采集 · ${this.openedCount} 块网卡 · 请保持游戏连接`;
    } else if (message.type === 'stats') {
      this.packets = message.packets || 0;
      this.bytes = message.bytes || 0;
    } else if (message.type === 'error') {
      this.fail(message.message || '采集失败');
    } else if (message.type === 'stopped') {
      this.finish();
    }
  }

  stop() {
    if (this.phase !== 'capturing' && this.phase !== 'starting') return '当前没有在采集';
    this.phase = 'stopping';
    this.message = '正在保存本次采集…';
    this.startedAt = 0;
    try {
      this.worker?.postMessage({ type: 'stop' });
    } catch {
      this.finish();
    }
    return '';
  }

  finish() {
    this.phase = 'idle';
    this.message = '采集已停止，文件已保存';
    const finished = this.activeId;
    this.activeId = null;
    this.activePath = null;
    try {
      this.worker?.terminate();
    } catch {
      /* 已退出 */
    }
    this.worker = null;
    if (finished) {
      const file = path.join(this.dir, finished);
      try {
        this.bytes = fs.statSync(file).size;
      } catch {
        this.bytes = 0;
      }
    }
  }

  fail(message) {
    this.phase = 'failed';
    this.message = message;
    try {
      this.worker?.terminate();
    } catch {
      /* 已退出 */
    }
    this.worker = null;
    this.activeId = null;
    this.activePath = null;
  }

  delete(id) {
    if (!ID_PATTERN.test(id)) return '无效的采集文件';
    if (id === this.activeId) return '正在采集的文件不能删除';
    try {
      // 连同 .imported 标记一起清，别留下孤儿 sidecar
      this.removeFiles(id);
      return '';
    } catch {
      return '删除失败，文件可能已被移动';
    }
  }

  fileFor(id) {
    if (!ID_PATTERN.test(id)) return '';
    const file = path.join(this.dir, id);
    return fs.existsSync(file) ? file : '';
  }

  /** 进程退出前把正在写的文件收尾 */
  shutdown() {
    if (this.worker) {
      try {
        this.worker.postMessage({ type: 'stop' });
      } catch {
        /* 已退出 */
      }
    }
  }
}

module.exports = { CaptureManager, MAX_FILES, KEEP_NEWEST };
