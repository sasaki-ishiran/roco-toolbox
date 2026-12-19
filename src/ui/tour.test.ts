import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  TOUR_HINT_STEP_ID,
  TOUR_SEGMENT_ORDER,
  TOUR_SEGMENTS,
  TOUR_VERSION,
  detectStartEnv,
  startStepsFor,
  tourSuppressed,
} from './tour';

describe('测试版不自动弹新手引导', () => {
  test('test / internal 子域一律不弹', () => {
    expect(tourSuppressed('test.roco-toolbox.pages.dev')).toBe(true);
    expect(tourSuppressed('internal.roco-toolbox.pages.dev')).toBe(true);
  });

  test('正式域名与本地开发照常弹', () => {
    expect(tourSuppressed('roco-toolbox.pages.dev')).toBe(false);
    expect(tourSuppressed('localhost')).toBe(false);
  });
});

describe('离线自持包不自动弹新手引导', () => {
  afterEach(() => vi.unstubAllEnvs());

  test('VITE_EAVON_OFFLINE=1：tourSuppressed 恒为 true（正式域名 / localhost / 未传 hostname 都不弹）', () => {
    vi.stubEnv('VITE_EAVON_OFFLINE', '1');
    expect(tourSuppressed('roco-toolbox.pages.dev')).toBe(true);
    expect(tourSuppressed('localhost')).toBe(true);
    expect(tourSuppressed()).toBe(true);
  });

  test('未设 flag：与原来一致（正式域名与 localhost 不抑制）', () => {
    expect(tourSuppressed('roco-toolbox.pages.dev')).toBe(false);
    expect(tourSuppressed('localhost')).toBe(false);
  });
});

