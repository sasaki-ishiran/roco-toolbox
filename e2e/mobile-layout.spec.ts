import { expect, test, type Page } from '@playwright/test';
import { importFixtures } from './helpers/importFixture';

/**
 * 等待页面转场入场动画（roco-page-in*，时长 --mo-tab）结束再量布局，
 * 避免把入场瞬间的 translateX(±12px) 误判为稳态横向溢出。
 */
async function waitForPageTransition(page: Page) {
  await page.locator('.roco-page-in').first().evaluate(async (el) => {
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    for (;;) {
      const running = el.getAnimations().filter((a) => a.playState === 'running');
      if (running.length === 0) return;
      await Promise.all(running.map((a) => a.finished.catch(() => undefined)));
    }
  });
}

/**
 * 移动端布局守卫：真机上最容易出问题的是「横向溢出」和「主按钮被压扁/半截可见」。
 * 这里用最窄的常见安卓宽度 + 系统大字号各验一遍。
 *
 * 2026-11-28 CLEAN2：文件导入按钮已删除，播种改走 roco-share；
 * 大字号用例改验「新用户空态 + 设置行」不再有导入按钮、也不横向溢出。
 */
const MOBILE_VIEWPORTS = [
  { width: 360, height: 640, label: '360x640' },
  { width: 412, height: 915, label: '412x915' },
];

for (const viewport of MOBILE_VIEWPORTS) {
  test(`${viewport.label}：4 主 Tab 与家园页都不横向溢出`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto('/');
    await importFixtures(page, ['src/domain/__fixtures__/backup-sample.json']);
    await expect(page.getByText('还没有数据')).toHaveCount(0);

    for (const tab of ['看板', '收集', '换蛋', '首页']) {
      await page.getByRole('button', { name: tab, exact: true }).click();
      await waitForPageTransition(page);
      const overflow = await page.evaluate(() => {
        const doc = document.scrollingElement as HTMLElement;
        return doc.scrollWidth - doc.clientWidth;
      });
      expect(overflow, `${tab} 页横向溢出 ${overflow}px`).toBeLessThanOrEqual(1);
    }

    // 家园由首页「工具与设置 → 家园记录」进入，同样验不横向溢出
    await page.getByTestId('home-tool-homeland').click();
    await waitForPageTransition(page);
    const homeOverflow = await page.evaluate(() => {
      const doc = document.scrollingElement as HTMLElement;
      return doc.scrollWidth - doc.clientWidth;
    });
    expect(homeOverflow, `家园页横向溢出 ${homeOverflow}px`).toBeLessThanOrEqual(1);
  });

  test(`${viewport.label}：新用户空态无导入按钮，设置行完整可见且点击区不小于 44px`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto('/');
    await page.addStyleTag({ content: 'html{font-size:20px}' }); // 模拟系统大字号

    // 文件导入入口已删除：空态只留采集说明 + 登录同步
    await expect(page.getByTestId('import-button')).toHaveCount(0);
    await expect(page.getByTestId('import-input')).toHaveCount(0);
    // 2026-12-29 首页工作台：无数据也常驻实时工作台卡片，空态芯片写「待采集」
    await expect(page.getByTestId('profile-collect-card')).toContainText('待采集');
    await waitForPageTransition(page);

    const overflow = await page.evaluate(() => {
      const doc = document.scrollingElement as HTMLElement;
      return doc.scrollWidth - doc.clientWidth;
    });
    expect(overflow).toBeLessThanOrEqual(1);

    // 2026-11-29 我的页 Phase 1：设置里的「我的身份」行删了，改检查设置分组里的「新手引导」行
    const row = page.getByTestId('profile-guide');
    await expect(row).toBeVisible();
    const box = await row.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1);
    expect(box!.height).toBeGreaterThanOrEqual(44);
  });
}
