package com.localdatatool.toolbox.capture;

import android.content.Context;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Log;
import android.view.Gravity;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import com.localdatatool.toolbox.BuildConfig;
import com.localdatatool.toolbox.ServerConfig;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 前台服务自持解码宿主（2026-12-02）。
 *
 * <p>根因：悬浮窗的数据源挂在 Activity 的 WebView 页面上，页面被系统冻结 / 渲染进程被回收后，
 * 整条「读采集 → 解码 → 推悬浮窗」就停了，必须重开 App 触发页面重载才恢复。这里把解码运行时
 * 搬进已有的前台服务 {@link CaptureVpnService}：服务自持一个 1x1 的透明悬浮窗口 + WebView，
 * 加载站点 + {@code ?nativeDecoder=1}（最小模式），全程只做解码与推送，不渲染任何 UI。</p>
 *
 * <p>窗口必须真的可见（1x1、透明、不可触摸）Chromium 才不会把页面判为隐藏；再加
 * {@code setRendererPriorityPolicy(IMPORTANT, false)}，与竞品「前台服务里的解析运行时」等价。</p>
 *
 * <p>数据面：</p>
 * <ul>
 *   <li>{@code getState} / {@code inspectCapture}：直接读 {@link CaptureVpnService#STATE} 与采集
 *       目录，字段与主页面 {@link CaptureController} 一致（共用 {@link CaptureStateJson}）；</li>
 *   <li>{@link NativeCaptureUrls} 的 {@code /native/<token>} 地址由
 *       {@link WebViewClient#shouldInterceptRequest} 返回字节，语义与 Activity 页面的拦截器一致
 *       （增量 {@code ?from=N}、{@code X-Capture-From/Total/Generation}、长度与代次收口）；</li>
 *   <li>{@code updateNearbyOverlay} / {@code updateBattleOverlay}：经 {@link OverlayBus} 转给
 *       现有 {@link BattleOverlayController}，不另画一套窗口。</li>
 * </ul>
 *
 * <p>自愈：每 {@link NativeDecodePolicy#PROBE_MS} 用 {@code evaluateJavascript} 探测一次页面；
 * 死掉的 WebView 上 evaluateJavascript 会静默变成空操作，回调永远不来 —— 连续
 * {@link NativeDecodePolicy#PROBE_TIMEOUT_MS} 没回执就<b>重建</b> WebView（reload 对死对象是空操作）。
 * 页面加载失败（断网 / 5xx）按 3s→30s 退避重试。</p>
 *
 * <p>开关：只在采集进行中、Activity 退到后台时由 MainActivity 拉起；未授予「显示在其他应用上层」
 * 权限时直接不启动，行为与现在一致（AC-5）。</p>
 */
public final class NativeDecodeHost {

    private static final String TAG = "RocoPerf";
    private static final String PAGE_PARAM = "nativeDecoder";
    /** 与 MainActivity / capture-bridge.js 同一个桥名，网页侧只认 window.RocoCapture。 */
    private static final String BRIDGE = "RocoCaptureBridge";
    /** 1x1 窗口放在 (0,0)：FLAG_LAYOUT_IN_SCREEN 下这一像素落在状态栏后面，用户看不到。 */
    private static final int WINDOW_SIZE = 1;

    /** 当前真正接管的宿主；Activity 的桥据此决定要不要把 updateNearbyOverlay 让出去。 */
    private static volatile NativeDecodeHost running;

    private final Context context;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final WindowManager windowManager;
    private final String origin;
    private final String pageUrl;
    /** 浸泡回放（debug 专用，2026-12-02）：页面从 APK 资产取、不依赖线上部署 / 游戏 / VpnService。 */
    private final boolean soakMode;
    private final Map<String, CaptureSnapshot> grants = new ConcurrentHashMap<>();

    private FrameLayout windowView;
    private WebView webView;
    private boolean started;
    private long lastAckAt;
    private long attachedAt;
    private int retries;
    /** 「回执里没有 nativeDecoder 标记」只警告一次，避免每 5s 刷屏（旧缓存页面会命中）。 */
    private boolean probeWarned;
    /** 浸泡回放的计数：inspectCapture 轮数 / 收到的附近推送数（只在 soakMode 打印）。 */
    private int hostRounds;
    private int hostPushes;

    private final Runnable probeTask = this::probe;
    private final Runnable retryTask = this::retryLoad;
    private final Runnable soakLogTask = this::logSoakProgress;

    public NativeDecodeHost(Context context) {
        this(context, null, false);
    }

    /**
     * @param baseUrl  非空时用它代替 {@link ServerConfig#baseUrl()}（浸泡回放指向本地资产页）
     * @param soakMode true = 每 5s 打 {@code host round=/pushes=/bytes=}，并从 APK 资产提供页面
     */
    public NativeDecodeHost(Context context, String baseUrl, boolean soakMode) {
        Context app = context.getApplicationContext();
        this.context = app == null ? context : app;
        this.windowManager = (WindowManager) this.context.getSystemService(Context.WINDOW_SERVICE);
        ServerConfig server = new ServerConfig(this.context);
        String base = baseUrl == null || baseUrl.isEmpty() ? server.baseUrl() : baseUrl;
        this.origin = ServerConfig.originOf(base);
        this.pageUrl = base + "/?" + PAGE_PARAM + "=1";
        this.soakMode = soakMode;
    }

    /** 宿主是否正在接管（主页面桥用它防双推）。 */
    public static boolean isRunning() {
        return running != null;
    }

    /**
     * 调试 / 发包前 A/B 对比开关（方案 §6）：只在 debug 包里生效，
     * {@code adb shell settings put global roco_native_decoder 0} 可停用宿主，对比「页面推送」现状。
     * 正式包 {@code BuildConfig.DEBUG == false}，这段永远不生效。
     */
    private boolean disabledForDebug() {
        if (!BuildConfig.DEBUG) return false;
        try {
            String value = Settings.Global.getString(context.getContentResolver(), "roco_native_decoder");
            return value != null && "0".equals(value.trim());
        } catch (Exception ignored) {
            return false;
        }
    }

    /** 当前宿主；MainActivity / 服务只通过静态入口判断，不直接持有实例。 */
    public static NativeDecodeHost current() {
        return running;
    }

    /**
     * 拉起宿主。
     *
     * @return true = 已接管；false = 系统版本 / 悬浮窗权限 / WebView 任一不满足，调用方继续用页面推送
     */
    public boolean start() {
        if (Looper.myLooper() != Looper.getMainLooper()) {
            main.post(this::start);
            return true;
        }
        if (started) return true;
        if (Build.VERSION.SDK_INT < 26) {
            Log.i(TAG, "nativeDecoder 跳过：系统低于 Android 8，内置采集本身不可用");
            return false;
        }
        if (disabledForDebug()) {
            Log.i(TAG, "nativeDecoder 跳过：调试开关已关闭（settings put global roco_native_decoder 0）");
            return false;
        }
        if (!Settings.canDrawOverlays(context)) {
            Log.i(TAG, "nativeDecoder 跳过：未授予「显示在其他应用上层」");
            return false;
        }
        if (windowManager == null) {
            Log.w(TAG, "nativeDecoder 跳过：取不到 WindowManager");
            return false;
        }
        try {
            attachWindow();
            createWebView();
            started = true;
            running = this;
            hostRounds = 0;
            hostPushes = 0;
            lastAckAt = SystemClock.elapsedRealtime();
            main.postDelayed(probeTask, NativeDecodePolicy.PROBE_MS);
            if (soakMode) main.postDelayed(soakLogTask, NativeDecodePolicy.PROBE_MS);
            Log.i(TAG, "nativeDecoder 启动：" + pageUrl);
            return true;
        } catch (Exception | LinkageError error) {
            Log.w(TAG, "nativeDecoder 启动失败，继续用页面推送：" + CaptureVpnService.friendly(error));
            stop();
            return false;
        }
    }

    /** 释放窗口与 WebView（可重复调用）。 */
    public void stop() {
        if (Looper.myLooper() != Looper.getMainLooper()) {
            main.post(this::stop);
            return;
        }
        if (!started && windowView == null && webView == null) return;
        started = false;
        main.removeCallbacks(probeTask);
        main.removeCallbacks(retryTask);
        main.removeCallbacks(soakLogTask);
        destroyWebView(webView);
        webView = null;
        if (windowView != null) {
            try {
                windowManager.removeView(windowView);
            } catch (Exception ignored) {
                // 窗口已经被系统摘掉（权限被撤销 / 进程收尾）：忽略
            }
            windowView = null;
        }
        grants.clear();
        if (running == this) running = null;
        if (soakMode) Log.i(TAG, "host stop round=" + hostRounds + " pushes=" + hostPushes
            + " bytes=" + CaptureVpnService.STATE.savedBytes
            + " battle=" + OverlayBus.battlePublishes()
            + " battleAge=" + OverlayBus.battleAgeMs());
        Log.i(TAG, "nativeDecoder 已释放（窗口 + WebView）");
    }

    // ---------------------------------------------------------------- 窗口 / WebView

    private void attachWindow() {
        FrameLayout root = new FrameLayout(context);
        root.setBackgroundColor(Color.TRANSPARENT);
        WindowManager.LayoutParams params = new WindowManager.LayoutParams(
            WINDOW_SIZE, WINDOW_SIZE,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
                | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
                | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT);
        params.gravity = Gravity.TOP | Gravity.START;
        params.x = 0;
        params.y = 0;
        windowManager.addView(root, params);
        windowView = root;
    }

    /** 新建一个 WebView 并挂进 1x1 窗口（主线程；渲染进程被回收后也走这里）。 */
    private void createWebView() {
        WebView view = new WebView(context);
        try {
            WebSettings settings = view.getSettings();
            settings.setJavaScriptEnabled(true);
            // 网页的筛选 / 蹲守名单 / 悬浮窗开关都存在 localStorage：解码页要读到同一份配置
            settings.setDomStorageEnabled(true);
            view.setBackgroundColor(Color.TRANSPARENT);
            if (Build.VERSION.SDK_INT >= 26) {
                // 后台也保持 IMPORTANT：系统内存紧张（游戏在前台）时不优先压缩这个渲染进程
                view.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
            }
            installBridge(view);
            view.setWebViewClient(new HostClient());
            windowView.addView(view, new FrameLayout.LayoutParams(WINDOW_SIZE, WINDOW_SIZE));
            view.loadUrl(pageUrl);
        } catch (RuntimeException | LinkageError error) {
            // 建到一半失败（WebView 不支持采集桥 / 厂商 ROM 抛错）：先销毁新视图再往上抛，
            // 否则会泄漏一个没挂上的 WebView
            destroyWebView(view);
            throw error;
        }
        webView = view;
        attachedAt = SystemClock.elapsedRealtime();
        retries = 0;
        probeWarned = false;
    }

    /** 与 MainActivity 完全一致的两段注入：WebMessageListener + document-start 的 capture-bridge.js。 */
    private void installBridge(WebView view) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
            || !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            Log.w(TAG, "nativeDecoder 跳过：当前 WebView 不支持 WebMessageListener");
            throw new IllegalStateException("当前 WebView 不支持采集桥");
        }
        WebViewCompat.addWebMessageListener(view, BRIDGE, Collections.singleton(origin),
            (target, message, sourceOrigin, isMainFrame, reply) -> {
                if (!CaptureBridgePolicy.allows(sourceOrigin.toString(), isMainFrame, origin)) return;
                String requestId = "";
                try {
                    JSONObject request = new JSONObject(message.getData());
                    requestId = request.getString("requestId");
                    String action = request.optString("action");
                    String result;
                    if ("getState".equals(action)) result = state();
                    else if ("inspectCapture".equals(action)) result = inspectCapture();
                    // 悬浮窗：只转发数据，窗口仍归 Activity 的 BattleOverlayController
                    else if ("updateNearbyOverlay".equals(action)) {
                        hostPushes += 1;
                        result = OverlayBus.publishNearby(readJson(request, "nearby"));
                    }
                    else if ("updateBattleOverlay".equals(action)) result = OverlayBus.publishBattle(readJson(request, "overlay"));
                    // 其它动作（开始 / 停止采集、导入、分享、权限…）只属于主页面，这里一律不支持
                    else result = "unsupported";
                    reply.postMessage(new JSONObject().put("requestId", requestId).put("result", result).toString());
                } catch (Exception error) {
                    try {
                        reply.postMessage(new JSONObject().put("requestId", requestId)
                            .put("error", CaptureVpnService.friendly(error)).toString());
                    } catch (Exception ignored) {
                        // 回复通道已失效：这一条消息直接丢弃，下一轮探测会触发重建
                    }
                }
            });
        try (InputStream input = context.getAssets().open("capture-bridge.js")) {
            ByteArrayOutputStream text = new ByteArrayOutputStream();
            byte[] buffer = new byte[4096];
            int length;
            while ((length = input.read(buffer)) != -1) text.write(buffer, 0, length);
            WebViewCompat.addDocumentStartJavaScript(view, text.toString("UTF-8"), Collections.singleton(origin));
        } catch (Exception error) {
            Log.w(TAG, "nativeDecoder 桥脚本加载失败：" + CaptureVpnService.friendly(error));
        }
    }

    private void destroyWebView(WebView view) {
        if (view == null) return;
        try {
            WebViewCompat.removeWebMessageListener(view, BRIDGE);
        } catch (Exception ignored) {
            // 渲染进程已经死掉 / 桥没装上：忽略
        }
        try {
            if (view.getParent() instanceof ViewGroup) ((ViewGroup) view.getParent()).removeView(view);
        } catch (Exception ignored) {
            // 父容器已经没了
        }
        try {
            view.loadUrl("about:blank");
            view.removeAllViews();
            view.destroy();
        } catch (Exception ignored) {
            // 死掉的 WebView 销毁时可能抛错：视图本身随后会被 GC
        }
    }

    // ---------------------------------------------------------------- 自愈

    private void probe() {
        if (!started) return;
        WebView view = webView;
        long now = SystemClock.elapsedRealtime();
        if (NativeDecodePolicy.shouldRebuild(now, lastAckAt, attachedAt)) {
            Log.w(TAG, "nativeDecoder 页面 " + NativeDecodePolicy.PROBE_TIMEOUT_MS + "ms 无回执，重建 WebView");
            rebuild(view);
            return;
        }
        if (view != null) {
            try {
                // 顺带叫一次网页侧的保底心跳（解码 + 悬浮面板各一次）：页面可见时用不上，
                // 被系统压住时能补一轮，也是浸泡回放里 pushes 持续增长的来源
                view.evaluateJavascript(
                    "(function(){try{window.__rocoLiveTick&&window.__rocoLiveTick();"
                        + "window.__rocoOverlayTick&&window.__rocoOverlayTick()}catch(e){};"
                        + "return window.__rocoNativeProbe?window.__rocoNativeProbe():'no'})()",
                    value -> {
                        if (view != webView) return;
                        lastAckAt = SystemClock.elapsedRealtime();
                        if (value == null || !value.contains("ok")) {
                            if (!probeWarned) {
                                probeWarned = true;
                                Log.w(TAG, "nativeDecoder 页面回执里没有存活标记（旧缓存页面？）：" + value);
                            }
                        }
                    });
            } catch (Exception ignored) {
                // evaluateJavascript 在死掉的 WebView 上会抛 / 静默失败：交给下一轮探测判死
            }
        }
        main.postDelayed(probeTask, NativeDecodePolicy.PROBE_MS);
    }

    private void rebuild(WebView dead) {
        if (!started) return;
        main.removeCallbacks(probeTask);
        main.removeCallbacks(retryTask);
        destroyWebView(dead);
        if (webView == dead) webView = null;
        if (windowView == null) return;
        try {
            createWebView();
            lastAckAt = SystemClock.elapsedRealtime();
            main.postDelayed(probeTask, NativeDecodePolicy.PROBE_MS);
        } catch (Exception | LinkageError error) {
            Log.w(TAG, "nativeDecoder 重建失败：" + CaptureVpnService.friendly(error));
            scheduleRetry();
        }
    }

    private void retryLoad() {
        if (!started) return;
        WebView view = webView;
        if (view == null) {
            rebuild(null);
            return;
        }
        try {
            Log.i(TAG, "nativeDecoder 页面 reload（第 " + Math.max(1, retries) + " 次重试）");
            view.loadUrl(pageUrl);
            attachedAt = SystemClock.elapsedRealtime();
            lastAckAt = SystemClock.elapsedRealtime();
            probeWarned = false;
            // 这条路径可能来自「重建失败」：探测任务已经被摘掉了，重新挂上才有人判死
            main.removeCallbacks(probeTask);
            main.postDelayed(probeTask, NativeDecodePolicy.PROBE_MS);
        } catch (Exception | LinkageError error) {
            rebuild(view);
        }
    }

    private void scheduleRetry() {
        if (!started) return;
        retries += 1;
        long delay = NativeDecodePolicy.retryDelayMs(retries);
        main.removeCallbacks(retryTask);
        main.postDelayed(retryTask, delay);
        Log.i(TAG, "nativeDecoder 页面加载失败，第 " + retries + " 次重试将在 " + delay + "ms 后");
    }

    // ---------------------------------------------------------------- 网页桥

    private String state() {
        try {
            return CaptureStateJson.build(Build.VERSION.SDK_INT >= 26, CaptureVpnService.STATE,
                CaptureVpnService.files(context));
        } catch (Exception error) {
            return CaptureStateJson.failure(Build.VERSION.SDK_INT >= 26,
                "无法读取本机采集文件：" + CaptureVpnService.friendly(error));
        }
    }

    /** 与 {@link CaptureController#inspectCapture()} 同语义：实时快照 + 一次性读取 token。 */
    private String inspectCapture() throws Exception {
        CaptureState state = CaptureVpnService.STATE;
        synchronized (state) {
            if (!"capturing".equals(state.phase) || state.savedBytes <= 24 || state.fileId.isEmpty()) return "";
            File file = CaptureVpnService.files(context).require(state.fileId);
            // 滚动裁剪正在 rename 时文件会短暂变小：按实际长度截断快照，本轮直接跳过
            long size = Math.min(state.savedBytes, file.length());
            if (size <= 24) return "";
            CaptureSnapshot snapshot = new CaptureSnapshot(file, size, state.fileId);
            if (snapshot.size > CaptureFiles.MAX_BYTES) throw new IOException("采集快照尚未保存，请稍后重试");
            String token = NativeCaptureUrls.token();
            if (grants.size() > 20) grants.clear();
            grants.put(token, snapshot);
            hostRounds += 1;
            return new JSONObject().put("id", file.getName()).put("size", snapshot.size)
                .put("generation", state.generation)
                .put("url", NativeCaptureUrls.forToken(token)).toString();
        }
    }

    /**
     * 读本机原包字节 / 浸泡回放的页面资产。抓包只在 {@code /native/} 地址上生效，其余请求放行
     * （浸泡回放模式下，同源页面资产由 APK 里的 dist 提供）。
     * 语义与 {@link CaptureController#intercept(Uri)} 一致：unknown grant / 换会话 / 越界 → 404。
     */
    private WebResourceResponse intercept(Uri uri) {
        if (uri == null) return null;
        String token = NativeCaptureUrls.tokenOf(uri.toString());
        if (token != null) return interceptCapture(uri, token);
        return soakMode ? serveSoakAsset(uri) : null;
    }

    private WebResourceResponse interceptCapture(Uri uri, String token) {
        try {
            CaptureSnapshot grant = grants.get(token);
            if (grant == null) throw new IOException("unknown capture grant");
            CaptureFiles files = CaptureVpnService.files(context);
            if (!grant.session.isEmpty() && !grant.session.equals(CaptureVpnService.STATE.fileId)) {
                throw new IOException("expired capture session");
            }
            files.require(grant.file.getName());
            boolean live = !grant.session.isEmpty();
            CaptureReadRange range = CaptureReadRange.resolve(
                NativeCaptureUrls.from(uri.getQueryParameter("from")),
                grant.size, live,
                CaptureVpnService.STATE.savedBytes, grant.file.length(),
                CaptureVpnService.STATE.generation);
            Map<String, String> headers = new HashMap<>();
            // 跨域头跟随当前站点：测试站 / 自定义地址切服后网页才能读到（与 Activity 拦截器一致）
            headers.put("Access-Control-Allow-Origin", origin);
            headers.put("Cache-Control", "no-store");
            headers.put("Content-Length", Long.toString(range.total - range.from));
            headers.put("X-Capture-From", Long.toString(range.from));
            headers.put("X-Capture-Total", Long.toString(range.total));
            headers.put("X-Capture-Generation", Long.toString(range.generation));
            return new WebResourceResponse("application/octet-stream", null, 200, "OK", headers,
                grant.open(range.from, range.total));
        } catch (Exception error) {
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found",
                Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
        }
    }

    /**
     * 浸泡回放（debug 专用）：把 APK 里的 dist（构建时从 {@code dist/} 拷到
     * {@code src/debug/assets/soak-web}）当作站点返回，不依赖线上部署 / 网络。
     * 生产模式下这个方法永远不会被调用（{@code soakMode == false}）。
     */
    private WebResourceResponse serveSoakAsset(Uri uri) {
        String host = uri.getHost();
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(java.util.Locale.ROOT);
        int port = uri.getPort();
        boolean defaultPort = port == -1
            || ("https".equals(scheme) && port == 443)
            || ("http".equals(scheme) && port == 80);
        String pageOrigin = host == null ? "" : scheme + "://" + host + (defaultPort ? "" : ":" + port);
        if (host == null || !("https".equals(scheme) || "http".equals(scheme))
            || !origin.equals(pageOrigin)) return null;
        String path = uri.getPath();
        if (path == null || path.isEmpty() || "/".equals(path)) path = "/index.html";
        if (path.endsWith("/")) path += "index.html";
        if (path.startsWith("/")) path = path.substring(1);
        if (path.contains("..")) return notFound();
        InputStream input = openSoakAsset(path);
        String mime = mimeOf(path);
        if (input == null && mime == null) {
            // 没有扩展名的前端路由：退回 index.html
            input = openSoakAsset("index.html");
            mime = "text/html";
        }
        if (input == null) return notFound();
        Map<String, String> headers = new HashMap<>();
        headers.put("Access-Control-Allow-Origin", "*");
        headers.put("Cache-Control", "no-store");
        return new WebResourceResponse(mime == null ? "application/octet-stream" : mime, null,
            200, "OK", headers, input);
    }

    private InputStream openSoakAsset(String path) {
        try {
            return context.getAssets().open("soak-web/" + path);
        } catch (Exception error) {
            return null;
        }
    }

    private static WebResourceResponse notFound() {
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found",
            Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }

    private static String mimeOf(String path) {
        int dot = path.lastIndexOf('.');
        String ext = dot < 0 ? "" : path.substring(dot + 1).toLowerCase(java.util.Locale.ROOT);
        switch (ext) {
            case "html": return "text/html";
            case "js": case "mjs": return "application/javascript";
            case "css": return "text/css";
            case "json": case "webmanifest": case "map": return "application/json";
            case "svg": return "image/svg+xml";
            case "png": return "image/png";
            case "jpg": case "jpeg": return "image/jpeg";
            case "webp": return "image/webp";
            case "ico": return "image/x-icon";
            case "woff": return "font/woff";
            case "woff2": return "font/woff2";
            case "ttf": return "font/ttf";
            case "txt": return "text/plain";
            default: return null;
        }
    }

    /**
     * 浸泡回放每 5s 的存活证据：网页解码轮数（inspectCapture）、推送数、当前文件字节数，
     * 以及战斗球推送次数 / 最近一次距现在多久（2026-12-07 S31：球停更的回归指标）。
     */
    private void logSoakProgress() {
        if (!started) return;
        Log.i(TAG, "host round=" + hostRounds + " pushes=" + hostPushes
            + " bytes=" + CaptureVpnService.STATE.savedBytes
            + " battle=" + OverlayBus.battlePublishes()
            + " battleAge=" + OverlayBus.battleAgeMs());
        main.postDelayed(soakLogTask, NativeDecodePolicy.PROBE_MS);
    }

    /** 悬浮窗载荷既可能是 JSON 对象，也可能是二次 stringify 的字符串（与 MainActivity 同口径）。 */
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

    /** 只服务本宿主的 WebView：拦截抓包 + 加载失败退避 + 渲染进程回收自愈。 */
    private final class HostClient extends WebViewClient {

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            return intercept(request.getUrl());
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            if (view != webView) return;
            // 加载完成先当作「活着」，给自愈一个干净的起点（页面脚本还需要一点时间挂起来）
            lastAckAt = SystemClock.elapsedRealtime();
            retries = 0;
            Log.i(TAG, "nativeDecoder 页面加载完成：" + url);
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            // 只处理主文档：子资源失败（包括取抓包）不该把整页顶掉
            if (!request.isForMainFrame()) return;
            Log.w(TAG, "nativeDecoder 页面加载失败：" + error.getDescription());
            scheduleRetry();
        }

        @Override
        public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
            if (!request.isForMainFrame()) return;
            if (response == null || response.getStatusCode() < 400) return;
            Log.w(TAG, "nativeDecoder 页面返回 HTTP " + response.getStatusCode());
            scheduleRetry();
        }

        /**
         * 渲染进程被系统回收：返回 true 表示壳自己处理。放到下一轮主线程重建 ——
         * 这个回调正跑在即将被销毁的那个 client 里，死掉的 WebView 不能复用。
         */
        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            Log.w(TAG, "nativeDecoder 渲染进程被回收，重建 WebView");
            main.post(() -> rebuild(view));
            return true;
        }
    }
}
