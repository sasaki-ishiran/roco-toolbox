package com.localdatatool.toolbox.capture;

import android.app.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.net.*;
import android.os.*;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import com.localdatatool.toolbox.BuildConfig;
import com.localdatatool.toolbox.MainActivity;
import com.localdatatool.toolbox.R;
import java.io.*;
import java.net.InetAddress;
import java.util.*;
import java.util.concurrent.*;

/** Local VPN forwarding only; there is no upload client or game credential here. */
public final class CaptureVpnService extends VpnService {
    public static final String GAME_PACKAGE = "com.tencent.nrc";
    public static final String START = "com.localdatatool.toolbox.capture.START";
    public static final String STOP = "com.localdatatool.toolbox.capture.STOP";
    public static final CaptureState STATE = new CaptureState();
    private static final int NOTICE = 8195;
    private static final String CHANNEL = "local-game-capture";
    private final ArrayBlockingQueue<Packet> queue = new ArrayBlockingQueue<>(4096);
    private volatile boolean running, stopping, valid;
    private volatile String failure;
    private ParcelFileDescriptor tunnel;
    private Thread network, writer;
    private File capture;
    private CaptureFiles files;
    /** 当前服务实例：Activity 进出后台时通过静态入口请求拉起 / 释放自持解码宿主（2026-12-02）。 */
    private static volatile CaptureVpnService active;
    /** 前台服务自持解码宿主（采集中、Activity 在后台时接管；见 {@link NativeDecodeHost}）。 */
    private NativeDecodeHost decodeHost;
    private final Handler hostHandler = new Handler(Looper.getMainLooper());

    /**
     * debug 专用接线探针（armOnly，2026-12-02）：没有真实 VpnService 时，也让
     * MainActivity.onPause 走**同一条** {@link #startBackgroundDecode()} 拉起宿主，
     * 供设备浸泡覆盖「Activity → 服务 → host」这段接线。只由 src/debug 的浸泡入口注入。
     */
    public interface ArmOnlyFactory {
        NativeDecodeHost create();
    }

    private static volatile ArmOnlyFactory armOnlyFactory;
    private static volatile NativeDecodeHost armOnlyHost;

    /** 注入 / 清除 armOnly 宿主工厂；正式包（BuildConfig.DEBUG == false）里是空操作。 */
    public static void setArmOnlyFactoryForDebug(ArmOnlyFactory factory) {
        if (!BuildConfig.DEBUG) return;
        armOnlyFactory = factory;
        if (factory == null) armOnlyStop();
    }

    private static void armOnlyStart() {
        ArmOnlyFactory factory = armOnlyFactory;
        if (!BuildConfig.DEBUG || factory == null || armOnlyHost != null || !STATE.busy()) return;
        new Handler(Looper.getMainLooper()).post(() -> {
            if (armOnlyFactory != factory || armOnlyHost != null) return;
            try {
                NativeDecodeHost host = factory.create();
                if (host.start()) {
                    armOnlyHost = host;
                    Log.i("RocoPerf", "armOnly host started by MainActivity.onPause");
                }
            } catch (Exception | LinkageError error) {
                Log.w("RocoPerf", "armOnly host failed: " + friendly(error));
            }
        });
    }

    private static void armOnlyStop() {
        NativeDecodeHost host = armOnlyHost;
        if (host == null) return;
        armOnlyHost = null;
        host.stop();
    }

