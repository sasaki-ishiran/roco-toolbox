import { expect, test } from '@playwright/test';
import { importFixtures } from './helpers/importFixture';

/**
 * 精灵背包横屏卡（2026-11-28 friend PR #26，2026-11-29 摘取）。
 *
 * 16:9 / 16:10 宽屏下 `src/index.css` 把「身高体重」行字号放大到 10.5px
 * （六列窄卡 9.5px），行高必须跟着长高：行槽位还是默认的 8px 时，
 * 一行字的上缘会被 `overflow:hidden` 裁掉——用户 2026-11-29 反馈
 * 「精灵的身高这行字的上部被截断了一点」。
 *
 * jsdom 不排版，所以这条用真实 Chromium 量盒子：文字行盒上下都不能超出槽位，
 * 并留一张卡片截图便于人工比对。
 */
const CASES = [
  { name: '16:10 五列', width: 1920, height: 1200, columns: 5 },
  { name: '16:9 五列', width: 1920, height: 1080, columns: 5 },
  { name: '16:10 六列窄卡', width: 1280, height: 800, columns: 6 },
];

for (const testCase of CASES) {
  test(`横屏 ${testCase.name}：身高体重行完整显示，不被行槽位裁切`, async ({ page }) => {
    await page.setViewportSize({ width: testCase.width, height: testCase.height });
    await page.goto('/');
    await importFixtures(page, ['src/domain/__fixtures__/backup-sample.json']);

    await page.getByRole('button', { name: '收集', exact: true }).click();
    await page.getByTestId('collection-kind-inventory').click();
    await expect(page.locator('[data-testid="pet-list-items"] article').first()).toBeVisible();
    const columnsButton = page.getByTestId(`card-columns-${testCase.columns}`);
    if (await columnsButton.count()) await columnsButton.click();
    await expect(page.getByTestId('pet-card-details-row').first()).toBeVisible();

    const metrics = await page.evaluate(() => {
      const card = document.querySelector<HTMLElement>(
        '[data-testid="pet-list-items"] > li > article',
      );
      const row = card?.querySelector<HTMLElement>('[data-testid="pet-card-details-row"]');
      const sizes = card?.querySelector<HTMLElement>('[data-testid="pet-card-sizes"]');
      if (!card || !row || !sizes) throw new Error('找不到背包卡 / 成长数据行');
      const rowRect = row.getBoundingClientRect();
      const sizesRect = sizes.getBoundingClientRect();
      const style = getComputedStyle(sizes);
      return {
        isInventoryCard: card.classList.contains('pet-card-inventory'),
        rowHeight: rowRect.height,
        lineHeight: Number.parseFloat(style.lineHeight),
        fontSize: Number.parseFloat(style.fontSize),
        // 行盒上/下缘相对槽位的位置：>0 表示被槽位切掉
        clippedTop: rowRect.top - sizesRect.top,
        clippedBottom: sizesRect.bottom - rowRect.bottom,
        text: (sizes.textContent ?? '').trim(),
      };
    });

    expect(metrics.isInventoryCard).toBe(true);
    expect(metrics.text).toMatch(/^[高重]/);
    // 行槽位容得下整行（line-height），上下都不裁
    expect(metrics.rowHeight).toBeGreaterThanOrEqual(metrics.lineHeight - 0.5);
    expect(metrics.clippedTop).toBeLessThanOrEqual(0.5);
    expect(metrics.clippedBottom).toBeLessThanOrEqual(0.5);

    await page
      .locator('[data-testid="pet-list-items"] > li > article')
      .first()
      .screenshot({ path: `test-results/pet-card-landscape-${testCase.columns}列.png` });
  });
}
