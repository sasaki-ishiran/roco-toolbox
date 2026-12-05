package com.localdatatool.toolbox.capture;

import java.util.ArrayList;
import java.util.List;

/**
 * 采集原包自动清理策略（2026-12-04，纯函数，壳侧可单测）。
 *
 * <p>10 个文件是软上限：开始采集时先按本策略清理，再创建新文件，避免用户在满 10 个时被卡住。</p>
 *
 * <p>规则：</p>
 * <ol>
 *   <li>带「已导入」标记（{@code .imported}）的最旧文件先删；</li>
 *   <li>不够再删没有 {@code .incomplete} 的旧文件，但永远保留最新 3 个；</li>
 *   <li>带 {@code .incomplete}（中断）或 {@code .trimmed}（战斗裁剪）的一律不自动删；</li>
 *   <li>清完仍满（10 个全是中断 / 裁剪）返回空列表，由调用方保留原报错。</li>
 * </ol>
 */
public final class CapturePrune {
    /** 原包数量软上限：开始采集时先清理，再创建。 */
    public static final int MAX_FILES = 10;
    /** 自动清理时永远保留的最新文件数。 */
    public static final int KEEP_NEWEST = 3;

    private CapturePrune() {}

    /** 一个原包的清理相关状态。 */
    public static final class Entry {
        public final String name;
        public final boolean imported;
        public final boolean incomplete;
        public final boolean trimmed;

        public Entry(String name, boolean imported, boolean incomplete, boolean trimmed) {
            this.name = name;
            this.imported = imported;
            this.incomplete = incomplete;
            this.trimmed = trimmed;
        }
    }

    /**
     * @param entries 按文件名从新到旧排列（与 {@link CaptureFiles#list()} 一致）
     * @param maxFiles 数量软上限
     * @return 应删除的文件名（按删除顺序：最旧的已导入原包在前）
     */
    public static List<String> selectForDeletion(List<Entry> entries, int maxFiles) {
        List<String> removed = new ArrayList<>();
        if (entries == null || entries.size() < maxFiles) return removed;
        boolean[] deleted = new boolean[entries.size()];
        int remaining = entries.size();
        // 1) 已导入的最旧文件先删（从头到尾都是「从新到旧」，所以从尾部往前扫）。
        //    已导入说明数据已进工具箱，原包可丢；中断 / 裁剪的文件用户可能还要导出，永不自动删。
        for (int index = entries.size() - 1; index >= 0 && remaining >= maxFiles; index--) {
            Entry entry = entries.get(index);
            if (!entry.imported || entry.incomplete || entry.trimmed) continue;
            removed.add(entry.name);
            deleted[index] = true;
            remaining--;
        }
        // 2) 还不够就删没有 .incomplete / .trimmed 的旧文件，但永远保留最新 3 个。
        for (int index = entries.size() - 1; index >= KEEP_NEWEST && remaining >= maxFiles; index--) {
            if (deleted[index]) continue;
            Entry entry = entries.get(index);
            if (entry.incomplete || entry.trimmed) continue;
            removed.add(entry.name);
            deleted[index] = true;
            remaining--;
        }
        return removed;
    }
}