    public static CaptureFiles files(Context context) throws IOException {
        return new CaptureFiles(new File(context.getFilesDir(), "captures"));
    }
    /**
     * Activity 退到后台且采集仍在进行：拉起服务自持解码（2026-12-02）。
     *
     * <p>主页面被冻结 / 渲染进程被回收后解码就停，这是悬浮窗「5 分钟停更」的根因；
     * 服务里的宿主接替解码与推送，直到用户回到前台（{@link #stopBackgroundDecode()}）。</p>
     */
    public static void startBackgroundDecode() {
        CaptureVpnService service = active;
        if (service != null) service.hostHandler.post(service::startDecodeHost);
        else armOnlyStart();
    }
    /** 回到前台 / 采集结束：释放宿主，交回页面解码（采集结束时另由 {@link OverlayBus#hide()} 收起窗口）。 */
    public static void stopBackgroundDecode() {
        CaptureVpnService service = active;
        if (service != null) service.hostHandler.post(() -> service.stopDecodeHost(false));
        else armOnlyStop();
    }
    private void startDecodeHost() {
        if (Build.VERSION.SDK_INT < 26 || !STATE.busy()) return;
        if (decodeHost == null) decodeHost = new NativeDecodeHost(this);
        if (!decodeHost.start()) {
            // 未授权悬浮窗 / WebView 起不来：不接管，继续现有页面推送（AC-5 / 回滚口径）
            decodeHost = null;
        }
    }
    /** 释放宿主；{@code hide} = 采集结束，顺手把悬浮窗收起（后台页面可能来不及推 visible:false）。 */
    private void stopDecodeHost(boolean hide) {
        if (decodeHost != null) {
            decodeHost.stop();
            decodeHost = null;
        }
        if (hide) OverlayBus.hide();
    }
    @Override public void onCreate() {
        super.onCreate();
        active = this;
        if (Build.VERSION.SDK_INT >= 26) getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel(CHANNEL, "本机游戏采集", NotificationManager.IMPORTANCE_LOW));
    }
    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) { stopSelf(); return START_NOT_STICKY; }
        if (STOP.equals(intent.getAction())) { requestStop(null); return START_NOT_STICKY; }
        if (!START.equals(intent.getAction()) || running || network != null) return START_NOT_STICKY;
        if (Build.VERSION.SDK_INT < 26 || !"starting".equals(STATE.phase)) { stopSelf(); return START_NOT_STICKY; }
        try {
            Notification notice = notification("仅采集洛克王国游戏流量，点击返回小布助手");
            if (Build.VERSION.SDK_INT >= 34) startForeground(NOTICE, notice, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            else startForeground(NOTICE, notice);
            getPackageManager().getApplicationInfo(GAME_PACKAGE, 0);
            Builder builder = new Builder().setSession("小布助手 · 本机采集").setMtu(1500)
                .addAddress("10.215.173.2", 32).addAddress("fd66:646b::2", 128)
                .addRoute("0.0.0.0", 0).addRoute("::", 0)
                .addAllowedApplication(GAME_PACKAGE).setBlocking(false);
            ConnectivityManager cm = getSystemService(ConnectivityManager.class);
            LinkProperties properties = cm.getLinkProperties(cm.getActiveNetwork());
            List<InetAddress> dns = properties == null ? Collections.emptyList() : properties.getDnsServers();
            if (dns.isEmpty()) { builder.addDnsServer("223.5.5.5"); builder.addDnsServer("119.29.29.29"); }
            else for (InetAddress address : dns) builder.addDnsServer(address);
            files = files(this);
            capture = files.create();
            STATE.fileId = capture.getName();
            PcapWriter output = new PcapWriter(capture, CaptureFiles.MAX_BYTES, "battle".equals(STATE.mode));
            try {
                tunnel = builder.establish();
                if (tunnel == null) throw new IOException("未获得系统 VPN 授权，请重新开始");
            } catch (Exception error) { output.close(); throw error; }
            running = valid = true; stopping = false; failure = null;
            STATE.update("capturing", "采集中：请重新登录游戏，依次打开精灵仓库、背包与蛋仓，再回来停止保存");
            writer = new Thread(() -> writeLoop(output), "roco-pcap-writer");
            network = new Thread(this::networkLoop, "roco-vpn");
            writer.start(); network.start();
        } catch (Exception | LinkageError error) {
            closeTunnel(); STATE.update("failed", friendly(error));
            removeNotice(); stopDecodeHost(false); stopSelf();
        }
        return START_NOT_STICKY;
    }
    private void networkLoop() {
        try {
            String result = NativeTunnel.run(tunnel.getFd(), new NativeTunnel.Callback() {
                @Override public boolean onReady() { return running && !stopping; }
                @Override public boolean protectSocket(int fd) { return protect(fd); }
                @Override public void onPacket(byte[] data, boolean outgoing) {
                    if (!GamePacketFilter.shouldRecord(data)) return;
                    STATE.packet(data.length);
                    if (!queue.offer(new Packet(data, System.currentTimeMillis()))) requestStop("采集队列繁忙，发生丢包；原文件已保留，请重新采集");
                }
                @Override public void onNativeError(String message) { requestStop("转发失败：" + message); }
            });
            if (result != null && !result.isEmpty()) { failure = "转发失败：" + result; valid = false; }
        } catch (Exception | LinkageError error) { failure = friendly(error); valid = false; }
        finally {
            running = false;
            STATE.update("stopping", "正在排空队列并保存本机文件");
            closeTunnel();
            boolean interrupted = false;
            while (writer != null && writer.isAlive()) try { writer.join(); } catch (InterruptedException error) { interrupted = true; }
            if (interrupted) Thread.currentThread().interrupt();
            if (valid) try { files.complete(capture); } catch (IOException error) { failure = friendly(error); valid = false; }
            final String phase = valid ? "idle" : "failed";
            final String message = valid
                ? "已停止并保存原始文件，请点「解析并导入」；是否收齐以解析结果为准"
                : (failure == null ? "本次采集未完整保存，原文件已保留，请重新采集" : failure);
            // Finish on the service thread before exposing idle: an immediate restart
            // must not be discarded by the previous run's non-null thread guard.
            new Handler(Looper.getMainLooper()).post(() -> {
                network = writer = null;
                removeNotice(); stopSelf();
                STATE.update(phase, message);
                // 采集结束：先收起悬浮窗、再释放解码宿主（后台页面可能来不及推 visible:false）
                stopDecodeHost(true);
            });
        }
    }
    private void writeLoop(PcapWriter output) {
        boolean writable = true;
        long flushed = 0;
        long notified = 0;
        try {
            while (running || !queue.isEmpty()) {
                Packet packet = queue.poll(300, TimeUnit.MILLISECONDS);
                if (packet != null && writable && !output.append(packet.data, packet.time)) {
                    writable = false; requestStop("采集已达到 128MiB 上限，原文件已保留，请重新采集");
                }
                long now = System.currentTimeMillis();
                // 落盘快一点，网页 / 悬浮窗才能更快读到新帧；通知仍按 1 秒节流，避免系统限流
                if (now - flushed > 300) {
                    STATE.savedBytes = output.flushSnapshot();
                    // 战斗模式：超过 8MiB 就只保留最近 4MiB；返回的是裁剪后的真实大小
                    STATE.savedBytes = output.trimIfNeeded();
                    // 裁剪是整体重写：代次一起更新，网页读到代数变化就整份重读（2026-11-28，H01）
                    STATE.generation = output.generation();
                    flushed = now;
                }
                if (now - notified > 1000) {
                    notified = now;
                    String text = STATE.packets == 0 ? "等待游戏连接，请重新登录洛克王国"
                        : "已接收 " + STATE.packets + " 包 · " + String.format(Locale.ROOT, "%.2f MiB", STATE.bytes / 1048576.0)
                            + "，返回小布助手查看数据进度";
                    getSystemService(NotificationManager.class).notify(NOTICE, notification(text));
                }
            }
        } catch (Exception error) { requestStop("保存失败：" + friendly(error)); }
        finally { try { output.close(); } catch (IOException error) { failure = "保存失败：" + friendly(error); valid = false; } }
    }
    private void requestStop(String error) {
        if (error != null) { valid = false; failure = error; }
        stopping = true;
        if (network == null) {
            STATE.update(error == null ? "idle" : "failed", error == null ? "已取消采集" : error);
            removeNotice(); stopDecodeHost(true); stopSelf(); return;
        }
        STATE.update("stopping", "正在保存，请稍候");
        try { NativeTunnel.stop(); } catch (LinkageError ignored) { }
    }
    @Override public void onRevoke() { requestStop("系统 VPN 已被关闭或被其他应用替换，请重新采集"); }
    @Override public void onDestroy() {
        if (running) requestStop("采集服务被系统中止，原文件已保留");
        stopDecodeHost(false);
        if (active == this) active = null;
        super.onDestroy();
    }
    private void closeTunnel() { if (tunnel != null) { try { tunnel.close(); } catch (IOException ignored) { } tunnel = null; } }
    @SuppressWarnings("deprecation") private void removeNotice() {
        if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE);
        else stopForeground(true);
    }
    private Notification notification(String message) {
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        PendingIntent stop = PendingIntent.getService(this, 1, new Intent(this, CaptureVpnService.class).setAction(STOP), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new NotificationCompat.Builder(this, CHANNEL).setSmallIcon(R.drawable.ic_capture)
            .setContentTitle("小布助手 · 本机采集").setContentText(message).setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(open).addAction(0, "停止并保存", stop).build();
    }
    public static String friendly(Throwable error) {
        return error.getMessage() == null ? "无法完成本机采集，请重试" : error.getMessage();
    }
    private static final class Packet {
        final byte[] data; final long time;
        Packet(byte[] data, long time) { this.data = data; this.time = time; }
    }
}
