package com.localdatatool.toolbox.capture;

import java.io.*;
import java.util.*;

/** Persistent raw captures. A marker survives process death until a clean close. */
public final class CaptureFiles {
    public static final long MAX_BYTES = 128L * 1024 * 1024;
    /** 原包数量软上限：开始采集时先自动清理，再创建（2026-12-04）。 */
    public static final int MAX_FILES = CapturePrune.MAX_FILES;
    private final File directory;
    public CaptureFiles(File directory) throws IOException {
        this.directory = directory.getCanonicalFile();
        if (!this.directory.isDirectory() && !this.directory.mkdirs()) throw new IOException("无法创建本机采集目录");
    }
    public synchronized List<File> list() throws IOException {
        File[] entries = directory.listFiles((dir, name) -> name.matches("capture-[0-9]+\\.pcap"));
        if (entries == null) throw new IOException("无法读取本机采集文件");
        List<File> files = new ArrayList<>();
        for (File file : entries) {
            try { files.add(require(file.getName())); } catch (IOException invalid) { /* Ignore escaped links. */ }
        }
        Collections.sort(files, (left, right) -> right.getName().compareTo(left.getName()));
        return files;
    }
    public synchronized File create() throws IOException {
        // 满了先清旧文件（软上限），清完仍满说明都是中断 / 裁剪包，保留可操作报错
        prune();
        if (list().size() >= MAX_FILES)
            throw new IOException("已有 10 个采集文件，自动清理后仍满（旧文件是中断或裁剪包，或只剩最新 3 个可删）；请到「本机采集」的文件列表里手动删除旧文件后再试");
        long stamp = System.currentTimeMillis();
        File file;
        do { file = new File(directory, "capture-" + stamp++ + ".pcap"); } while (!file.createNewFile());
        try (FileOutputStream marker = new FileOutputStream(marker(file))) {
            marker.write(1); marker.getFD().sync();
        } catch (IOException error) { file.delete(); throw error; }
        return file;
    }
    /**
     * 按 {@link CapturePrune} 的策略清理旧原包，返回被删掉的文件名（按删除顺序）。
     * 开始采集前调用：把数量降到 {@code MAX_FILES - 1}，随后 {@link #create()} 补回一个。
     */
    public synchronized List<String> prune() throws IOException {
        List<CapturePrune.Entry> entries = new ArrayList<>();
        for (File file : list()) {
            entries.add(new CapturePrune.Entry(file.getName(), imported(file), marker(file).exists(), trimmedMarker(file).exists()));
        }
        List<String> removed = CapturePrune.selectForDeletion(entries, MAX_FILES);
        for (String id : removed) delete(id);
        return removed;
    }
    public synchronized File require(String id) throws IOException {
        if (id == null || !id.matches("capture-[0-9]+\\.pcap")) throw new IOException("无效的采集文件");
        File file = new File(directory, id);
        if (!file.isFile() || !directory.equals(file.getCanonicalFile().getParentFile())) throw new IOException("采集文件不存在");
        return file;
    }
    public synchronized boolean valid(File file) {
        return file.length() > 24 && file.length() <= MAX_BYTES && !marker(file).exists();
    }
    public synchronized void complete(File file) throws IOException {
        if (!marker(file).delete()) throw new IOException("采集状态未能保存，原始文件已保留");
    }
    public synchronized void delete(String id) throws IOException {
        File file = require(id);
        if (!file.delete()) throw new IOException("删除文件失败");
        File marker = marker(file);
        if (marker.exists() && !marker.delete()) throw new IOException("文件已删除，但中断标记未能清理");
        File trimmed = trimmedMarker(file);
        if (trimmed.exists()) trimmed.delete();
        File imported = importedMarker(file);
        if (imported.exists()) imported.delete();
    }
    /** 网页导入成功后回写「已导入」标记：自动清理时这类原包最先删。 */
    public synchronized void markImported(String id) throws IOException {
        File file = require(id);
        try (FileOutputStream marker = new FileOutputStream(importedMarker(file))) {
            marker.write(1); marker.getFD().sync();
        }
    }
    public synchronized boolean imported(File file) { return importedMarker(file).exists(); }
    /** 标记「战斗模式采集，只保留最近一段」：文件本身无残标记，但不能完整导入。 */
    static void markTrimmed(File file) throws IOException {
        try (FileOutputStream marker = new FileOutputStream(trimmedMarker(file))) {
            marker.write(1); marker.getFD().sync();
        }
    }
    public synchronized boolean trimmed(File file) { return trimmedMarker(file).exists(); }
    private static File marker(File file) { return new File(file.getPath() + ".incomplete"); }
    private static File trimmedMarker(File file) { return new File(file.getPath() + ".trimmed"); }
    private static File importedMarker(File file) { return new File(file.getPath() + ".imported"); }
}
