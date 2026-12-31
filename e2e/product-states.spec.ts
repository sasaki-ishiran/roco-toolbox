import { expect, test } from '@playwright/test';
import { importFixtures, sendCapture } from './helpers/importFixture';

/**
 * 「我的」页与入库三阶段反馈（2026-10-24 重构任务 6）。
 * 这里只放真实页面行为；云同步 409 / 网络失败在既有单测与 mother-groups live 里覆盖。
 *
 * 2026-11-28 CLEAN2：文件导入 UI 已删除，播种改走壳内采集的 roco-share 路径。
 */

test('我的：身份 / 游戏数据各自可达，同步在身份卡里', async ({ page }) => {
  await page.goto('/');

  // 2026-12-29 首页工作台：无数据也常驻实时工作台卡片，空态芯片写「待采集」+ 登录同步入口
  await expect(page.getByTestId('profile-collect-card')).toContainText('待采集');
  await expect(page.getByTestId('import-button')).toHaveCount(0);

  // 2026-12-08：身份改成悬浮窗（不再切二级分区）
  await page.getByTestId('profile-header-identity').click();
  const identity = page.getByRole('dialog', { name: '我的身份' });
  await expect(identity).toContainText('我的身份');
  await expect(identity.getByTestId('account-register')).toBeVisible();

  // 关掉悬浮窗回到「我的」首页：同步能力已经进身份卡（未登录时是注册 / 登录）
  await identity.getByRole('button', { name: '关闭' }).click();
  await expect(page.getByTestId('profile-header-register')).toBeVisible();
  await page.getByTestId('profile-header-action').click();
  // 2026-11-29 复刻：登录表单在身份卡下方就地展开（不再有旧 AccountPanel 的模式切换标签）
  await expect(page.getByTestId('profile-identity-form-login')).toBeVisible();
  await expect(page.getByTestId('account-login')).toBeVisible();
  // 未登录时没有「同步」动作，也不会出现独立「私有同步」卡
  await expect(page.getByTestId('profile-header-sync')).toHaveCount(0);
  await expect(page.getByTestId('profile-sync-block')).toHaveCount(0);
});

test('入库成功：本机 / 私有云两阶段分别反馈（小组阶段已下线）', async ({ page }) => {
  await page.goto('/');
  await importFixtures(page, ['src/domain/__fixtures__/backup-sample.json']);

  await expect(page.getByText('还没有数据')).toHaveCount(0);
  // 文件导入入口已删除；入库反馈统一走两阶段横幅
  await expect(page.getByTestId('import-button')).toHaveCount(0);

  const outcome = page.getByTestId('import-outcome');
  await expect(outcome).toContainText('已保存到本机');
  // 2026-11-29 Phase 1.5：只讲事实 + 动作，不写免责腔
  await expect(outcome).toContainText('未开启私有同步');
  // 小组阶段与「去小组查看」入口都已删除：显式断言不存在，防止回潮
  await expect(page.getByTestId('import-outcome-group')).toHaveCount(0);
  await expect(page.getByTestId('import-outcome-open-groups')).toHaveCount(0);
});

test('坏文件失败：提示关掉身份悬浮窗再回来仍在（不是一次性 local state）', async ({ page }) => {
  await page.goto('/');
  await sendCapture(page, 'bad.json', Buffer.from('this is not json'));

  await expect(page.getByTestId('import-outcome')).toContainText('导入失败');

  // 2026-12-08：身份是悬浮窗；开关一次后反馈仍在（状态不在弹层里）
  await page.getByTestId('profile-header-identity').click();
  await page.getByRole('dialog', { name: '我的身份' }).getByRole('button', { name: '关闭' }).click();
  await expect(page.getByTestId('import-outcome')).toContainText('导入失败');
});
