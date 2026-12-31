import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { TOUR_SEGMENT_ORDER, TOUR_VERSION } from '../src/ui/tour';
import { importFixtures } from './helpers/importFixture';
import { GROUP_ID, loginAs, mockMotherGroups } from './helpers/motherGroupsMock';

// 覆盖 config 里「引导已读」的预置，才能看到首启自动弹出的引导
test.use({ storageState: { cookies: [], origins: [] } });

const { entries: changelogEntries } = JSON.parse(
  readFileSync(join(process.cwd(), 'src', 'data', 'changelog.json'), 'utf8'),
) as { entries: Array<{ id: string }> };

/** 预置「已读」：默认全部已看，`except` 里的分段留空以便观察自动弹出 */
const presetSeen = async (page: Page, except: string[] = []) => {
  const entries = TOUR_SEGMENT_ORDER.filter((segment) => !except.includes(segment)).map(
    (segment) => ({ name: `roco.tourSeen.${segment}`, value: TOUR_VERSION }),
  );
  entries.push({ name: 'roco.changelogSeen', value: changelogEntries[0]?.id ?? '' });
  await page.addInitScript((items) => {
    for (const item of items) window.localStorage.setItem(item.name, item.value);
  }, entries);
};

/** 第 5 个用例要框到「接单上窝」的真实控件，必须本机有数据、并且有一条我接的单。 */
const CLAIMED_DEMAND = {
  groupId: GROUP_ID,
  demanderAccountId: 'B',
  eggGameId: 3003,
  nature: '',
  gender: '母',
  body: '',
  voice: '',
  status: 'claimed',
  claimerAccountId: 'A',
  version: 1,
  createdAt: 1_760_000_000_000,
  updatedAt: 1_760_000_000_000,
};

test('首启任务线：网页版无采集桥（登录同步合并进第 2 步）→ 缺口 → 怎么补 → 蛋仓 → 收尾（6 步）', async ({ page }) => {
  await page.goto('/');

  const root = page.getByTestId('tour-root');
  await expect(root).toBeVisible();
  await expect(page.getByTestId('tour-progress')).toHaveText('第 1 / 6 步');
  await expect(page.getByTestId('tour-title')).toHaveText('先让数据进来');
  // 第 1 步框住顶部页签导航
  await expect(page.getByTestId('tour-spotlight')).toBeVisible();

  await page.getByTestId('tour-next').click();
  // preview 没有采集桥 → 讲「网页版怎么拿到数据」（登录同步已合并进此步）；不卡在等导入
  await expect(page.getByTestId('tour-title')).toHaveText('网页版怎么拿到数据');
  await expect(page.getByTestId('tour-next')).toBeEnabled();
  await expect(page.getByTestId('tour-wait')).toHaveCount(0);

  // 缺口 → 怎么补 → 蛋仓入口 → 收尾
  await page.getByTestId('tour-next').click();
  await expect(page.getByTestId('tour-title')).toHaveText('这就是你的缺口', { timeout: 10_000 });
  await expect(page.getByTestId('tour-spotlight')).toBeVisible();
  await page.getByTestId('tour-next').click();
  await expect(page.getByTestId('tour-title')).toHaveText('点开一张卡看「怎么补」');
  await page.getByTestId('tour-next').click();
  await expect(page.getByTestId('tour-title')).toHaveText('你孵的蛋在这儿');
  await page.getByTestId('tour-next').click();
  await expect(page.getByTestId('tour-title')).toHaveText('随时能重看引导');
  await expect(page.getByTestId('tour-spotlight')).toBeVisible();

  await page.getByTestId('tour-done').click();
  await expect(root).toHaveCount(0);

  // 刷新：首启已看过 → 不再自动弹
  await page.reload();
  await expect(page.getByTestId('tour-root')).toHaveCount(0);
});

test('首次进入看板自动弹一次；跳过后再进不再自动弹', async ({ page }) => {
  await presetSeen(page, ['dashboard']);
  await page.goto('/');

  await expect(page.getByTestId('tour-root')).toHaveCount(0);
  await page.getByRole('button', { name: '看板', exact: true }).click();
  await expect(page.getByTestId('tour-root')).toBeVisible();
  await expect(page.getByTestId('tour-title')).toHaveText('先定你的目标');
  // 2026-11-25：看板段从 3 步收成 2 步（目标模式 + 跨号传蛋）
  await expect(page.getByTestId('tour-progress')).toHaveText(/^第 1 \/ \d+ 步$/);
  await expect(page.getByTestId('tour-spotlight')).toBeVisible();

  // 跳过 → 直接关闭（「随时能重看引导」那一步只在首启 start 段出现，其他分段不重复）
  await page.getByTestId('tour-skip').click();
  await expect(page.getByTestId('tour-root')).toHaveCount(0);

  // 切走再回来：本页已看过，不再自动弹
  await page.getByRole('button', { name: '收集', exact: true }).click();
  await page.getByRole('button', { name: '看板', exact: true }).click();
  await expect(page.getByTestId('tour-root')).toHaveCount(0);
});

