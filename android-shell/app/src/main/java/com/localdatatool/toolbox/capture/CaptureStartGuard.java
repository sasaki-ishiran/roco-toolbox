package com.localdatatool.toolbox.capture;

import java.io.IOException;
import java.util.List;

/**
 * 开始采集的前置顺序（2026-12-04 复审 P1）：先确认游戏包已安装，再清理旧原包。
 * 游戏未安装时直接失败，不能碰任何采集文件。
 */
public final class CaptureStartGuard {
    /** 游戏安装校验；未安装时 {@link #require()} 抛异常。 */
    public interface InstalledCheck { void require() throws Exception; }

    /** 游戏包没装：保留可操作文案，且调用方据此确认「一个文件都没动」。 */
    public static final class GameMissingException extends IOException {
        GameMissingException(Throwable cause) {
            super("无法启动采集：请确认已安装洛克王国官方包；" + CaptureVpnService.friendly(cause), cause);
        }
    }

    private CaptureStartGuard() {}

    /**
     * 先校验、后清理。校验失败抛 {@link GameMissingException}，文件保持原样。
     *
     * @return 被清理掉的原包文件名（与 {@link CaptureFiles#prune()} 相同）
     */
    public static List<String> verifyThenPrune(InstalledCheck installed, CaptureFiles files) throws IOException {
        try {
            installed.require();
        } catch (Exception error) {
            throw new GameMissingException(error);
        }
        return files.prune();
    }
}
