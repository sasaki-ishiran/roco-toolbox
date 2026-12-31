package com.localdatatool.toolbox;

/**
 * 返回键 / 系统侧滑逐层拦截策略。
 *
 * <p>网页侧（src/ui/historyBackStack.ts）把浮层、弹窗与二级页压入浏览器历史栈；
 * 只要 WebView 还有可回退的历史条目，就由 WebView 消费返回，不直接 finish() 退出应用。</p>
 */
final class BackNavigationPolicy {

    interface WebBackTarget {
        boolean canGoBack();
        void goBack();
    }

    private BackNavigationPolicy() {
    }

    /**
     * 尝试由 WebView 消费一次返回操作。
     *
     * @return true 表示已调用 goBack() 逐层返回，Activity 不应退出；
     *         false 表示无历史可退（或 WebView 尚未就绪），交回系统默认返回行为。
     */
    static boolean handleBack(WebBackTarget target) {
        if (target != null && target.canGoBack()) {
            target.goBack();
            return true;
        }
        return false;
    }
}
