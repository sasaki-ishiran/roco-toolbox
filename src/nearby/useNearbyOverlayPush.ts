import { useEffect, useRef, useState } from 'react';
import type { CollectorState } from '../collector/nativeCollector';
import { readCollectorState } from '../collector/nativeCollector';
import { useBattleTarget } from '../collector/battleTargetStore';
import { useCaptureFocus } from '../collector/captureFocusStore';
import { retainedNearbySnapshot, useNearbySnapshot } from '../collector/nearbyStore';
import { registerLiveTick } from '../collector/useCaptureProgress';
import { useNearbyFilter } from './nearbyFilterStore';
import { useNearbyTargets } from './nearbyTargetStore';
import { hasNearbyOverlayShell, pushNearbyOverlayToShell } from './overlayBridge';
import {
  readOverlayAppearance,
  subscribeOverlayAppearance,
} from './overlayAppearance';
import { resolveOverlayPanels } from './overlayMode';
import { buildNearbyOverlayPayload, mergeOverlayFields, type NearbyOverlayPayload } from './overlayPayload';
import { useNearbyOverlayPanelsManual } from './overlayPanels';
import { isRustBridgeReady } from '../shared/rustBridge';
import { useRustBridgeReady } from '../ui/useRustBridgeReady';

declare global {
  interface Window {
    /**
     * 安卓壳的悬浮窗保底刷新入口（2026-11-29 R8）。
     *
     * 页面不可见时 Chromium 会把 `setInterval` 压到一分钟一次甚至暂停，光靠网页自己的
     * 轮询，用户切到游戏后悬浮窗就会停在最后一帧。壳在采集运行中用原生定时器
     * （约 500ms）调这个函数，强制读一次采集状态并推一次面板，绕过定时器节流。
     * 网页版 / 旧壳不调它，也不影响任何东西。
     */
    __rocoOverlayTick?: () => void;
  }
}

/**
 * 推送节流（2026-11-10：800 → 500 → 250）。
 *
 * 节流窗口内不再直接丢帧：命中节流时记一个尾随补发，窗口一结束就推「最新」快照。
 * 所以最坏延迟 = 一轮解码 + 一个窗口，而不是随机丢掉几帧、让画面停在旧坐标上。
 * 250ms 与解码下限（useCaptureProgress 的 250ms）对齐，两边不会互相干等。
 */
const PUSH_INTERVAL_MS = 250;
/**
 * 采集状态轮询间隔（前台 / 后台同一档）。
 *
 * 2026-11-29（R8）：这里以前写着 `if (!document.hidden) read()`——用户切到游戏后网页处于
 * hidden，整条「读采集状态 → 解析 → 推送」直接停摆，悬浮窗就停在最后一帧，必须重开
 * App（页面变可见）才恢复。悬浮窗本来就是给「在游戏里」用的，后台必须继续刷新：
 * 定时器照常读，页面不可见时额外由安卓壳的 `__rocoOverlayTick` 强制补推
 * （Chromium 对隐藏页定时器有强节流，壳侧原生定时器不受影响）。
 */
const STATE_POLL_MS = 800;

/**
 * 安卓壳悬浮面板的推送生命周期（2026-11-08，应用级）。
 *
 * 之前推送只挂在「附近」页：从「我的」页发起采集时没有面板，切页即卸载、
 * 壳停在最后一帧，停采集也不会收起。现在挂在 App 上跟随采集状态：
 * - 采集中按节流推送最新附近数据；面板开关变化立即重推；
 * - 显示哪几块跟随采集模式（2026-11-29 AC-51）：切换采集模式也算配置变化，立即重推；
 * - 采集停止（含 stopping）推一次 `visible=false` 让壳收起；
 * - 页面卸载 / 重载时兜底推一次收起，避免壳停在最后一帧。
 *
 * 旧 APK 没有 `updateNearbyOverlay` 时整个 hook 不做事，网页不受影响。
 */
