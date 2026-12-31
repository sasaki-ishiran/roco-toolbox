package com.localdatatool.toolbox;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/**
 * 返回键 / 侧滑逐层拦截的纯逻辑测试：
 * 有历史栈时必须由 WebView 逐层消费，栈空或 WebView 为空时交回系统退出。
 */
public class BackNavigationPolicyTest {

    private static final class FakeWebBackTarget implements BackNavigationPolicy.WebBackTarget {
        int historyDepth;
        int goBackCalls;

        FakeWebBackTarget(int historyDepth) {
            this.historyDepth = historyDepth;
        }

        @Override
        public boolean canGoBack() {
            return historyDepth > 0;
        }

        @Override
        public void goBack() {
            goBackCalls++;
            if (historyDepth > 0) {
                historyDepth--;
            }
        }
    }

    @Test
    public void consumesBackWhenWebViewCanGoBack() {
        FakeWebBackTarget target = new FakeWebBackTarget(1);
        assertTrue(BackNavigationPolicy.handleBack(target));
        assertEquals(1, target.goBackCalls);
        assertEquals(0, target.historyDepth);
    }

    @Test
    public void stepsBackLayerByLayerBeforeFallingThrough() {
        FakeWebBackTarget target = new FakeWebBackTarget(2);
        assertTrue(BackNavigationPolicy.handleBack(target));
        assertTrue(BackNavigationPolicy.handleBack(target));
        assertFalse(BackNavigationPolicy.handleBack(target));
        assertEquals(2, target.goBackCalls);
    }

    @Test
    public void fallsThroughWhenNoHistory() {
        FakeWebBackTarget target = new FakeWebBackTarget(0);
        assertFalse(BackNavigationPolicy.handleBack(target));
        assertEquals(0, target.goBackCalls);
    }

    @Test
    public void fallsThroughSafelyWhenTargetIsNull() {
        assertFalse(BackNavigationPolicy.handleBack(null));
    }
}