// 2026-11-29 v7：「我的」页 Phase 1.5 改版，首屏结构 / 采集入口 / 同步入口全部换位置
describe('教程大纲（v8）', () => {
  test('版本号升到 8（小组下线后让老用户重看一次）', () => {
    expect(TOUR_VERSION).toBe('8');
  });

  test('首启：有采集桥 7 步（含同步 + 收尾），网页版 6 步（登录同步合并进第 2 步）', () => {
    const capture = startStepsFor({ hasCapture: true, desktop: false });
    const web = startStepsFor({ hasCapture: false, desktop: false });

    expect(capture).toHaveLength(7);
    expect(web).toHaveLength(6);

    for (const steps of [capture, web]) {
      expect(steps[steps.length - 1].id).toBe(TOUR_HINT_STEP_ID);
      expect(steps[steps.length - 1].hint).toBe(true);
      expect(steps[steps.length - 1].anchor).toBe('guide-open');
    }
  });

  test('任务线顺序：采集 → 登录同步 → 看缺口（网页版没有独立的同步步）', () => {
    const capture = startStepsFor({ hasCapture: true, desktop: false });
    const ids = capture.map((step) => step.id);
    expect(ids.indexOf('start-collect')).toBeGreaterThanOrEqual(0);
    expect(ids.indexOf('start-sync')).toBe(ids.indexOf('start-collect') + 1);
    expect(ids.indexOf('start-gap')).toBe(ids.indexOf('start-sync') + 1);

    const sync = capture.find((step) => step.id === 'start-sync');
    // 同步入口在身份卡（首屏），不是旧的「我的身份」二级分区
    expect(sync?.profileSection).toBe('data');
    expect(sync?.anchor).toBe('profile-identity');

    // 网页版第 2 步已经讲了登录 + 同步，不再单独重复一步
    const web = startStepsFor({ hasCapture: false, desktop: false });
    expect(web.some((step) => step.id === 'start-sync')).toBe(false);

    for (const step of [...capture, ...web]) {
      expect(`${step.title}${step.body}`).not.toMatch(/导入文件|选文件导入|导入游戏数据|备份 \.json/);
    }
  });

  test('采集步指到采集卡里真实的「单次采集」，不是已删除的独立采集卡', () => {
    const capture = startStepsFor({ hasCapture: true, desktop: false });
    const web = startStepsFor({ hasCapture: false, desktop: false });

    /** 这一步实际用什么定位（selector 优先） */
    const targetOf = (step: { anchor?: string; selector?: string }) => step.selector ?? step.anchor;

    expect(targetOf(capture.find((step) => step.id === 'start-collect')!)).toBe(
      '[data-testid="profile-entry-collect"]',
    );
    expect(capture.some((step) => targetOf(step) === 'collector-start')).toBe(false);
    expect(capture.some((step) => targetOf(step) === 'profile-sync')).toBe(false);

    // 有采集桥的版本仍等数据到位再继续，并且落在「我的」首页
    const captureStep = capture.find((step) => step.waitForImport);
    expect(captureStep?.profileSection).toBe('data');

    // 网页 / 无采集桥：不能出现「开始采集」那步；也不能卡在「等数据」
    expect(web.some((step) => targetOf(step) === 'collector-start')).toBe(false);
    const webStep = web.find((step) => step.id === 'start-collect');
    expect(webStep?.anchor).toBe('profile-identity');
    expect(webStep?.waitForImport).toBeFalsy();
    expect(webStep?.body).toContain('登录');
    expect(webStep?.body).toContain('同步');
  });

  test('桌面版文案换成选网卡，手机版讲 VPN', () => {
    const desktopStep = startStepsFor({ hasCapture: true, desktop: true }).find((step) => step.waitForImport);
    expect(desktopStep?.body).toContain('网卡');
    expect(desktopStep?.body).not.toContain('VPN');

    const phoneStep = startStepsFor({ hasCapture: true, desktop: false }).find((step) => step.waitForImport);
    expect(phoneStep?.body).toContain('VPN');
  });

  test('首启跨页的步骤都写明「跳到」哪个页面', () => {
    const steps = startStepsFor({ hasCapture: false, desktop: false });
    const dashboardStep = steps.find((step) => step.page === 'dashboard');
    const homeStep = steps.find((step) => step.page === 'home');
    expect(dashboardStep?.body).toContain('看板');
    expect(dashboardStep?.body).toContain('跳');
    expect(homeStep?.body).toContain('家园');
    expect(homeStep?.body).toContain('跳');
  });

  test('蛋仓入口那步明说门槛：要登录', () => {
    const steps = startStepsFor({ hasCapture: false, desktop: false });
    const eggStep = steps.find((step) => String(step.selector).includes('home-egg-stock'));
    expect(eggStep).toBeTruthy();
    expect(eggStep?.body).toContain('登录');
    expect(eggStep?.body).not.toContain('小组');
  });

  test('各页步数：看板 2 / 家园 4 / 收集 3 / 附近 2 / 换蛋 3 / 我的 5', () => {
    expect(TOUR_SEGMENTS.dashboard).toHaveLength(2);
    expect(TOUR_SEGMENTS.home).toHaveLength(4);
    expect(TOUR_SEGMENTS.collection).toHaveLength(3);
    expect(TOUR_SEGMENTS.nearby).toHaveLength(2);
    expect(TOUR_SEGMENTS.groups).toHaveLength(3);
    expect(TOUR_SEGMENTS.profile).toHaveLength(5);
  });

  test('「我的」段按改版后首屏重写：身份卡 / 单次采集 / 持续采集 / 悬浮窗 / 设置', () => {
    expect(TOUR_SEGMENTS.profile.map((step) => step.id)).toEqual([
      'profile-identity',
      'profile-collect',
      'profile-live',
      'profile-overlay',
      'profile-settings',
    ]);
    expect(TOUR_SEGMENTS.profile.map((step) => step.anchor)).toEqual([
      'profile-identity',
      'profile-collect-card',
      'profile-collect-live',
      'profile-nearby-card',
      'profile-settings-list',
    ]);
    // 全部落在「我的」首页（section=data），不经旧的「我的身份」二级页
    expect(TOUR_SEGMENTS.profile.every((step) => step.profileSection === 'data')).toBe(true);

    const text = TOUR_SEGMENTS.profile.map((step) => `${step.title}${step.body}`).join('|');
    expect(text).toContain('身份卡');
    expect(text).toContain('单次采集');
    expect(text).toContain('持续采集');
    expect(text).toContain('悬浮窗');
    expect(text).toContain('设置');

    // 旧版两张独立卡的说法不能再出现
    for (const step of TOUR_SEGMENTS.profile) {
      expect(`${step.title}${step.body}`).not.toMatch(/本机采集卡|私有同步卡|点这里开始采集|云同步（可选）/);
    }
  });

  test('每步都有锚点或选择器（每步都能框到一个真实位置）', () => {
    for (const segment of TOUR_SEGMENT_ORDER) {
      for (const step of TOUR_SEGMENTS[segment]) {
        expect(Boolean(step.anchor || step.selector), `${segment}/${step.id} 缺少定位`).toBe(true);
      }
    }
  });

  test('条件步骤都标了 skipWhenMissing：锚点不存在时自动跳过，不留居中空卡', () => {
    const conditional = [
      ...TOUR_SEGMENTS.dashboard.filter((step) => String(step.selector).includes('transfer-task-list')),
      ...TOUR_SEGMENTS.home.filter((step) => String(step.selector).includes('home-pair-cards')),
      ...TOUR_SEGMENTS.home.filter((step) => String(step.selector).includes('egg-stock-character')),
      ...TOUR_SEGMENTS.home.filter((step) => String(step.selector).includes('egg-stock-grid')),
      ...TOUR_SEGMENTS.nearby.filter((step) => step.anchor === 'nearby-radar'),
      ...TOUR_SEGMENTS.groups.filter((step) => step.anchor === 'egg-matching-hub'),
      ...TOUR_SEGMENTS.groups.filter((step) => step.anchor === 'egg-hub-market-tab'),
      ...TOUR_SEGMENTS.groups.filter((step) => step.anchor === 'market-balance'),
      ...TOUR_SEGMENTS.groups.filter((step) => String(step.selector).includes('egg-hub-nav')),
    ];
    expect(conditional.length).toBeGreaterThanOrEqual(7);
    for (const step of conditional) {
      expect(step.skipWhenMissing, `${step.id} 应标 skipWhenMissing`).toBe(true);
    }

    // 无条件步骤不能被标记，否则会误跳过
    const stable = TOUR_SEGMENTS.dashboard.find((step) => step.anchor === 'dashboard-target');
    expect(stable?.skipWhenMissing).toBeFalsy();

    // 「我的」段的 6 个锚点在首屏常驻（无数据 / 未登录也在），不能误跳
    for (const step of TOUR_SEGMENTS.profile) {
      expect(step.skipWhenMissing, `${step.id} 不应标 skipWhenMissing`).toBeFalsy();
    }
  });

  test('删掉新人看不到的 group-card 步（只有已入组 + 管理视图才渲染）', () => {
    for (const segment of TOUR_SEGMENT_ORDER) {
      for (const step of TOUR_SEGMENTS[segment]) {
        expect(step.anchor).not.toBe('group-card');
        expect(step.anchor).not.toBe('group-setup');
      }
    }
  });

  test('换蛋段：五个入口 / 集市 / 签到积分各一步', () => {
    const titles = TOUR_SEGMENTS.groups.map((step) => step.title).join('|');
    expect(titles).toContain('入口');
    expect(titles).toContain('集市');
    expect(titles).toContain('积分');
  });

  test('小组下线（2026-12-08）：教程里不再出现小组 / 组内广场 / 我的收集', () => {
    const text = TOUR_SEGMENT_ORDER.flatMap((segment) => TOUR_SEGMENTS[segment])
      .map((step) => `${step.title}${step.body}`)
      .join('|');
    expect(text).not.toContain('小组');
    expect(text).not.toContain('组内广场');
    expect(text).not.toContain('我的收集');
    for (const segment of TOUR_SEGMENT_ORDER) {
      for (const step of TOUR_SEGMENTS[segment]) {
        expect(step.profileSection).not.toBe('groups');
      }
    }
  });

  test('家园段讲三块 + 蛋仓，不再说「分两页」', () => {
    const titles = TOUR_SEGMENTS.home.map((step) => step.title).join('|');
    const bodies = TOUR_SEGMENTS.home.map((step) => step.body).join('|');
    expect(titles).toContain('三块');
    expect(titles + bodies).toContain('蛋仓');
    expect(bodies).not.toContain('分两页');
  });

  test('本机（无采集桥）解析出的首启是「登录同步」版；同一环境取到的数组是同一份', () => {
    expect(detectStartEnv().hasCapture).toBe(false);
    expect(TOUR_SEGMENTS.start).toHaveLength(6);
    expect(TOUR_SEGMENTS.start.some((step) => step.anchor === 'profile-identity')).toBe(true);
    expect(TOUR_SEGMENTS.start).toBe(TOUR_SEGMENTS.start);
  });

  test('全部步骤都能取到，且 id 不重复（网页 25 步 / 有采集桥 26 步）', () => {
    const web = TOUR_SEGMENT_ORDER.flatMap((segment) => TOUR_SEGMENTS[segment]);
    expect(web).toHaveLength(25);

    const capture = [
      ...startStepsFor({ hasCapture: true, desktop: false }),
      ...TOUR_SEGMENT_ORDER.filter((segment) => segment !== 'start').flatMap(
        (segment) => TOUR_SEGMENTS[segment],
      ),
    ];
    expect(capture).toHaveLength(26);

    const ids = capture.map((step) => step.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
