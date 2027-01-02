package com.localdatatool.toolbox;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ContentResolver;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.content.pm.ApplicationInfo;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.os.SystemClock;
import android.provider.OpenableColumns;
import android.util.Log;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.JsResult;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

import androidx.annotation.RequiresApi;
import androidx.core.content.FileProvider;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.util.Collections;
import com.localdatatool.toolbox.capture.CaptureController;
import com.localdatatool.toolbox.capture.CaptureBridgePolicy;
import com.localdatatool.toolbox.capture.CaptureVpnService;
import com.localdatatool.toolbox.capture.BattleOverlayController;
import com.localdatatool.toolbox.capture.NativeDecodeHost;
import com.localdatatool.toolbox.capture.OverlayBus;
import com.localdatatool.toolbox.update.UpdateController;

/**
 * 「小布助手」的原生壳。只做三件事：
 *
 * 1. 用 WebView 打开线上网页 —— 所以以后改网页只要重新部署，不需要重装这个 APK；
 * 2. 注册成系统分享目标，让采集器的「分享」面板里出现「小布助手」；
 *    微信 / QQ 的「用其他应用打开」是 VIEW 意图（文件挂在 intent.data 上），也一并接住；
 * 3. 把分享进来的内容交给网页：JSON 直接把文本塞进去；抓包（PCAP）是二进制，
 *    走拦截请求让网页自己取字节，交给网页里已有的解析与导入流程。
 *
 * 另外必须挂一个 {@link WebChromeClient}：网页上的「导入抓包数据 / 导入备份」用的是
 * `<input type="file">`，没有它就调不到 onShowFileChooser（文件选择器根本不弹）；
 * 「重置导入数据」用的是 window.confirm()，没有 onJsConfirm 时**恒返回 false**，
 * 函数会在确认处直接早退，看起来就像按钮坏了。
 *
 * 网页侧的接收端在 src/share/nativeShare.ts。
 * 之所以做这个壳：安卓上浏览器版的分享目标（Web Share Target）必须由 Google 的
 * 服务器生成 WebAPK 才能生效，国行机器上这一步经常走不通，原生壳没有这个问题。
 */
public class MainActivity extends Activity {

    /**
     * 服务器地址：1.3 内测包默认测试站，连点版本号在测试站 / 正式站之间互切（2026-11-10）。
     *
     * <p>必须在 {@link #onCreate} 里创建：字段初始化器早于 {@code attachBaseContext}，
     * 此时 {@code this} 的 base context 还是 null，{@code getSharedPreferences} 会直接 NPE，
     * 表现为点图标立刻闪退（1.3.7 / versionCode 29 实测）。</p>
     */
    private ServerConfig serverConfig;

    /**
     * 允许留在 WebView 内导航的域名（含它的预览子域）。其余链接一律交给系统浏览器：
     * 页脚的 Wiki / CC BY-SA 外链是 {@code target="_blank"}，壳不接管就表现成「点了没反应」。
     *
     * <p>来源跟着 {@link ServerConfig#baseUrl()} 走：切到测试站后，
     * 站内导航与 JS 桥的允许来源都要是测试站，否则点内链会跳系统浏览器、
     * 采集桥也会因为 origin 不匹配而整段失效。</p>
     */
    private String siteHost() {
        return ServerConfig.hostOf(serverConfig.baseUrl());
    }

    /**
     * 网页从这个地址取分享进来的抓包。这个域名是假的、永远不会真的联网 ——
     * 壳在 shouldInterceptRequest 里把它拦下来直接返回字节。
     *
     * 用一个不同于站点的来源，是为了绕开网页自己的 Service Worker（它只接管同源请求）；
     * 响应也必须带上跨域头，否则网页那边取不到。
     * 必须与网页侧 src/share/nativeShare.ts 的 SHELL_CAPTURE_URL 保持一致。
     */
    private static final String CAPTURE_URL = "https://roco-share.invalid/capture.pcap";

    /** 网页底色，让状态栏那一条和页面看起来是一体的，同时避免加载时闪白 */
    private static final int PAGE_BACKGROUND = 0xFFF8FAFC;
    /** 单次分享的数据上限，超过就提示；正常采集数据只有几 MB */
    private static final int MAX_SHARE_BYTES = 32 * 1024 * 1024;

    /** 网页点「导入抓包数据 / 导入备份」时起的文件选择器 */
    private static final int REQUEST_FILE_CHOOSER = 1001;

