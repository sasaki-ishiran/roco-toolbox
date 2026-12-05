package com.localdatatool.toolbox.capture;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.io.FileNotFoundException;
import java.util.ArrayList;
import java.util.List;

import static org.junit.Assert.*;

/**
 * 开始采集顺序（2026-12-04 复审 P1）：游戏未安装时不能先清旧原包再失败。
 */
public class CaptureStartGuardTest {
    @Rule public TemporaryFolder temp = new TemporaryFolder();

    private static final CaptureStartGuard.InstalledCheck INSTALLED = () -> { };
    private static final CaptureStartGuard.InstalledCheck MISSING =
        () -> { throw new FileNotFoundException("未找到 com.tencent.nrc"); };

    /** 建满 10 个干净原包，把最旧的一个标记为已导入（正常情况下它最先被清理）。 */
    private List<File> fullDirectory(CaptureFiles files) throws Exception {
        List<File> created = new ArrayList<>();
        for (int index = 0; index < CaptureFiles.MAX_FILES; index++) {
            File file = files.create();
            files.complete(file);
            created.add(file);
        }
        files.markImported(created.get(0).getName());
        return created;
    }

    @Test public void gameMissingDeletesNothing() throws Exception {
        CaptureFiles files = new CaptureFiles(temp.newFolder());
        List<File> created = fullDirectory(files);
        File imported = created.get(0);

        try {
            CaptureStartGuard.verifyThenPrune(MISSING, files);
            fail("游戏未安装时必须直接失败");
        } catch (CaptureStartGuard.GameMissingException expected) {
            assertTrue(expected.getMessage(), expected.getMessage().contains("请确认已安装洛克王国官方包"));
        }

        assertEquals("游戏未安装不能动任何文件", CaptureFiles.MAX_FILES, files.list().size());
        assertTrue("已导入原包必须原样保留", imported.exists());
        assertTrue("已导入标记也必须保留", new File(imported.getPath() + ".imported").exists());
    }

    @Test public void installedThenPrunesOldestImported() throws Exception {
        CaptureFiles files = new CaptureFiles(temp.newFolder());
        List<File> created = fullDirectory(files);
        File imported = created.get(0);

        List<String> removed = CaptureStartGuard.verifyThenPrune(INSTALLED, files);

        assertEquals(List.of(imported.getName()), removed);
        assertFalse(imported.exists());
        assertEquals(CaptureFiles.MAX_FILES - 1, files.list().size());
    }
}
