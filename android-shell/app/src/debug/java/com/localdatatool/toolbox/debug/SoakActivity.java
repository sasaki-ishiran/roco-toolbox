package com.localdatatool.toolbox.debug;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.util.Log;

import com.localdatatool.toolbox.capture.BattleOverlayController;
import com.localdatatool.toolbox.capture.CaptureVpnService;
import com.localdatatool.toolbox.capture.NativeDecodeHost;
import com.localdatatool.toolbox.capture.OverlayBus;

/**
 * 浸泡回放入口（debug 专用，2026-12-02）。
 *
 * <p>由 {@code tools/test/overlay-soak.ps1} 显式启动，不依赖游戏 / VpnService / 登录：</p>
 * <ol>
 *   <li>拉起 {@link SoakService}（前台服务 + WakeLock）保证按 HOME 后不被回收；</li>
 *   <li>{@link SoakReplay} 把 fixture 拷进 captures 目录、让 STATE 进入 capturing，并每秒增长文件；</li>
 *   <li>绑定一个真实的 {@link BattleOverlayController}，再用浸泡模式启动 {@link NativeDecodeHost}
 *       （页面来自 APK 资产，抓包走 {@code /native/<uuid>} 拦截）。</li>
 * </ol>
 *
 * <p>无界面。脚本按 HOME 后 10 分钟里，宿主每 5s 打一行
 * {@code RocoPerf host round=N pushes=N bytes=...}，用 round 持续增长证明后台没被冻住。</p>
 */
public final class SoakActivity extends Activity {

    private static final String TAG = "RocoPerf";

    @Override protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Log.i(TAG, "soak 入口启动");
        startForegroundService(new Intent(this, SoakService.class).setAction(SoakService.START));
        try {
            String fixture = getIntent().getStringExtra("fixture");
            if (fixture == null || fixture.isEmpty()) fixture = "soak.pcap";
            int growKb = getIntent().getIntExtra("growKb", 32);
            boolean armOnly = getIntent().getBooleanExtra("armOnly", false);
            SoakReplay replay = SoakReplay.start(this, fixture, growKb);
            if (armOnly) {
                // 接线浸泡：不在这里建宿主，只把工厂注入 CaptureVpnService；
                // 由脚本再启动 MainActivity，按 HOME 后走真实的
                // MainActivity.onPause -> CaptureVpnService.startBackgroundDecode() -> host。
                final android.content.Context app = getApplicationContext();
                CaptureVpnService.setArmOnlyFactoryForDebug(
                    () -> new NativeDecodeHost(app, SoakReplay.ORIGIN, true));
                SoakRuntime.hold(replay, null, null, this);
                Log.i(TAG, "soak armOnly armed: waiting for MainActivity.onPause");
                return;
            }
            BattleOverlayController controller = new BattleOverlayController(this);
            OverlayBus.bind(controller);
            NativeDecodeHost host = new NativeDecodeHost(this, SoakReplay.ORIGIN, true);
            boolean started = host.start();
            Log.i(TAG, "soak host=" + started + " fixture=" + replay.name() + " bytes=" + replay.bytes());
            if (!started) {
                SoakRuntime.hold(replay, controller, null, this);
                SoakRuntime.stop();
                return;
            }
            SoakRuntime.hold(replay, controller, host, this);
        } catch (Exception | LinkageError error) {
            Log.e(TAG, "soak 启动失败：" + error);
            SoakRuntime.stop();
        }
    }
}