    private WebView webView;
    /** API 33+ 预测性返回回调句柄（存为 Object，避免在 minSdk 23~32 上触碰新系统类校验）。 */
    private Object backInvokedCallback;
    private CaptureController collector;
    /** 战斗采集悬浮球（系统级，浮在游戏上方；2026-11-08） */
    private BattleOverlayController battleOverlay;
    /** 应用内更新：启动静默检查 + 网页「检查更新」手动检查（2026-11-08） */
    private UpdateController updater;
    /**
     * 启动后延迟几秒静默检查一次更新。
     * 等首屏渲染完再查，避免更新提示和页面加载抢焦点；无更新 / 失败都不打扰用户。
     */
    private final Runnable silentUpdateCheck = () -> {
        if (updater != null) updater.checkSilently();
    };
    /**
     * 后台实时刷新的心跳（2026-11-08）。
     *
     * 用户切到游戏后，工具箱页面不可见，WebView 会把 setTimeout / setInterval 节流到
     * 每分钟一次甚至暂停，悬浮球就会「有时候一直不刷新」。这里由原生每秒唤醒页面一次
     * （evaluateJavascript 不受页面定时器节流影响），网页侧再按需补一轮解析。
     *
     * 2026-11-10 修正触发条件：原来用的是 {@code !webView.isShown()}，但
     * {@link android.view.View#isShown()} 只检查视图树里的可见标记、不看窗口可见性，
     * Activity 退到后台后仍然返回 true，所以这个心跳在真机上**一次都没跑过**。
     * 现在改由 {@link #pageVisible}（onResume / onPause 维护）判断。
     */
    private final Handler liveTick = new Handler(Looper.getMainLooper());
    /**
     * 悬浮窗保底刷新（2026-11-29 R8）。
     *
     * 用户反馈「切到游戏后悬浮窗不刷新，要重开小布助手才恢复」：页面在游戏上方不可见时，
     * Chromium 会把网页自己的 {@code setInterval} 压到一分钟一次甚至暂停，整条
     * 「读采集状态 → 推面板」就停了。这里在**采集运行中**用原生定时器每 500ms 直接调
     * {@code window.__rocoOverlayTick()}（网页侧强制读一次采集状态 + 推一次面板），
     * {@code evaluateJavascript} 不受页面定时器节流影响。
     *
     * 采集停止 / Activity 销毁时停掉，不常驻；**不在 onPause 里停**——它本来就是给
     * 「切到游戏（Activity 已 onPause）」以后用的。
     */
    private static final long OVERLAY_TICK_MS = 500L;
    private final Handler overlayTick = new Handler(Looper.getMainLooper());
    private boolean overlayTickRunning;
    private final Runnable overlayTickTask = new Runnable() {
        @Override public void run() {
            // 采集已经停了：不再常驻，等下一次 startOverlayTick()（由主心跳按采集状态拉起）
            if (!CaptureVpnService.STATE.busy()) {
                overlayTickRunning = false;
                return;
            }
            overlayTickRunning = true;
            if (webView != null) {
                webView.evaluateJavascript(
                    "window.__rocoOverlayTick&&window.__rocoOverlayTick()", null);
            }
            overlayTick.postDelayed(this, OVERLAY_TICK_MS);
        }
    };
    /** Activity 是否在前台交互（onResume / onPause 维护；不能拿 webView.isShown() 代替）。 */
    private boolean pageVisible = true;
    // JS 桥对象必须由 Activity 强引用：WebView 内部对 addJavascriptInterface 的对象是弱引用，
    // 长时间停留 / 内存紧张时会被 GC，之后调用会报
    // 「Java bridge method can't be invoked on a non-injected object」（2026-11-19 用户实测）。
    private final ShareBridge shareBridge = new ShareBridge();
    private final UpdateBridge updateBridge = new UpdateBridge();
    private final ServerBridge serverBridge = new ServerBridge();
    private final PrefsBridge prefsBridge = new PrefsBridge();
    /**
     * 后台心跳间隔（2026-11-10）：
     * 采集进行中 250ms 唤醒一次，空闲 1200ms。真机日志显示 1200ms 心跳下每 5 秒只有 3~5 轮，
     * 因为页面不可见时网页自己的 setTimeout 会被系统压到 1s 以上，只有这个原生心跳能带动轮询。
     */
    private static final long LIVE_TICK_BUSY_MS = 250;
    private static final long LIVE_TICK_IDLE_MS = 1200;
    /**
     * 心跳回执超时（2026-11-28）：WebView 被冻结时 {@code evaluateJavascript} 会静默变成空操作，
     * 回调永远不来。连续这么久没有回执就认为页面已经不跑了，reload 一次自愈。
     */
    private static final long LIVE_TICK_REPLY_TIMEOUT_MS = 9_000L;
    /** 两次自愈 reload 的最小间隔：页面加载慢时不至于反复重建。 */
    private static final long LIVE_TICK_RELOAD_GAP_MS = 30_000L;
    /** 最近一次心跳回执（elapsedRealtime）；页面看不到时它停住就说明 JS 不跑了。 */
    private long lastLiveTickReplyAt;
    /** 上一次心跳自愈 reload 的时间，用来限流。 */
    private long lastLiveTickReloadAt;
    /** 上一轮心跳是否为「采集中」，用于采集开始 / 结束那一刻重置回执计时。 */
    private boolean liveTickBusy;
    /** 是否已经把 WebView 渲染进程提到 IMPORTANT，后台采集结束时用它恢复默认策略。 */
    private boolean rendererBoosted;
    private final Runnable liveTickTask = new Runnable() {
        @Override public void run() {
            boolean busy = CaptureVpnService.STATE.busy();
            long now = SystemClock.elapsedRealtime();
            // 悬浮窗保底刷新（2026-11-29 R8）：采集起就拉起，采集停就撤掉，不常驻
            if (busy) {
                startOverlayTick();
            } else {
                stopOverlayTick();
            }
            // 采集开始 / 结束那一刻重置回执计时：上一次采集留下的旧时间不能算到这一次头上
            if (busy != liveTickBusy) {
                liveTickBusy = busy;
                lastLiveTickReplyAt = now;
            }
            if (webView != null && !pageVisible && busy) {
                // 每轮复核一次渲染优先级（2026-11-10 保活）：渲染进程可能被系统换掉、
                // 也可能在重建后回到默认策略；只靠 onPause 那一次提升会永久丢掉保障。
                // 降级不在这里做，统一由采集停止流程（CaptureState.onIdle）触发。
                if (!rendererBoosted) applyRendererPriority(true);
                // 连续 9s 没有回执 = 页面 JS 已经不跑了（WebView 冻结 / 渲染进程卡死）。
                // 只 reload 不重建：页面重新加载后会重新注册 __rocoLiveTick，采集在 VpnService 里不中断。
                if (pageReady
                    && now - lastLiveTickReplyAt > LIVE_TICK_REPLY_TIMEOUT_MS
                    && now - lastLiveTickReloadAt > LIVE_TICK_RELOAD_GAP_MS) {
                    lastLiveTickReloadAt = now;
                    // 给新页面一个完整超时窗口，避免加载慢时被判定成又一次无回执
                    lastLiveTickReplyAt = now;
                    pageReady = false;
                    Log.w("RocoPerf", "WebView 心跳 " + LIVE_TICK_REPLY_TIMEOUT_MS
                        + "ms 无回执，已 reload 页面自愈");
                    try { webView.reload(); } catch (Exception ignored) { }
                }
                webView.evaluateJavascript("window.__rocoLiveTick&&window.__rocoLiveTick()", value ->
                    lastLiveTickReplyAt = SystemClock.elapsedRealtime());
            }
            liveTick.postDelayed(this, busy ? LIVE_TICK_BUSY_MS : LIVE_TICK_IDLE_MS);
        }
    };
    private boolean captureBridgeInstalled;
    /**
     * 服务自持解码接管期间被忽略的主页面战斗球推送次数（2026-12-07 S31）。
     * 只用于第一条日志 / 排障：说明防双推真的走到了，不是靠「主页面刚好没推」。
     */
    private int suppressedBattlePushes;
    private String collectedCaptureUrl;
    /** 等文件选择器回结果的回调；WebView 只认一次，回完必须置空 */
    private ValueCallback<Uri[]> filePathCallback;
    /** 分享进来的抓包字节，等网页来取 */
    private byte[] captureBytes;
    private String captureName;
    /** 分享进来的文本（JSON），加载完页面后直接注入 */
    private String textPayload;
    private String textName;
    /** 网页还没加载完时先攒着，加载完成后注入 */
    private boolean pageReady;
    /**
     * 本次分享是否已经交给网页。
     * 页面每次加载完成（含部署新版本后网页自己刷新）都会触发 onPageFinished，
     * 不加这个标记就会把同一份数据反复注入、反复导入一遍。
     */
    private boolean shareInjected;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        serverConfig = new ServerConfig(this);
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            // 调试构建允许用电脑的 chrome://inspect 看页面，排查真机问题时用得上
            WebView.setWebContentsDebuggingEnabled(true);
        }
        collector = new CaptureController(this, (name, url) -> {
            captureBytes = null; captureName = name; collectedCaptureUrl = url;
            textPayload = null; textName = null; shareInjected = false;
            injectPendingShare();
        });
        collector.setSiteOrigin(serverConfig.origin());
        battleOverlay = new BattleOverlayController(this);
        // 前台服务自持解码页（2026-12-02）只负责解码，窗口仍由这个控制器画：
        // 服务里的宿主通过 OverlayBus 把附近 / 战斗数据转过来（Activity 销毁时解绑）
        OverlayBus.bind(battleOverlay);
        // 采集停止 = 唯一需要撤销渲染进程提升的时机（2026-11-10）。
        // 不再用心跳里的 busy 判断做降级，避免一次闪断就把后台保障永久撤掉。
        CaptureVpnService.STATE.onIdle = () -> runOnUiThread(() -> {
            applyRendererPriority(false);
            // 采集停了：悬浮窗保底刷新也跟着停，不留常驻定时器（2026-11-29 R8）
            stopOverlayTick();
        });
        updater = new UpdateController(this);
        // 检查结果推给网页：「我的」页更新入口据此把「检查」切成「更新」并显示新版本号
        updater.setStatusListener((state, versionName, message) -> {
            if (webView == null) return;
            try {
                JSONObject detail = new JSONObject()
                    .put("state", state)
                    .put("versionName", versionName == null ? "" : versionName)
                    .put("message", message == null ? "" : message)
                    .put("currentVersion", BuildConfig.VERSION_NAME);
                webView.evaluateJavascript(
                    "window.__rocoUpdateStatus&&window.__rocoUpdateStatus(" + detail + ")", null);
            } catch (Exception ignored) {
                // 页面收不到状态不影响原生检查 / 更新流程
            }
        });
        configurePageWebView();
        setContentView(webView);
        registerBackInvokedCallbackIfSupported();
        applySystemBarsForOrientation();
        handleShareIntent(getIntent());
        // 1.5.4 身份救援：正式站没有身份时，先尝试把测试站 origin 里仍然有效的登录态搬过来，
        // 再加载页面；最多等 2.5 秒，失败直接照常加载，不阻塞启动。
        IdentityRescue.runIfNeeded(this, serverConfig, () -> {
            if (isFinishing() || isDestroyed() || webView == null) return;
            webView.loadUrl(serverConfig.baseUrl() + "/");
        });
        liveTick.postDelayed(liveTickTask, 1500);
        // 心跳回执基准：首轮之前先当「刚刚有回执」，避免刚启动就被判定成冻结
        lastLiveTickReplyAt = SystemClock.elapsedRealtime();
        // 首屏加载完再看有没有新版，避免更新弹窗和页面加载抢焦点
        liveTick.postDelayed(silentUpdateCheck, 3000);
    }

    /**
     * 横屏铺满：
     * - 隐藏状态栏 / 导航栏；用户从边缘滑动时才临时显示；
     * - 允许 WebView 画进刘海 / 挖孔区域（横屏时挖孔在屏幕右侧或左侧）；
     * - 竖屏恢复系统默认 insets，保持原来的白底状态栏页面。
     */
    private void applySystemBarsForOrientation() {
        Window window = getWindow();
        WindowInsetsControllerCompat controller =
            WindowCompat.getInsetsController(window, window.getDecorView());
        boolean landscape = getResources().getConfiguration().orientation
            == Configuration.ORIENTATION_LANDSCAPE;

        if (landscape) {
            WindowCompat.setDecorFitsSystemWindows(window, false);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                WindowManager.LayoutParams lp = window.getAttributes();
                lp.layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
                window.setAttributes(lp);
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                WindowManager.LayoutParams lp = window.getAttributes();
                lp.layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
                window.setAttributes(lp);
            }
            controller.setSystemBarsBehavior(
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            controller.hide(WindowInsetsCompat.Type.systemBars());
        } else {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                WindowManager.LayoutParams lp = window.getAttributes();
                lp.layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_DEFAULT;
                window.setAttributes(lp);
            }
            WindowCompat.setDecorFitsSystemWindows(window, true);
            controller.show(WindowInsetsCompat.Type.systemBars());
        }
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        // Manifest 已声明 orientation|screenSize，旋转时复用 Activity 与 WebView；
        // 窗口 insets 随方向重新应用，并让 WebView 按新视口重排。
        applySystemBarsForOrientation();
        if (webView != null) {
            webView.requestLayout();
            webView.postDelayed(() -> {
                if (webView == null) return;
                webView.requestLayout();
                webView.evaluateJavascript("window.dispatchEvent(new Event('resize'))", null);
            }, 120);
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        // 回到前台 / 下拉通知栏收起后，系统栏可能重新露面：重新按方向应用一次。
        if (hasFocus) applySystemBarsForOrientation();
    }

    /**
     * 网页主 WebView 的全部接线：设置、JS 接口、采集桥、WebViewClient / WebChromeClient。
     *
     * 抽成方法是为了渲染进程被系统回收后能新建一个 WebView 并复用同一套接线
     * （见 {@link #onRenderProcessGone}，2026-11-10 保活）。调用前必须已经给
     * {@link #webView} 赋好新实例。
     */
    private void configurePageWebView() {
        webView = new WebView(this);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        webView.setBackgroundColor(PAGE_BACKGROUND);
        // 网页「导出全部数据」改为分享：壳从这里把备份文本拿出去调起系统分享面板
        webView.addJavascriptInterface(shareBridge, "RocoShare");
        // 网页「设置 / 关于」页的「检查更新」入口（网页侧调用 window.RocoUpdate.check()）
        webView.addJavascriptInterface(updateBridge, "RocoUpdate");
        // 内测切服：读取 / 一键互切 / 恢复服务器地址（网页侧 window.RocoServer）
        webView.addJavascriptInterface(serverBridge, "RocoServer");
        // 跨环境共享的本地偏好（网页侧 window.RocoPrefs）：切站后教程进度跟着人走
        webView.addJavascriptInterface(prefsBridge, "RocoPrefs");
        installCaptureWebMessageBridge();
        webView.setWebViewClient(new WebViewClient() {
            /**
             * 渲染进程被系统回收：返回 true 表示壳自己处理，不返回 true 的话系统会直接杀掉进程。
             * 重建放到下一轮主线程做——这个回调正跑在即将被销毁的那个 client 里。
             */
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                liveTick.post(() -> rebuildAfterRenderProcessGone(view));
                return true;
            }

            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
                pageReady = false;
                collector.invalidatePage();
            }
            @Override
            public void onPageFinished(WebView view, String url) {
                collector.setPage(url);
                pageReady = true;
                injectPendingShare();
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                WebResourceResponse localCapture = collector.intercept(request.getUrl());
                if (localCapture != null) return localCapture;
                // 网页来取分享进来的抓包：直接把字节给它，不让它真的去联网
                if (captureBytes != null && CAPTURE_URL.equals(request.getUrl().toString())) {
                    Map<String, String> headers = new HashMap<>();
                    headers.put("Access-Control-Allow-Origin", "*");
                    headers.put("Cache-Control", "no-store");
                    return new WebResourceResponse(
                        "application/octet-stream", null, 200, "OK", headers,
                        new ByteArrayInputStream(captureBytes));
                }
                return null;
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                // 只处理主文档：子资源失败（包括取抓包）不该把整页顶掉
                if (request.isForMainFrame()) {
                    showMessage("打不开网页，请检查手机网络后重试。");
                }
            }

            /** 页面导航：本站继续在 WebView 里走，其余交系统浏览器（见 openExternalIfNeeded）。 */
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return openExternalIfNeeded(request.getUrl());
            }

            /** API 23 及以下只有这个旧签名（minSdk 23）。 */
            @SuppressWarnings("deprecation")
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return openExternalIfNeeded(Uri.parse(url));
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(
                WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                // 上一次的选择器还没回结果就又点了一次：先把上一次作废。
                // 不回的话 WebView 会一直等着它，之后再也弹不出来。
                cancelPendingFileChooser();

                filePathCallback = callback;
                try {
                    // 不直接用 params.createIntent()：网页的 accept 里混了 MIME 与扩展名
                    // （application/json、.pcap），部分机型的选择器会把整批文件都过滤掉，
                    // 表现成「一个文件都选不了」。放宽成任意文件最稳——
                    // 页面侧本来就会按魔数 / 内容自己分流并给出可读报错。
                    Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType("*/*");
                    if (params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
                        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                    }
                    startActivityForResult(Intent.createChooser(intent, "选择文件"), REQUEST_FILE_CHOOSER);
                    return true;
                } catch (Exception error) {
                    cancelPendingFileChooser();
                    showMessage("打不开文件选择器：" + error.getMessage());
                    return false;
                }
            }

            /**
             * 网页里的 window.confirm()。不实现这个回调时它会恒返回 false，
             * 于是「重置导入数据」在确认处直接早退——看起来就像按钮坏了。
             */
            @Override
            public boolean onJsConfirm(WebView view, String url, String message, JsResult result) {
                new AlertDialog.Builder(MainActivity.this)
                    .setTitle(getString(R.string.app_name))
                    .setMessage(message)
                    .setPositiveButton(android.R.string.ok, (dialog, which) -> result.confirm())
                    .setNegativeButton(android.R.string.cancel, (dialog, which) -> result.cancel())
                    .setOnCancelListener(dialog -> result.cancel())
                    .show();
                return true;
            }

            @Override
            public boolean onJsAlert(WebView view, String url, String message, JsResult result) {
                new AlertDialog.Builder(MainActivity.this)
                    .setTitle(getString(R.string.app_name))
                    .setMessage(message)
                    .setPositiveButton(android.R.string.ok, (dialog, which) -> result.confirm())
                    .setOnCancelListener(dialog -> result.cancel())
                    .show();
                return true;
            }

            @Override
            public void onPermissionRequest(PermissionRequest request) {
                // 这个网页不需要摄像头 / 麦克风；显式拒绝，别让默认行为以后变化时打开权限
                request.deny();
            }

            /**
             * {@code target="_blank"} 的链接不会走 shouldOverrideUrlLoading，而是来这里要一个新窗口。
             * 我们不开新窗口：用 hit-test 取到地址后交系统浏览器，返回 false 表示不创建。
             */
            @Override
            public boolean onCreateWindow(
                WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
                WebView.HitTestResult hit = view.getHitTestResult();
                String url = hit == null ? null : hit.getExtra();
                if (url != null) {
                    openExternalIfNeeded(Uri.parse(url));
                }
                return false;
            }
        });
    }

    private void installCaptureWebMessageBridge() {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
            || !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return;
        WebViewCompat.addWebMessageListener(webView, "RocoCaptureBridge",
            Collections.singleton(serverConfig.origin()), (view, message, sourceOrigin, isMainFrame, reply) -> {
                if (!CaptureBridgePolicy.allows(sourceOrigin.toString(), isMainFrame, serverConfig.origin())) return;
                String requestId = "";
                try {
                    JSONObject request = new JSONObject(message.getData());
                    requestId = request.getString("requestId");
                    String action = request.optString("action");
                    String id = request.has("id") ? request.optString("id", null) : null;
                    String result;
                    if ("getState".equals(action)) result = collector.getState();
                    else if ("inspectCapture".equals(action)) result = collector.inspectCapture();
                    else if ("startCapture".equals(action)) result = collector.startCapture(request.optString("mode", "full"));
                    else if ("stopCapture".equals(action)) result = collector.stopCapture();
                    else if ("openGame".equals(action)) result = collector.openGame();
                    else if ("importCapture".equals(action)) result = collector.importCapture(id);
                    // 网页导入成功后才回写「已导入」标记：自动清理时这类原包最先删（2026-12-04）
                    else if ("markCaptureImported".equals(action)) result = collector.markCaptureImported(id);
                    else if ("shareCapture".equals(action)) result = collector.shareCapture(id);
                    else if ("deleteCapture".equals(action)) result = collector.deleteCapture(id);
                    else if ("notifyRareAlert".equals(action)) result = collector.notifyRareAlert(
                        request.optString("title"), request.optString("body"));
                    // 系统悬浮窗：球浮在游戏上方，网页只推状态（2026-11-08）
                    else if ("updateBattleOverlay".equals(action)) {
                        if (NativeDecodeHost.isRunning()) {
                            // 球也由服务自持页供数（2026-12-07 S31）：主页面可能还活着/被压着，
                            // 不转发它的球状态，防两个数据源打架；宿主自己会持续推。
                            suppressedBattlePushes += 1;
                            if (suppressedBattlePushes == 1) {
                                Log.i("RocoPerf", "host 接管期间已忽略主页面的战斗球推送（防双推）");
                            }
                            result = "ok";
                        } else {
                            result = battleOverlay.update(readOverlay(request));
                        }
                    }
                    // 附近面板：地图 + 紧凑列表 + 可选的顶部命中区（2026-11-08）
                    else if ("updateNearbyOverlay".equals(action)) {
                        JSONObject nearby = readJson(request, "nearby");
                        if (NativeDecodeHost.isRunning()) {
                            // 服务自持解码接管期间（采集 + 已退后台），主页面可能还活着/被压着：
                            // 不转发它的数据，防两个数据源打架；宿主自己会推最新帧（2026-12-02）。
                            result = "ok";
                        } else if (OverlayBus.isStaleNearby(nearby)) {
                            // 刚回到前台：原生心跳会先把主页面的最后一帧强推一次；比宿主刚推的旧就丢弃，
                            // 等主页面解到新数据再接管，面板不会倒退（2026-12-02）
                            Log.i("RocoPerf", "主页面恢复后推来旧帧，已忽略（面板继续用宿主最后一帧）");
                            result = "ok";
                        } else {
                            result = battleOverlay.updateNearby(nearby);
                        }
                    }
                    else if ("requestOverlayPermission".equals(action)) result = battleOverlay.requestPermission();
                    else if ("canDrawOverlay".equals(action)) result = battleOverlay.canDraw() ? "true" : "false";
                    // 悬浮球隐藏 / 显示（1.3.6）：长按隐藏，附近页按钮恢复
                    else if ("setOrbHidden".equals(action)) result = battleOverlay.setOrbHidden(request.optBoolean("hidden", false));
                    else if ("readOrbHidden".equals(action)) result = battleOverlay.readOrbHidden() ? "true" : "false";
                    else throw new IllegalArgumentException("未知的采集操作");
                    reply.postMessage(new JSONObject().put("requestId", requestId).put("result", result).toString());
                } catch (Exception error) {
                    try { reply.postMessage(new JSONObject().put("requestId", requestId).put("error", CaptureVpnService.friendly(error)).toString()); }
                    catch (Exception ignored) { }
                }
            });
        captureBridgeInstalled = true;
        try (InputStream input = getAssets().open("capture-bridge.js")) {
            ByteArrayOutputStream text = new ByteArrayOutputStream();
            byte[] buffer = new byte[4096]; int length;
            while ((length = input.read(buffer)) != -1) text.write(buffer, 0, length);
            WebViewCompat.addDocumentStartJavaScript(webView, text.toString("UTF-8"), Collections.singleton(serverConfig.origin()));
        } catch (Exception error) { showMessage("无法加载本机采集入口：" + CaptureVpnService.friendly(error)); }
    }

    /**
     * 悬浮窗载荷既可能是 JSON 对象（新网页），也可能是 JSON 字符串（旧网页把 payload
     * 二次 stringify 了）。两种都收下，避免网页缓存旧版时球彻底不显示。
     */
    private static JSONObject readOverlay(JSONObject request) {
        return readJson(request, "overlay");
    }

    /** 悬浮窗载荷既可能是对象，也可能是二次 stringify 的字符串，两种都收。 */
    private static JSONObject readJson(JSONObject request, String key) {
        JSONObject object = request.optJSONObject(key);
        if (object != null) return object;
        String raw = request.optString(key, "");
        if (raw.isEmpty()) return null;
        try {
            return new JSONObject(raw);
        } catch (Exception ignored) {
            return null;
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        applySystemBarsForOrientation();
        // 回到前台：页面自己的定时器恢复，渲染进程回到默认策略
        pageVisible = true;
        // 前台由主页面解码，服务自持宿主退场（避免两份解码同时跑）——2026-12-02
        CaptureVpnService.stopBackgroundDecode();
        // 前台时页面不靠心跳回执判断存活，重置一次，避免后台旧时间导致回后台立刻 reload
        lastLiveTickReplyAt = SystemClock.elapsedRealtime();
        applyRendererPriority(false);
        // 用户可能刚去系统设置里授予了悬浮窗权限：回来时把还在采集的球重新画上
        if (battleOverlay != null) battleOverlay.onResume();
        // 用户可能刚从「安装未知应用」设置页回来：权限拿到就把已下载的包接着装上
        if (updater != null) updater.onResume();
    }

    @Override
    protected void onPause() {
        // 切到游戏 / 其它应用：页面定时器会被 WebView 节流，刷新交给原生心跳；
        // 同时把渲染进程提到 IMPORTANT，避免系统内存紧张（游戏在前台）时把它压缩 / 回收
        pageVisible = false;
        // 之后只看心跳回执判断页面是否还活着：从现在开始计时
        lastLiveTickReplyAt = SystemClock.elapsedRealtime();
        applyRendererPriority(true);
        // 采集进行中退到后台：交给服务自持解码（页面被冻结 / 渲染进程被回收也不停）。
        // 未授权悬浮窗或宿主起不来时宿主不接管，仍是现在的页面推送（2026-12-02）。
        if (CaptureVpnService.STATE.busy()) CaptureVpnService.startBackgroundDecode();
        super.onPause();
    }

    /**
     * 拉起悬浮窗保底刷新（2026-11-29 R8）。采集一开始就调，重复调用无害。
     * 页面此时可能还没加载完：网页侧 `__rocoOverlayTick` 不在时这一次是空操作，下一轮再来。
     */
    private void startOverlayTick() {
        if (overlayTickRunning) return;
        overlayTickRunning = true;
        overlayTick.removeCallbacks(overlayTickTask);
        overlayTick.postDelayed(overlayTickTask, OVERLAY_TICK_MS);
    }

    /** 停止悬浮窗保底刷新（采集停止 / Activity 销毁）。 */
    private void stopOverlayTick() {
        overlayTickRunning = false;
        overlayTick.removeCallbacks(overlayTickTask);
    }

    /**
     * 后台采集时把 WebView 渲染进程提到 IMPORTANT（2026-11-10 保活）。
     *
     * 1.4.0 真机日志（Redmi / Android 16）：游戏在前台时，主页面与地图两个 WebView 的 JS
     * 会在几分钟后一起停住（payload / parse 全为 0），而主线程心跳仍在输出 RocoPerf，
     * 切回应用立刻恢复——说明进程没被冻结，是渲染进程被降权 / 压缩。
     * 默认策略在页面不可见时把渲染进程降为 WAIVED；这里只在采集进行中提升，
     * 回到前台或采集结束时立刻恢复默认（BOUND + 不可见时让权）。
     */
    private void applyRendererPriority(boolean background) {
        if (webView == null || Build.VERSION.SDK_INT < 26) return;
        try {
            if (background && CaptureVpnService.STATE.busy()) {
                webView.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
                rendererBoosted = true;
            } else {
                webView.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_BOUND, true);
                rendererBoosted = false;
            }
        } catch (Exception ignored) {
            // 个别 WebView 版本不支持该策略：心跳仍然生效，不影响采集
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (collector != null && collector.activityResult(requestCode, resultCode)) return;
        if (requestCode != REQUEST_FILE_CHOOSER) {
            super.onActivityResult(requestCode, resultCode, data);
            return;
        }
        // 不管用户选没选，都必须回一次结果（取消时回 null），
        // 否则那个 <input type="file"> 会一直处于等待状态，之后再点都没反应
        if (filePathCallback != null) {
            filePathCallback.onReceiveValue(
                WebChromeClient.FileChooserParams.parseResult(resultCode, data));
            filePathCallback = null;
        }
    }

    @Override
    protected void onDestroy() {
        unregisterBackInvokedCallbackIfSupported();
        liveTick.removeCallbacks(liveTickTask);
        liveTick.removeCallbacks(silentUpdateCheck);
        // Activity 没了就别再往页面里打保底刷新（2026-11-29 R8）
        stopOverlayTick();
        cancelPendingFileChooser();
        // 采集停止回调持有 Activity：销毁时必须摘掉，否则泄漏
        CaptureVpnService.STATE.onIdle = null;
        if (collector != null) collector.destroy();
        if (updater != null) { updater.destroy(); updater = null; }
        // 悬浮窗必须在这里摘掉：Activity 没了还留着窗口会泄漏
        if (battleOverlay != null) {
            OverlayBus.unbind(battleOverlay);
            battleOverlay.destroy();
            battleOverlay = null;
        }
        // Activity 没了就没有窗口可画：服务里的解码宿主也一起释放，不留 1x1 孤儿窗口（2026-12-02）
        CaptureVpnService.stopBackgroundDecode();
        destroyPageWebView(webView);
        webView = null;
        super.onDestroy();
    }

    /**
     * 渲染进程被系统回收时的自愈（2026-11-10 保活）。
     *
     * <p>后台采集时渲染进程优先级已经提到 IMPORTANT，但内存真紧张时仍会被 LMK 收掉。
     * 死掉的 WebView 不能复用：{@code evaluateJavascript} 会静默变成空操作，
     * 表现为「悬浮窗还在、RocoPerf 还在打、payload 一直是 0」，只能重进页面才恢复。
     * 这里当场换一个新的 WebView 并重载页面，采集（在 VpnService 里）不中断。</p>
     *
     * <p>返回前必须把死掉的视图从窗口摘掉并销毁：死掉的 WebView 不能复用，
     * {@code evaluateJavascript} 会静默变成空操作。</p>
     */
    private void rebuildAfterRenderProcessGone(WebView dead) {
        if (isFinishing() || isDestroyed()) return;
        if (dead != null && dead.getParent() instanceof ViewGroup) {
            // 先从窗口里摘掉死掉的视图，再销毁；否则会留下一个无法绘制的窗口
            ((ViewGroup) dead.getParent()).removeView(dead);
        }
        destroyPageWebView(dead);
        // 重建：同一套接线 + 重设渲染优先级（新 WebView 默认是 BOUND）
        configurePageWebView();
        setContentView(webView);
        registerBackInvokedCallbackIfSupported();
        applySystemBarsForOrientation();
        rendererBoosted = false;
        if (!pageVisible) applyRendererPriority(true);
        pageReady = false;
        lastLiveTickReplyAt = SystemClock.elapsedRealtime();
        webView.loadUrl(serverConfig.baseUrl() + "/");
        showMessage("页面已被系统回收，已自动恢复显示");
    }

    /** 按标准序列销毁一个 WebView：摘 JS 接口 → 断页面 → 销毁（Activity 结束与渲染进程回收共用）。 */
    private void destroyPageWebView(WebView target) {
        if (target == null) return;
        try {
            target.removeJavascriptInterface("RocoShare");
            target.removeJavascriptInterface("RocoUpdate");
            target.removeJavascriptInterface("RocoServer");
            target.removeJavascriptInterface("RocoPrefs");
            if (captureBridgeInstalled) WebViewCompat.removeWebMessageListener(target, "RocoCaptureBridge");
            target.loadUrl("about:blank");
            target.removeAllViews();
            target.destroy();
        } catch (Exception ignored) {
            // 渲染进程已经死掉时这些调用可能抛错：忽略，视图本身随后会被 GC
        }
    }

    /**
     * 系统返回键 / 侧滑返回逐层拦截：
     * 网页侧（src/ui/historyBackStack.ts）已把浮层与二级页压入浏览器历史栈，
     * 只要 WebView 还能后退就交由 WebView 逐层关闭，避免直接 finish() 退出应用。
     */
    private boolean tryWebViewGoBack() {
        return BackNavigationPolicy.handleBack(webView == null ? null : new BackNavigationPolicy.WebBackTarget() {
            @Override
            public boolean canGoBack() {
                return webView != null && webView.canGoBack();
            }

            @Override
            public void goBack() {
                if (webView != null) {
                    webView.goBack();
                }
            }
        });
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        if (tryWebViewGoBack()) return;
        super.onBackPressed();
    }

    private void registerBackInvokedCallbackIfSupported() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && backInvokedCallback == null) {
            backInvokedCallback = Api33BackCompat.register(this, () -> {
                if (!tryWebViewGoBack()) {
                    finish();
                }
            });
        }
    }

    private void unregisterBackInvokedCallbackIfSupported() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && backInvokedCallback != null) {
            Api33BackCompat.unregister(this, backInvokedCallback);
            backInvokedCallback = null;
        }
    }

    @RequiresApi(Build.VERSION_CODES.TIRAMISU)
    private static final class Api33BackCompat {
        private Api33BackCompat() {
        }

        static Object register(Activity activity, Runnable onBack) {
            android.window.OnBackInvokedCallback callback = onBack::run;
            activity.getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, callback);
            return callback;
        }

        static void unregister(Activity activity, Object callback) {
            activity.getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(
                (android.window.OnBackInvokedCallback) callback);
        }
    }

    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        if (collector != null && collector.permissionsResult(requestCode)) return;
        super.onRequestPermissionsResult(requestCode, permissions, results);
    }

    /** 把等待中的文件选择回调作废（回 null），避免 WebView 一直等它。 */
    private void cancelPendingFileChooser() {
        if (filePathCallback == null) return;
        filePathCallback.onReceiveValue(null);
        filePathCallback = null;
    }

    /**
     * 本站（及其预览子域）的链接继续在 WebView 里走；其余一律交系统浏览器打开。
     *
     * @return true 表示已经接管，WebView 不要再导航到该地址。
     */
    private boolean openExternalIfNeeded(Uri uri) {
        if (uri == null) return false;
        String scheme = uri.getScheme();
        String host = uri.getHost();
        boolean internal =
            "https".equals(scheme)
                && host != null
                && (host.equals(siteHost()) || host.endsWith("." + siteHost()));
        if (internal || "about".equals(scheme)) return false;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (Exception error) {
            showMessage("打不开这个链接：" + error.getMessage());
        }
        return true;
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleShareIntent(intent);
    }

    /**
     * 接住分享或「用其他应用打开」进来的内容：
     * - SEND（系统分享面板 / 采集器的「分享」）：文件在 EXTRA_STREAM 上，没有文件时看 EXTRA_TEXT；
     * - VIEW（微信 / QQ 点开文件 →「用其他应用打开」）：文件在 intent.data 上。
     * 采集器的「分享文件」给的是抓包（二进制），必须按字节读 ——
     * 当文本读会把文件损坏。其余情况（JSON 等）按 UTF-8 文本处理。
     */
    @SuppressWarnings("deprecation")
    private void handleShareIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        boolean fromSend = Intent.ACTION_SEND.equals(action);
        boolean fromView = Intent.ACTION_VIEW.equals(action);
        if (!fromSend && !fromView) return;

        Uri stream = fromSend
            ? intent.getParcelableExtra(Intent.EXTRA_STREAM)
            : intent.getData();
        if (stream != null) {
            byte[] bytes;
            try {
                bytes = readBytes(stream);
            } catch (Exception error) {
                showMessage("无法读取分享的文件：" + error.getMessage());
                return;
            }
            String name = displayName(stream);
            collectedCaptureUrl = null;
            if (looksLikeCapture(bytes)) {
                captureBytes = bytes;
                captureName = name;
                textPayload = null;
                textName = null;
            } else {
                textPayload = decodeText(bytes);
                textName = name;
                captureBytes = null;
                captureName = null;
            }
        } else if (fromSend) {
            String text = intent.getStringExtra(Intent.EXTRA_TEXT);
            if (text == null || text.trim().isEmpty()) return;
            textPayload = text;
            textName = null;
            captureBytes = null;
            collectedCaptureUrl = null;
            captureName = null;
        } else {
            // VIEW 但没有文件（理论上不会有）：没东西可导入，正常打开网页就行
            return;
        }
        shareInjected = false;
        injectPendingShare();
    }

    /** 把分享到的内容交给网页；网页侧收到后会走它自己的解析与导入流程。 */
    private void injectPendingShare() {
        if (!pageReady || shareInjected) return;
        String script;
        if (captureBytes != null || collectedCaptureUrl != null) {
            String name = (captureName == null || captureName.isEmpty()) ? "capture.pcap" : captureName;
            script = "(function(){window.__rocoPendingShare={kind:'capture',name:" + JSONObject.quote(name)
                + ",url:" + JSONObject.quote(collectedCaptureUrl == null ? CAPTURE_URL : collectedCaptureUrl)
                + "};window.dispatchEvent(new Event('roco-share'));})()";
        } else if (textPayload != null) {
            script = "(function(){window.__rocoPendingShare={kind:'text',name:"
                + JSONObject.quote(textName == null ? "" : textName)
                + ",text:" + JSONObject.quote(textPayload)
                + "};window.dispatchEvent(new Event('roco-share'));})()";
        } else {
            return;
        }
        // 只交一次：清掉文本内容，抓包字节留着给 shouldInterceptRequest 取
        shareInjected = true;
        textPayload = null;
        textName = null;
        webView.evaluateJavascript(script, null);
    }

    /** 按文件头判断是不是抓包文件：经典 PCAP 与 PCAPNG 的几种魔数。 */
    private static boolean looksLikeCapture(byte[] bytes) {
        if (bytes.length < 4) return false;
        long magic = ((long) (bytes[0] & 0xFF) << 24)
            | ((long) (bytes[1] & 0xFF) << 16)
            | ((long) (bytes[2] & 0xFF) << 8)
            | (bytes[3] & 0xFF);
        return magic == 0xa1b2c3d4L   // 经典 PCAP，大端
            || magic == 0xd4c3b2a1L   // 经典 PCAP，小端（采集器默认输出的就是这种）
            || magic == 0xa1b23c4dL   // 经典 PCAP，纳秒，大端
            || magic == 0x4d3cb2a1L   // 经典 PCAP，纳秒，小端
            || magic == 0x0a0d0d0aL;  // PCAPNG（网页那边会给出可读的提示）
    }

    private static String decodeText(byte[] bytes) {
        return new String(bytes, StandardCharsets.UTF_8);
    }

    private byte[] readBytes(Uri uri) throws Exception {
        ContentResolver resolver = getContentResolver();
        InputStream input = resolver.openInputStream(uri);
        if (input == null) throw new IllegalStateException("分享的文件打不开");
        try {
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            byte[] buffer = new byte[65536];
            int total = 0;
            int read;
            while ((read = input.read(buffer)) != -1) {
                total += read;
                if (total > MAX_SHARE_BYTES) throw new IllegalStateException("文件超过 32 MB");
                output.write(buffer, 0, read);
            }
            return output.toByteArray();
        } finally {
            input.close();
        }
    }

    /** 取分享文件的原名（只用于界面提示，取不到不影响导入）。 */
    private String displayName(Uri uri) {
        Cursor cursor = null;
        try {
            cursor = getContentResolver().query(
                uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null);
            if (cursor != null && cursor.moveToFirst()) {
                int index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (index >= 0) return cursor.getString(index);
            }
        } catch (Exception ignored) {
            // 拿不到名字就用默认名
        } finally {
            if (cursor != null) cursor.close();
        }
        return null;
    }

    /** 用一条带重试链接的提示页取代当前页面。 */
    private void showMessage(String message) {
        pageReady = false;
        String html = "<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\">"
            + "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"></head>"
            + "<body style=\"margin:0;padding:24px;font-family:sans-serif;line-height:1.8;color:#334155\">"
            + "<h1 style=\"font-size:18px\">小布助手</h1>"
            + "<p>" + escapeHtml(message) + "</p>"
            + "<p><a href=\"" + serverConfig.baseUrl() + "/\">点这里重试</a></p>"
            + "</body></html>";
        webView.loadDataWithBaseURL(serverConfig.baseUrl() + "/", html, "text/html", "utf-8", null);
    }

    /**
     * 切服桥（网页侧 window.RocoServer，2026-11-10 补回）。
     *
     * <p>1.3.6 从这棵壳代码构建，但当时没有这个桥：网页连点版本号时
     * `serverBridge()` 拿不到 `window.RocoServer`，只能静默返回，
     * 表现就是「连点 5 次完全没反应」。</p>
     */
    private final class ServerBridge {
        @JavascriptInterface public String read() {
            try {
                return new JSONObject()
                    .put("current", serverConfig.baseUrl())
                    .put("defaultUrl", serverConfig.defaultUrl())
                    .put("productionUrl", serverConfig.productionUrl())
                    .toString();
            } catch (Exception error) {
                return "{\"current\":\"\",\"defaultUrl\":\""
                    + ServerConfig.DEFAULT_BASE_URL + "\",\"productionUrl\":\""
                    + ServerConfig.PRODUCTION_BASE_URL + "\"}";
            }
        }

        @JavascriptInterface public String apply(String url) {
            return applyServer(serverConfig.apply(url));
        }

        /** 一键互切（正式 ⇄ 测试）：自家地址直接写，不探活、不等网络。 */
        @JavascriptInterface public String toggle() {
            return applyServer(serverConfig.toggle());
        }

        @JavascriptInterface public String reset() {
            return applyServer(serverConfig.reset());
        }
    }

    /** 跨环境共享偏好（网页侧 window.RocoPrefs）：测试站 / 正式站共用一份教程进度。 */
    private final class PrefsBridge {
        private SharedPreferences prefs() {
            return getSharedPreferences("roco_prefs", MODE_PRIVATE);
        }

        @JavascriptInterface public String get(String key) {
            return prefs().getString(key, null);
        }

        @JavascriptInterface public void set(String key, String value) {
            prefs().edit().putString(key, value).apply();
        }

        @JavascriptInterface public void remove(String key) {
            prefs().edit().remove(key).apply();
        }
    }

    private String applyServer(ServerConfig.Result result) {
        if (result.ok && webView != null) webView.post(this::reloadWithServer);
        return result.toJson();
    }

    /**
     * 换站点：允许来源跟着换，只清 HTTP 缓存与历史记录。
     * 不清 WebStorage / Cookie，切回原站点还是原来的登录态与教程进度。
     */
    private void reloadWithServer() {
        if (webView == null) return;
        if (captureBridgeInstalled) {
            WebViewCompat.removeWebMessageListener(webView, "RocoCaptureBridge");
            captureBridgeInstalled = false;
        }
        collector.setSiteOrigin(serverConfig.origin());
        installCaptureWebMessageBridge();
        webView.clearCache(true);
        webView.clearHistory();
        webView.loadUrl(serverConfig.baseUrl() + "/");
    }

    private static String escapeHtml(String value) {
        return value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;");
    }

    /**
     * 网页「设置 / 关于」页的「检查更新」（2026-11-08）。
     *
     * 网页侧调用 `window.RocoUpdate.check()` 即可；壳负责请求远端清单、弹提示、
     * 下载 APK 并调起系统安装器。`version()` 供页面显示当前客户端版本。
     */
    private class UpdateBridge {
        @JavascriptInterface
        public void check() {
            runOnUiThread(() -> {
                if (updater != null) updater.checkManually();
            });
        }

        @JavascriptInterface
        public String version() {
            return BuildConfig.VERSION_NAME + " (" + BuildConfig.VERSION_CODE + ")";
        }
    }

    /** 网页「导出全部数据」→ 分享（1.1.4）：写缓存文件再经 FileProvider 交给系统分享面板。 */
    private class ShareBridge {
        /** 在当前线程（后台线程）准备好 Intent 后，切主线程弹系统分享面板。 */
        private void showChooser(Intent shareIntent, String fallbackText, Exception buildError) {
            runOnUiThread(() -> {
                try {
                    startActivity(
                        Intent.createChooser(shareIntent, "分享数据备份")
                            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                } catch (Exception chooserError) {
                    // FileProvider 异常降级：直接用文本分享（小备份够用，大备份可能被截断）
                    try {
                        Intent textIntent = new Intent(Intent.ACTION_SEND);
                        textIntent.setType("text/plain");
                        textIntent.putExtra(Intent.EXTRA_TEXT, fallbackText);
                        startActivity(
                            Intent.createChooser(textIntent, "分享数据备份")
                                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                    } catch (Exception fallbackError) {
                        showMessage("分享失败：" +
                            (buildError != null ? buildError.getMessage() : chooserError.getMessage()));
                    }
                }
            });
        }

        /** 网页调用：text 是完整备份 JSON，fileName 如「小布助手备份-2026-10-04.json」。 */
        @JavascriptInterface
        public void shareBackup(String text, String fileName) {
            if (text == null || text.length() == 0) return;
            Exception buildError = null;
            Intent shareIntent;
            try {
                // 文件名可能带路径分隔符，清洗成纯文件名
                String safeName = fileName == null || fileName.isEmpty()
                    ? "roco-backup.json"
                    : fileName.replaceAll("[/\\\\]", "_");
                File dir = new File(getCacheDir(), "share");
                if (!dir.exists() && !dir.mkdirs()) {
                    throw new IllegalStateException("缓存目录创建失败");
                }
                File file = new File(dir, safeName);
                try (FileOutputStream output = new FileOutputStream(file)) {
                    output.write(text.getBytes(StandardCharsets.UTF_8));
                }

                Uri uri = FileProvider.getUriForFile(
                    MainActivity.this, BuildConfig.APPLICATION_ID + ".fileprovider", file);
                Intent intent = new Intent(Intent.ACTION_SEND);
                intent.setType("application/json");
                intent.putExtra(Intent.EXTRA_STREAM, uri);
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                shareIntent = intent;
            } catch (Exception error) {
                buildError = error;
                Intent intent = new Intent(Intent.ACTION_SEND);
                intent.setType("text/plain");
                intent.putExtra(Intent.EXTRA_TEXT, text);
                shareIntent = intent;
            }
            showChooser(shareIntent, text, buildError);
        }
    }
}
