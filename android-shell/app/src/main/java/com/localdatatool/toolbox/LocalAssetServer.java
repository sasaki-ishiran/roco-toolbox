package com.localdatatool.toolbox;

import android.content.Context;
import android.content.res.AssetManager;
import android.util.Log;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * eavon 本地独立版的内置静态页面服务 + 本地 /api 桩。
 *
 * <p>只监听回环地址 {@code 127.0.0.1:4173}，不发起任何外部网络连接、不解析外部域名：
 * <ul>
 *   <li>{@code /api/health}（GET/HEAD）：返回本地 200 {@code {"ok":true,"local":true,"mode":"local-only"}}；</li>
 *   <li>其余 {@code /api}、{@code /api/*}：立即返回本地 503 JSON（code=LOCAL_ONLY），
 *       不提供账号、云同步、集市、积分、埋点上报等联网能力；</li>
 *   <li>其它路径：从 APK assets 的 {@code www/} 提供前端静态文件（GET/HEAD、Range、MIME、
 *       SPA fallback、防目录穿越）。</li>
 * </ul>
 *
 * <p>进程级常驻：{@link #start(Context)} 幂等，只持有 Application 级 AssetManager，不持有
 * Activity；Activity 销毁/重建不停止服务，线程均为守护线程，随进程结束释放。</p>
 */
final class LocalAssetServer {

    private static final String TAG = "LocalAssetServer";
    static final String HOST = "127.0.0.1";
    static final int PORT = 4173;
    private static final String ASSET_ROOT = "www/";
    private static final int MAX_LINE_BYTES = 8192;
    private static final int MAX_HEADER_BYTES = 32768;
    private static final int MAX_HEADERS = 200;
    private static final int MAX_API_BODY_BYTES = 16 * 1024 * 1024;

    private static final String LOCAL_HEALTH_JSON =
        "{\"ok\":true,\"local\":true,\"mode\":\"local-only\"}";
    private static final String LOCAL_ONLY_JSON =
        "{\"ok\":false,\"code\":\"LOCAL_ONLY\",\"error\":\"本地独立版：仅支持本机数据，不提供账号/云同步/集市等联网功能\"}";

    private static LocalAssetServer instance;

    private final AssetManager assets;
    private final ServerSocket serverSocket;
    private final ExecutorService workers;
    private final Thread acceptThread;

    /** 幂等启动（进程级常驻，不提供 stop；Activity 重建不会重复绑定端口）。 */
    static synchronized void start(Context context) {
        if (instance != null) return;
        try {
            LocalAssetServer server = new LocalAssetServer(context.getApplicationContext().getAssets());
            instance = server;
            server.acceptThread.start();
            Log.i(TAG, "eavon 内置页面服务已启动（本地独立模式，无外部后端）：http://localhost:" + PORT);
        } catch (Exception error) {
            Log.e(TAG, "eavon 内置页面服务启动失败", error);
        }
    }

    private LocalAssetServer(AssetManager assets) throws IOException {
        this.assets = assets;
        ServerSocket socket = new ServerSocket();
        socket.setReuseAddress(true);
        socket.bind(new InetSocketAddress(InetAddress.getByName(HOST), PORT), 50);
        this.serverSocket = socket;
        final AtomicInteger counter = new AtomicInteger();
        this.workers = Executors.newFixedThreadPool(4, new ThreadFactory() {
            @Override public Thread newThread(Runnable runnable) {
                Thread thread = new Thread(runnable, "eavon-assets-" + counter.incrementAndGet());
                thread.setDaemon(true);
                return thread;
            }
        });
        this.acceptThread = new Thread(this::acceptLoop, "eavon-assets-accept");
        this.acceptThread.setDaemon(true);
    }

    private void acceptLoop() {
        while (true) {
            try {
                final Socket client = serverSocket.accept();
                try {
                    workers.execute(() -> handle(client));
                } catch (Exception rejected) {
                    closeQuietly(client);
                }
            } catch (IOException error) {
                Log.w(TAG, "内置页面服务 accept 失败", error);
            }
        }
    }

    private void handle(Socket socket) {
        try {
            socket.setSoTimeout(10000);
            socket.setTcpNoDelay(true);
            InputStream input = socket.getInputStream();
            OutputStream output = socket.getOutputStream();

            String requestLine = readLine(input);
            if (requestLine == null || requestLine.isEmpty()) return;
            String[] parts = requestLine.split(" ");
            if (parts.length < 2) {
                sendText(output, 400, "Bad Request", "请求格式不正确", false);
                return;
            }
            String method = parts[0];
            String target = parts[1];

            Map<String, List<String>> headers = new LinkedHashMap<>();
            int totalHeaderBytes = requestLine.length();
            for (int count = 0; count < MAX_HEADERS; count++) {
                String line = readLine(input);
                if (line == null || line.isEmpty()) break;
                totalHeaderBytes += line.length();
                if (totalHeaderBytes > MAX_HEADER_BYTES) {
                    sendText(output, 431, "Request Header Fields Too Large", "请求头过大", false);
                    return;
                }
                int colon = line.indexOf(':');
                if (colon > 0) {
                    String name = line.substring(0, colon).trim();
                    String value = line.substring(colon + 1).trim();
                    List<String> values = headers.get(name);
                    if (values == null) {
                        values = new ArrayList<>();
                        headers.put(name, values);
                    }
                    values.add(value);
                }
            }

            int query = target.indexOf('?');
            String rawPath = query >= 0 ? target.substring(0, query) : target;
            boolean apiRequest = rawPath.equals("/api") || rawPath.startsWith("/api/");
            if (apiRequest) {
                handleLocalApi(method, rawPath, headers, input, output);
                return;
            }

            if (!"GET".equals(method) && !"HEAD".equals(method)) {
                Map<String, String> extra = new HashMap<>();
                extra.put("Allow", "GET, HEAD");
                byte[] body = "仅支持 GET / HEAD".getBytes(StandardCharsets.UTF_8);
                sendBytes(output, 405, "Method Not Allowed", "text/plain; charset=utf-8",
                    extra, body, 0, body.length, false);
                return;
            }
            boolean head = "HEAD".equals(method);

            String relative;
            try {
                relative = resolveRelative(target);
            } catch (IllegalArgumentException badPath) {
                relative = null;
            }
            if (relative == null) {
                sendText(output, 400, "Bad Request", "非法路径", head);
                return;
            }

            byte[] body = readAsset(relative);
            String servedPath = relative;
            if (body == null) {
                // 无扩展名的前端路由回退到 index.html；带扩展名的缺失资源照常 404。
                if (!hasExtension(relative)) {
                    body = readAsset("index.html");
                    servedPath = "index.html";
                }
                if (body == null) {
                    sendText(output, 404, "Not Found", "Not Found", head);
                    return;
                }
            }

            String contentType = mimeOf(servedPath);
            Map<String, String> extra = new HashMap<>();
            extra.put("Accept-Ranges", "bytes");
            extra.put("X-Content-Type-Options", "nosniff");
            extra.put("Cache-Control", servedPath.equals("index.html") ? "no-store" : "no-cache");

            int status = 200;
            String reason = "OK";
            int offset = 0;
            int length = body.length;

            String rangeHeader = firstHeader(headers, "Range");
            if (rangeHeader != null) {
                RangeResult range = parseRange(rangeHeader, body.length);
                if (range == RangeResult.UNSATISFIABLE) {
                    Map<String, String> rangeHeaders = new HashMap<>();
                    rangeHeaders.put("Content-Range", "bytes */" + body.length);
                    sendBytes(output, 416, "Range Not Satisfiable", "text/plain; charset=utf-8",
                        rangeHeaders, new byte[0], 0, 0, head);
                    return;
                }
                if (range != null) {
                    status = 206;
                    reason = "Partial Content";
                    offset = range.start;
                    length = range.end - range.start + 1;
                    extra.put("Content-Range", "bytes " + range.start + "-" + range.end + "/" + body.length);
                }
            }

            sendBytes(output, status, reason, contentType, extra, body, offset, length, head);
        } catch (Exception ignored) {
            // 客户端提前断开 / 请求非法：连接关闭即可，不能影响后续请求与主页面。
        } finally {
            closeQuietly(socket);
        }
    }

    /**
     * 本地 /api 桩：不发任何外部请求。
     * - GET/HEAD /api/health -> 200 {"ok":true,"local":true,"mode":"local-only"}
     * - 其它 /api、/api/* -> 503 {"ok":false,"code":"LOCAL_ONLY",...}
     */
    private void handleLocalApi(String method, String rawPath, Map<String, List<String>> headers,
                                InputStream input, OutputStream output) throws IOException {
        boolean head = "HEAD".equals(method);
        // 把请求体读掉再响应，避免客户端还在上传时被关连接（上限内才读）。
        String transferEncoding = firstHeader(headers, "Transfer-Encoding");
        String contentLength = firstHeader(headers, "Content-Length");
        try {
            if (transferEncoding != null && transferEncoding.toLowerCase(Locale.ROOT).contains("chunked")) {
                readChunkedBody(input, MAX_API_BODY_BYTES);
            } else if (contentLength != null) {
                long length;
                try {
                    length = Long.parseLong(contentLength.trim());
                } catch (NumberFormatException error) {
                    sendText(output, 400, "Bad Request", "Content-Length 非法", head);
                    return;
                }
                if (length < 0) {
                    sendText(output, 400, "Bad Request", "Content-Length 非法", head);
                    return;
                }
                if (length > MAX_API_BODY_BYTES) {
                    sendText(output, 413, "Payload Too Large", "请求体过大", head);
                    return;
                }
                readExact(input, (int) length);
            }
        } catch (IOException error) {
            sendText(output, 400, "Bad Request", "读取请求体失败", head);
            return;
        }

        Map<String, String> extra = new HashMap<>();
        extra.put("Cache-Control", "no-store");
        extra.put("X-Content-Type-Options", "nosniff");

        if ("/api/health".equals(rawPath) && ("GET".equals(method) || head)) {
            byte[] body = LOCAL_HEALTH_JSON.getBytes(StandardCharsets.UTF_8);
            sendBytes(output, 200, "OK", "application/json; charset=utf-8",
                extra, body, 0, body.length, head);
            return;
        }
        byte[] body = LOCAL_ONLY_JSON.getBytes(StandardCharsets.UTF_8);
        sendBytes(output, 503, "Service Unavailable", "application/json; charset=utf-8",
            extra, body, 0, body.length, head);
    }

    private static final class RangeResult {
        static final RangeResult UNSATISFIABLE = new RangeResult(0, 0);
        final int start;
        final int end;
        RangeResult(int start, int end) { this.start = start; this.end = end; }
    }

    /** 只支持单段 bytes 范围；格式非法按忽略 Range 处理，越界返回 416。 */
    private static RangeResult parseRange(String header, int size) {
        String value = header.trim();
        if (!value.toLowerCase(Locale.ROOT).startsWith("bytes=")) return null;
        value = value.substring(6).trim();
        if (value.isEmpty() || value.indexOf(',') >= 0) return null;
        int dash = value.indexOf('-');
        if (dash < 0) return null;
        String startText = value.substring(0, dash).trim();
        String endText = value.substring(dash + 1).trim();
        try {
            if (startText.isEmpty()) {
                if (endText.isEmpty()) return null;
                long suffix = Long.parseLong(endText);
                if (suffix <= 0) return RangeResult.UNSATISFIABLE;
                if (size == 0) return RangeResult.UNSATISFIABLE;
                int start = (int) Math.max(0L, (long) size - suffix);
                return new RangeResult(start, size - 1);
            }
            long start = Long.parseLong(startText);
            if (start < 0 || start >= size) return RangeResult.UNSATISFIABLE;
            long end = endText.isEmpty() ? size - 1L : Long.parseLong(endText);
            if (end < start) return RangeResult.UNSATISFIABLE;
            if (end >= size) end = size - 1L;
            return new RangeResult((int) start, (int) end);
        } catch (NumberFormatException error) {
            return null;
        }
    }

    private static String resolveRelative(String rawTarget) {
        String rawPath = rawTarget;
        int query = rawPath.indexOf('?');
        if (query >= 0) rawPath = rawPath.substring(0, query);
        int fragment = rawPath.indexOf('#');
        if (fragment >= 0) rawPath = rawPath.substring(0, fragment);
        if (!rawPath.startsWith("/")) throw new IllegalArgumentException("not origin-form path");

        String decoded;
        try {
            // URLDecoder 会把 '+' 当空格，路径里的 '+' 要原样保留。
            decoded = URLDecoder.decode(rawPath.replace("+", "%2B"), "UTF-8");
        } catch (Exception error) {
            throw new IllegalArgumentException("bad encoding");
        }
        if (decoded.indexOf('\0') >= 0 || decoded.indexOf('\\') >= 0) {
            throw new IllegalArgumentException("bad character");
        }
        String[] segments = decoded.split("/");
        StringBuilder relative = new StringBuilder();
        for (String segment : segments) {
            if (segment.isEmpty() || ".".equals(segment)) continue;
            if ("..".equals(segment)) throw new IllegalArgumentException("traversal");
            for (int i = 0; i < segment.length(); i++) {
                char c = segment.charAt(i);
                if (c < 0x20 || c == 0x7f) throw new IllegalArgumentException("control char");
            }
            if (relative.length() > 0) relative.append('/');
            relative.append(segment);
        }
        if (relative.length() == 0) return "index.html";
        if (decoded.endsWith("/")) relative.append("/index.html");
        return relative.toString();
    }

    private static boolean hasExtension(String path) {
        int slash = path.lastIndexOf('/');
        int dot = path.lastIndexOf('.');
        return dot > slash + 1;
    }

    private byte[] readAsset(String relative) {
        if (relative == null || relative.isEmpty() || relative.startsWith("/") || relative.contains("..")
            || relative.indexOf('\\') >= 0 || relative.indexOf('\0') >= 0) {
            return null;
        }
        try (InputStream input = assets.open(ASSET_ROOT + relative)) {
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            byte[] buffer = new byte[16384];
            int count;
            while ((count = input.read(buffer)) != -1) {
                output.write(buffer, 0, count);
            }
            return output.toByteArray();
        } catch (IOException missingOrUnreadable) {
            return null;
        }
    }

    private static String firstHeader(Map<String, List<String>> headers, String wanted) {
        for (Map.Entry<String, List<String>> entry : headers.entrySet()) {
            if (entry.getKey().equalsIgnoreCase(wanted)) {
                List<String> values = entry.getValue();
                if (values != null && !values.isEmpty()) return values.get(0);
            }
        }
        return null;
    }

    /** 读一行（以 \n 结束，丢弃 \r）；EOF 且没有数据时返回 null。 */
    private static String readLine(InputStream input) throws IOException {
        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        int b;
        while ((b = input.read()) != -1) {
            if (b == '\n') break;
            if (b == '\r') continue;
            if (buffer.size() >= MAX_LINE_BYTES) throw new IOException("line too long");
            buffer.write(b);
        }
        if (b == -1 && buffer.size() == 0) return null;
        return new String(buffer.toByteArray(), StandardCharsets.UTF_8);
    }

    private static byte[] readExact(InputStream input, int length) throws IOException {
        byte[] data = new byte[length];
        int offset = 0;
        while (offset < length) {
            int count = input.read(data, offset, length - offset);
            if (count == -1) throw new IOException("请求体提前结束");
            offset += count;
        }
        return data;
    }

    /** 解析 chunked 请求体（fetch 流式/部分实现会用），上限 MAX_API_BODY_BYTES。 */
    private static byte[] readChunkedBody(InputStream input, int maxBytes) throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        while (true) {
            String sizeLine = readLine(input);
            if (sizeLine == null) throw new IOException("chunked 请求体提前结束");
            int semi = sizeLine.indexOf(';');
            String hex = (semi >= 0 ? sizeLine.substring(0, semi) : sizeLine).trim();
            int size;
            try {
                size = Integer.parseInt(hex, 16);
            } catch (NumberFormatException error) {
                throw new IOException("chunked 请求体长度非法");
            }
            if (size < 0) throw new IOException("chunked 请求体长度非法");
            if (size == 0) {
                while (true) {
                    String trailer = readLine(input);
                    if (trailer == null || trailer.isEmpty()) break;
                }
                break;
            }
            if (output.size() + size > maxBytes) throw new IOException("请求体过大");
            byte[] chunk = readExact(input, size);
            output.write(chunk);
            String crlf = readLine(input);
            if (crlf == null) throw new IOException("chunked 请求体提前结束");
        }
        return output.toByteArray();
    }

    private static void sendText(OutputStream output, int status, String reason, String text,
                                 boolean head) throws IOException {
        byte[] body = text.getBytes(StandardCharsets.UTF_8);
        sendBytes(output, status, reason, "text/plain; charset=utf-8", new HashMap<>(), body, 0, body.length, head);
    }

    private static void sendBytes(OutputStream output, int status, String reason, String contentType,
                                  Map<String, String> extraHeaders, byte[] body, int offset, int length,
                                  boolean head) throws IOException {
        StringBuilder headers = new StringBuilder();
        headers.append("HTTP/1.1 ").append(status).append(' ').append(reason).append("\r\n");
        headers.append("Content-Type: ").append(contentType).append("\r\n");
        headers.append("Content-Length: ").append(length).append("\r\n");
        headers.append("Connection: close\r\n");
        for (Map.Entry<String, String> entry : extraHeaders.entrySet()) {
            headers.append(entry.getKey()).append(": ").append(entry.getValue()).append("\r\n");
        }
        headers.append("\r\n");
        output.write(headers.toString().getBytes(StandardCharsets.ISO_8859_1));
        if (!head && length > 0) {
            output.write(body, offset, length);
        }
        output.flush();
    }

    private static String mimeOf(String path) {
        int slash = path.lastIndexOf('/');
        int dot = path.lastIndexOf('.');
        String ext = dot > slash ? path.substring(dot + 1).toLowerCase(Locale.ROOT) : "";
        switch (ext) {
            case "html": case "htm": return "text/html; charset=utf-8";
            case "js": case "mjs": return "application/javascript; charset=utf-8";
            case "css": return "text/css; charset=utf-8";
            case "json": case "map": return "application/json; charset=utf-8";
            case "webmanifest": return "application/manifest+json; charset=utf-8";
            case "svg": return "image/svg+xml";
            case "png": return "image/png";
            case "jpg": case "jpeg": return "image/jpeg";
            case "webp": return "image/webp";
            case "gif": return "image/gif";
            case "ico": return "image/x-icon";
            case "woff": return "font/woff";
            case "woff2": return "font/woff2";
            case "ttf": return "font/ttf";
            case "otf": return "font/otf";
            case "wasm": return "application/wasm";
            case "txt": return "text/plain; charset=utf-8";
            case "xml": return "application/xml; charset=utf-8";
            case "mp3": return "audio/mpeg";
            case "mp4": return "video/mp4";
            case "webm": return "video/webm";
            case "pdf": return "application/pdf";
            default: return "application/octet-stream";
        }
    }

    private static void closeQuietly(Socket socket) {
        try { socket.close(); } catch (Exception ignored) {}
    }
}
