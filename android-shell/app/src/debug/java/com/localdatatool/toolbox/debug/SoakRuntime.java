package com.localdatatool.toolbox.debug;

import android.app.Activity;
import android.util.Log;

import com.localdatatool.toolbox.capture.BattleOverlayController;
import com.localdatatool.toolbox.capture.CaptureVpnService;
import com.localdatatool.toolbox.capture.NativeDecodeHost;
import com.localdatatool.toolbox.capture.OverlayBus;

/**
 * 浸泡回放的强引用持有者（debug 专用，2026-12-02）。
 *
 * <p>按 HOME 后 Activity 只是 stopped、不会 destroy；但保险起见把宿主 / 悬浮窗控制器 /
 * 回放线程都放静态字段里，避免被 GC 掉。{@link SoakService#onDestroy()} 统一收尾。</p>
 */
final class SoakRuntime {

    private static final String TAG = "RocoPerf";

    private static SoakReplay replay;
    private static BattleOverlayController controller;
    private static NativeDecodeHost host;
    private static Activity activity;

    private SoakRuntime() {}

    static synchronized void hold(
        SoakReplay nextReplay, BattleOverlayController nextController,
        NativeDecodeHost nextHost, Activity nextActivity
    ) {
        replay = nextReplay;
        controller = nextController;
        host = nextHost;
        activity = nextActivity;
    }

    /** 停宿主 / 收悬浮窗 / 停回放 / 结束入口 Activity（服务 onDestroy 调用，幂等）。 */
    static synchronized void stop() {
        // armOnly 模式下宿主由 CaptureVpnService 持有（模拟 MainActivity.onPause 接线）：
        // 先清工厂再释放，避免 Stop 之后又被拉起
        CaptureVpnService.setArmOnlyFactoryForDebug(null);
        CaptureVpnService.stopBackgroundDecode();
        if (host != null) {
            host.stop();
            host = null;
        }
        if (controller != null) {
            try {
                OverlayBus.unbind(controller);
            } catch (Exception ignored) {
                // 解绑失败不影响收尾
            }
            controller.destroy();
            controller = null;
        }
        if (replay != null) {
            replay.stop();
            replay = null;
        }
        Activity current = activity;
        activity = null;
        if (current != null) {
            try {
                current.finish();
            } catch (Exception ignored) {
                // Activity 已经不在了
            }
        }
        Log.i(TAG, "soak 清理完成");
    }
}
