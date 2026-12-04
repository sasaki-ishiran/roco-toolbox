package com.localdatatool.toolbox.capture;

import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

import static org.junit.Assert.*;

/**
 * 采集原包自动清理策略（2026-12-04）：10 个是软上限，开始采集前先清旧文件。
 * 顺序：已导入的最旧先删 → 没有 .incomplete 的旧文件（保留最新 3 个）；
 * .incomplete / .trimmed 永不自动删，全被占满时返回空列表保留原报错。
 */
public class CapturePruneTest {
    /** 生成 count 个干净原包，索引 0 最新、索引 count-1 最旧（与 CaptureFiles.list() 顺序一致）。 */
    private static List<CapturePrune.Entry> clean(int count) {
        List<CapturePrune.Entry> entries = new ArrayList<>();
        for (int index = 0; index < count; index++) {
            entries.add(new CapturePrune.Entry("capture-" + (count - index) + ".pcap", false, false, false));
        }
        return entries;
    }

    private static List<String> names(List<CapturePrune.Entry> entries, int... indexes) {
        List<String> result = new ArrayList<>();
        for (int index : indexes) result.add(entries.get(index).name);
        return result;
    }

    @Test public void underSoftLimitKeepsEverything() {
        assertTrue(CapturePrune.selectForDeletion(clean(9), CapturePrune.MAX_FILES).isEmpty());
    }

    @Test public void atTenDeletesOldestCleanFile() {
        List<CapturePrune.Entry> entries = clean(10);
        // 只删到 9 个，创建新文件后回到 10
        assertEquals(names(entries, 9), CapturePrune.selectForDeletion(entries, 10));
    }

    @Test public void oldestImportedFileGoesFirst() {
        List<CapturePrune.Entry> entries = clean(10);
        entries.set(9, new CapturePrune.Entry(entries.get(9).name, true, false, false));
        assertEquals(names(entries, 9), CapturePrune.selectForDeletion(entries, 10));

        // 只缺一个：删掉最旧的已导入文件就够，不动更旧的干净文件
        List<CapturePrune.Entry> oneImported = clean(10);
        oneImported.set(8, new CapturePrune.Entry(oneImported.get(8).name, true, false, false));
        assertEquals(names(oneImported, 8), CapturePrune.selectForDeletion(oneImported, 10));
    }

    @Test public void importedFileIsDeletedEvenIfItIsTheNewest() {
        List<CapturePrune.Entry> entries = clean(10);
        entries.set(0, new CapturePrune.Entry(entries.get(0).name, true, false, false));
        assertEquals(names(entries, 0), CapturePrune.selectForDeletion(entries, 10));
    }

    @Test public void importedOldestFirstThenCleanFiles() {
        List<CapturePrune.Entry> entries = clean(12);
        entries.set(9, new CapturePrune.Entry(entries.get(9).name, true, false, false));
        entries.set(11, new CapturePrune.Entry(entries.get(11).name, true, false, false));
        // 12 个 → 删到 9 个：先两个已导入（最旧 11、再 9），最后删最旧干净文件 10
        assertEquals(names(entries, 11, 9, 10), CapturePrune.selectForDeletion(entries, 10));
    }

    @Test public void keepsNewestThreeCleanFiles() {
        List<CapturePrune.Entry> entries = clean(12);
        List<String> removed = CapturePrune.selectForDeletion(entries, 10);
        assertEquals(3, removed.size());
        assertFalse(removed.contains(entries.get(0).name));
        assertFalse(removed.contains(entries.get(1).name));
        assertFalse(removed.contains(entries.get(2).name));
    }

    @Test public void neverDeletesIncompleteOrTrimmed() {
        List<CapturePrune.Entry> entries = clean(10);
        entries.set(9, new CapturePrune.Entry(entries.get(9).name, true, true, false));   // 已导入但中断
        entries.set(8, new CapturePrune.Entry(entries.get(8).name, true, false, true));   // 已导入但裁剪
        entries.set(7, new CapturePrune.Entry(entries.get(7).name, false, true, false));  // 中断
        entries.set(6, new CapturePrune.Entry(entries.get(6).name, false, false, true));  // 裁剪
        // 只有索引 5（最旧的干净文件，且不在最新 3 个里）可删
        assertEquals(names(entries, 5), CapturePrune.selectForDeletion(entries, 10));
    }

    @Test public void allProtectedReturnsEmptySoCallerKeepsTheError() {
        List<CapturePrune.Entry> entries = new ArrayList<>();
        for (int index = 0; index < 10; index++) {
            entries.add(new CapturePrune.Entry("capture-" + (10 - index) + ".pcap", index % 2 == 0, true, index % 2 == 1));
        }
        assertTrue(CapturePrune.selectForDeletion(entries, 10).isEmpty());
    }

    @Test public void fewerThanNewestThreeNeverDeletedEvenWhenImported() {
        // 极端：只有 2 个文件、都标记已导入也不该触发删除（未到上限）
        List<CapturePrune.Entry> entries = Arrays.asList(
            new CapturePrune.Entry("capture-2.pcap", true, false, false),
            new CapturePrune.Entry("capture-1.pcap", true, false, false));
        assertTrue(CapturePrune.selectForDeletion(entries, 10).isEmpty());
    }
}