test('顶部「教程」直接重播当前页那一段', async ({ page }) => {
  await presetSeen(page);
  await page.goto('/');

  await page.getByRole('button', { name: '收集', exact: true }).click();
  await page.getByTestId('guide-open').click();

  await expect(page.getByTestId('tour-root')).toBeVisible();
  await expect(page.getByTestId('tour-title')).toHaveText('收集页三个视图');
  await expect(page.getByRole('button', { name: '收集', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
});

test('引导进行中点聚光区外：点击被遮罩拦截，不穿透到下面的控件也不误关引导', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('tour-root')).toBeVisible();
  await expect(page.getByTestId('tour-title')).toHaveText('先让数据进来');

  // 第 1 步聚光区框住顶部页签导航（tab-nav）；点聚光区外的下层按钮（如顶部「教程」或页面内设置入口）
  // 应被遮罩拦截，既不触发该按钮也不关闭引导（TourOverlay 现行防误触口径）。
  const outside = await page.getByTestId('profile-settings-more').boundingBox();
  expect(outside).not.toBeNull();
  await page.mouse.click(outside!.x + outside!.width / 2, outside!.y + outside!.height / 2);

  await expect(page.getByTestId('tour-root')).toHaveCount(1);
  await expect(page.getByTestId('profile-settings-dialog')).toHaveCount(0);
});

test('引导进行中点「教程」：被遮罩拦截不叠层，点跳过关闭后再点可重播当前页', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('tour-root')).toBeVisible();
  await expect(page.getByTestId('tour-title')).toHaveText('先让数据进来');

  // 现行口径：说明卡外的「教程」按钮被遮罩拦截，既不叠层也不误关引导
  const guide = await page.getByTestId('guide-open').boundingBox();
  expect(guide).not.toBeNull();
  await page.mouse.click(guide!.x + guide!.width / 2, guide!.y + guide!.height / 2);
  await expect(page.getByTestId('tour-root')).toHaveCount(1);
  await expect(page.getByTestId('tour-title')).toHaveText('先让数据进来');

  // 显式跳过关闭首启段（先到收尾提示步，再点知道了关闭）
  await page.getByTestId('tour-skip').click();
  await page.getByTestId('tour-done').click();
  await expect(page.getByTestId('tour-root')).toHaveCount(0);

  // 关闭后「教程」入口恢复可用：落在「首页」→ 重播「首页」那一段
  await page.getByTestId('guide-open').click();
  await expect(page.getByTestId('tour-root')).toHaveCount(1);
  await expect(page.getByTestId('tour-title')).toHaveText('身份卡与快捷栏');
});

test('家园段讲「两块」并框住家园页头（生蛋记录入口在页头右侧）', async ({ page }) => {
  await loginAs(page);
  await mockMotherGroups(page, { demands: [CLAIMED_DEMAND] });
  await presetSeen(page, ['home']);
  await page.goto('/');
  await importFixtures(page, ['src/domain/__fixtures__/backup-breed-pair.json']);

  await page.getByTestId('home-tool-homeland').click();
  await expect(page.getByTestId('tour-title')).toHaveText('家园两块');
  await expect(page.getByTestId('tour-body')).toHaveText(
    '家园现状（窝和实际配对）/ 生蛋记录（手上的蛋）。',
  );
  await expect(page.getByTestId('tour-title')).not.toContainText('三块');
  await expect(page.getByTestId('tour-body')).not.toContainText('接单上窝');
  await expect(page.getByTestId('home-page')).toBeVisible();
  await expect(page.getByTestId('home-egg-stock')).toBeVisible();
  await expect(page.getByTestId('tour-spotlight')).toBeVisible();

  // 下一步是「配窝卡」（数据里没有家园时会被 skipWhenMissing 自动跳过），只验它离开了第一步
  await page.getByTestId('tour-next').click();
  await expect(page.getByTestId('tour-title')).not.toHaveText('家园两块');
});