export function useNearbyOverlayPush(): void {
  const supported = hasNearbyOverlayShell();
  const bridgeReady = useRustBridgeReady();
  const [state, setState] = useState<CollectorState | null>(null);
  // 换局后旧会话的附近数据不再推给壳（O-9）；同一会话停更时保留最后一帧并标「已暂停」，
  // 不再像以前那样把 self / pets 清空导致窗口变空（2026-11-28）。
  const view = retainedNearbySnapshot(useNearbySnapshot(), state?.fileId);
  const snapshot = view?.snapshot ?? null;
  const paused = view?.paused === true;
  // 2026-11-29（AC-51）：显示哪几块跟随采集模式（未手动改过开关时），
  // 切模式必须立即重推，否则壳还按上一块渲染（战斗模式里画着跑图小地图）。
  const focus = useCaptureFocus();
  const manualPanels = useNearbyOverlayPanelsManual();
  // 列表口径与附近页共用同一份状态：顶部三档（含目标档）+ 战斗目标的维度筛选 + 蹲守名单
  const filter = useNearbyFilter();
  const target = useBattleTarget();
  const targets = useNearbyTargets();
  // 外观（主题/透明度/大小）变了也要立即重推并绕过内容判重；否则只改设置时
  // 旧壳还停在上一帧外观（2027-01-01 验收：悬浮窗外观实际没有生效）。
  const [appearance, setAppearance] = useState(readOverlayAppearance);
  useEffect(() => subscribeOverlayAppearance(() => setAppearance(readOverlayAppearance())), []);
  /** 读一次采集状态（安卓壳保底心跳 / 强制补推用）。 */
  const readState = useRef<(() => void) | null>(null);
  /** 安卓壳的保底心跳：读一次 + 推一次（`window.__rocoOverlayTick` 的实现）。 */
  const forceTick = useRef<(() => void) | null>(null);

  // 轮询采集状态：前台 / 后台都读（2026-11-29 R8，后台停读会让面板停在最后一帧）；
  // 不可见时定时器可能被 WebView 压到每分钟一次，安卓壳还会用原生心跳再调一次 read。
  useEffect(() => {
    if (!supported) return;
    let disposed = false;
    let reading = false;
    const read = () => {
      if (disposed || reading) return;
      reading = true;
      readCollectorState()
        .then((next) => {
          // 这个 hook 只关心「采集是不是在跑（phase）+ 采的是哪个文件（fileId）」。
          // 安卓壳每 500ms 调一次 __rocoOverlayTick 也会读一次，不做判等会让整个 App
          // 每秒跟着重渲染两次（2026-11-29 R8）。
          if (disposed) return;
          setState((prev) => (
            prev != null && next != null && prev.phase === next.phase && prev.fileId === next.fileId
              ? prev
              : next
          ));
        })
        .catch(() => { /* 读不到就保持上一帧，等下一次轮询 */ })
        .finally(() => { reading = false; });
    };
    readState.current = read;
    read();
    const timer = window.setInterval(read, STATE_POLL_MS);
    const unregisterTick = registerLiveTick(read);
    const onVisibility = () => read();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      disposed = true;
      readState.current = null;
      window.clearInterval(timer);
      unregisterTick();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [supported]);

  const capturing = state?.phase === 'capturing';

  const latest = useRef({ snapshot, hasKey: Boolean(snapshot?.hasKey), paused });
  latest.current = { snapshot, hasKey: Boolean(snapshot?.hasKey), paused };
  /** 尾随补发读的都是 ref：定时器触发时补推的一定是最新一帧，而不是排期那一刻的旧数据。 */
  const filterRef = useRef(filter);
  filterRef.current = filter;
  const targetRef = useRef(target);
  targetRef.current = target;
  const targetsRef = useRef(targets);
  targetsRef.current = targets;
  const pushed = useRef(false);
  const lastPushAt = useRef(0);
  /** 上一次真正推给壳的稳定内容签名（不含 perf / updatedAt），用于跳过无变化推送 */
  const lastPayloadSignature = useRef('');
  /**
   * 上一次推给壳的 payload：分帧解析时同一只精灵缺身高 / 体重 / 声音 / 性格要沿用上一帧
   * （2026-11-29 R8 / AC-54）。停止采集 / 换会话时清空，绝不把上一局的个体数据带进来。
   */
  const lastPayload = useRef<NearbyOverlayPayload | null>(null);
  /** 面板开关变化时强制补推一次配置（内容没变也要发） */
  const configNonce = useRef(0);
  const panelsSignature = useRef('');
  /** 尾随补发的定时器：同一时刻只排一个，重复排期没有意义。 */
  const pendingPush = useRef<number | null>(null);

  // 跟随采集状态推送（与页面是否挂载无关）
  useEffect(() => {
    if (!supported || !bridgeReady) return;
    // 面板实际显隐 = 手动设置优先，否则跟随采集模式；签名变化（含切换模式）立即重推一次
    const panels = resolveOverlayPanels(focus, manualPanels);
    const signature = `${panels.battle}-${panels.nearby}`;
    const panelsChanged = panelsSignature.current !== signature;
    panelsSignature.current = signature;
    if (panelsChanged) configNonce.current += 1;

    /**
     * 推一次 payload 给壳。
     * @param visible 面板是否可见（停止采集时推 false 让壳收起）
     */
    const push = (visible: boolean) => {
      if (pendingPush.current != null) {
        window.clearTimeout(pendingPush.current);
        pendingPush.current = null;
      }
      pushed.current = visible;
      lastPushAt.current = Date.now();
      const payload = buildNearbyOverlayPayload({
        capturing: visible,
        hasKey: latest.current.hasKey,
        snapshot: latest.current.snapshot,
        paused: latest.current.paused,
        filter: filterRef.current,
        target: targetRef.current,
        targets: targetsRef.current,
      });
      // 解析按帧到达：同一只精灵这一帧没带身高 / 体重 / 声音 / 性格时沿用上一帧的非空值，
      // 免得面板上这几个字段闪没（2026-11-29 R8 / AC-54）。
      const merged = visible ? mergeOverlayFields(lastPayload.current, payload) : payload;
      lastPayload.current = visible ? merged : null;
      // 补齐原生 HUD 战斗区扩展字段（kinds 含异色/奇异/污染/炫彩/体型/声音、mutation、悬浮球强提醒色 alertTone）
      const encounter = latest.current.snapshot?.encounter ?? null;
      const enrichedBattle = merged.battle
        ? {
            ...merged.battle,
            kinds: encounter?.kinds ?? [],
            mutation: encounter?.mutation ?? 0,
          }
        : null;
      const alertTone: 'green' | 'red' | null = enrichedBattle?.hitTarget
        ? 'green'
        : merged.alertTotal > 0
          ? 'red'
          : null;
      const shellPayload = {
        ...merged,
        battle: enrichedBattle,
        alertTone,
      };
      const battleSig = enrichedBattle
        ? [
            enrichedBattle.guardName, enrichedBattle.name, enrichedBattle.level,
            enrichedBattle.gender, enrichedBattle.nature, enrichedBattle.heightPct,
            enrichedBattle.weightPct, enrichedBattle.voiceDb, enrichedBattle.bodyKinds,
            enrichedBattle.kinds, enrichedBattle.mutation, enrichedBattle.hitTarget,
          ]
        : null;
      // 数据没变化就不推：以前 250ms 无条件推，实体堆积时每次都让壳重建地图（2026-11-12）
      const fields = JSON.stringify([
        visible, configNonce.current, merged.paused, merged.pets, merged.mapPets, merged.self,
        merged.scene, merged.total, merged.matched, merged.alertTotal, merged.rareTotal,
        battleSig, alertTone,
        appearance,
      ]);
      if (fields === lastPayloadSignature.current) return;
      lastPayloadSignature.current = fields;
      void pushNearbyOverlayToShell(shellPayload);
    };

    // 壳的保底心跳：先读一次采集状态（采集是不是已经停了），再立刻走一次推送。
    // 只绕过 250ms 节流窗口、仍走推送的内容判重：数据没变时重复推只会让面板白重绘。
    // 读是异步的，这一轮推的是「此刻最新的快照」，读回来的状态变化会再触发一次常规推送。
    forceTick.current = () => {
      readState.current?.();
      if (pushed.current) push(true);
    };

    /**
     * 尾随补发（2026-11-10）：节流窗口内又来新帧时不丢，排一个「窗口结束」的补推。
     * 补推走 push()、读最新 ref，等于把窗口内所有帧压成最后一帧——最坏多等一个窗口，
     * 但绝不会出现「这一帧被丢掉、画面停在旧坐标」。
     */
    const scheduleTrailing = () => {
      if (pendingPush.current != null) return;
      const wait = Math.max(0, PUSH_INTERVAL_MS - (Date.now() - lastPushAt.current));
      pendingPush.current = window.setTimeout(() => {
        pendingPush.current = null;
        // 期间已停止采集 / 页面卸载：不要再把面板推回来
        if (!pushed.current) return;
        push(true);
      }, wait);
    };

    if (!capturing) {
      // 停止采集：必须显式推一次收起（没推过就不用推）
      if (pushed.current) push(false);
      return;
    }
    // 第一次推、或开关变化立即推；其余按节流（命中节流时排尾随补发，不丢帧）
    if (pushed.current && !panelsChanged) {
      if (Date.now() - lastPushAt.current < PUSH_INTERVAL_MS) {
        scheduleTrailing();
        return;
      }
    }
    push(true);
  }, [supported, bridgeReady, capturing, paused, snapshot, focus, manualPanels, filter, target, targets, appearance]);

  // 页面卸载 / 重载兜底收起，避免壳停在最后一帧
  useEffect(() => {
    if (!supported) return;
    const hide = () => {
      // 收起后清掉上一帧：下一次采集的第一帧不能被上一局的身高 / 体重 / 性格污染
      lastPayload.current = null;
      if (!pushed.current) return;
      pushed.current = false;
      if (!isRustBridgeReady()) return;
      void pushNearbyOverlayToShell(buildNearbyOverlayPayload({
        capturing: false,
        hasKey: latest.current.hasKey,
        snapshot: latest.current.snapshot,
      }));
    };
    window.addEventListener('pagehide', hide);
    return () => {
      window.removeEventListener('pagehide', hide);
      hide();
      forceTick.current = null;
      // 卸载后尾随补发不能再把面板推回来
      if (pendingPush.current != null) {
        window.clearTimeout(pendingPush.current);
        pendingPush.current = null;
      }
    };
  }, [supported]);

  /**
   * 安卓壳的保底刷新入口（2026-11-29 R8）。
   *
   * 壳在采集运行中用原生定时器（约 500ms）调 `window.__rocoOverlayTick()`：
   * 不受隐藏页定时器节流影响，强制读一次采集状态并推一次面板。
   * 网页版 / 旧壳不会调它；卸载时删掉，避免指向已卸载组件的 ref。
   */
  useEffect(() => {
    if (!supported || typeof window === 'undefined') return;
    window.__rocoOverlayTick = () => { forceTick.current?.(); };
    return () => { delete window.__rocoOverlayTick; };
  }, [supported]);
}
