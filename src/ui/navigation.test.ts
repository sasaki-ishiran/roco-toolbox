import { describe, expect, test } from 'vitest';
import {
  blessingOpenPending,
  eggStockPending,
  focusPending,
  initialNavigation,
  isSubpageNavigation,
  legacyLocation,
  resolveNavigation,
  type AppNavigation,
  type CollectionLocation,
  type NavigationIntent,
} from './navigation';

const EGG_LOCATION: CollectionLocation = { kind: 'studs', view: 'eggs' };

const openCollection = (current: AppNavigation, location: CollectionLocation): AppNavigation =>
  resolveNavigation(current, { type: 'open-collection', location });

describe('initialNavigation：旧页签 / 子视图映射', () => {
  test.each([
    ['dashboard', null, 'dashboard'],
    ['home', null, 'home'],
    ['myPets', null, 'collection'],
    ['coverage', null, 'collection'],
    ['pokedex', null, 'collection'],
    ['swap', 'eggs', 'groups'],
    ['swap', null, 'groups'],
    ['swap', 'sharing', 'groups'],
    ['import', null, 'profile'],
    [null, null, 'profile'],
    ['nope', null, 'profile'],
  ] as const)('lastTab=%s swapView=%s → page=%s', (lastTab, swapView, page) => {
    expect(initialNavigation(lastTab, swapView).page).toBe(page);
  });

  test('旧 myPets 进入精灵背包的全部精灵', () => {
    expect(initialNavigation('myPets', null).collection).toEqual({ kind: 'inventory' });
  });

  test('旧 coverage 进入种公覆盖矩阵', () => {
    expect(initialNavigation('coverage', null).collection).toEqual({
      kind: 'studs',
      view: 'coverage',
    });
  });

  test('旧 pokedex 书签进入收集页的图鉴视图', () => {
    expect(initialNavigation('pokedex', null).collection).toEqual({ kind: 'pokedex' });
  });

  test('旧 swap / market 书签统一落到换蛋页', () => {
    expect(initialNavigation('swap', 'nonsense').page).toBe('groups');
    expect(initialNavigation('swap', 'eggs').page).toBe('groups');
    expect(initialNavigation('swap', 'sharing').page).toBe('groups');
    expect(initialNavigation('market', null).page).toBe('groups');
  });

  test('默认（空存储）落在我的 · 游戏数据', () => {
    const nav = initialNavigation(null, null);
    expect(nav.page).toBe('profile');
    expect(nav.profileSection).toBe('data');
  });

  test('初始收集落点为母本未收集', () => {
    expect(initialNavigation('dashboard', null).collection).toEqual({
      kind: 'mothers',
      status: 'missing',
    });
  });
});

describe('resolveNavigation：打开图鉴意图', () => {
  test('open-collection pokedex 落到收集页图鉴', () => {
    const opened = openCollection(initialNavigation('dashboard', null), { kind: 'pokedex' });
    expect(opened.page).toBe('collection');
    expect(opened.collection).toEqual({ kind: 'pokedex' });
  });

  test('tab 意图回到收集页时保留图鉴子视图', () => {
    const inPokedex = openCollection(initialNavigation('dashboard', null), { kind: 'pokedex' });
    const back = resolveNavigation(inPokedex, { type: 'tab', page: 'collection' });
    expect(back.collection).toEqual({ kind: 'pokedex' });
  });
});

describe('resolveNavigation：意图', () => {
  test('切普通主导航只改 page，保留同次会话子视图', () => {
    const inEggs = openCollection(initialNavigation('dashboard', null), EGG_LOCATION);
    const dashboard = resolveNavigation(inEggs, { type: 'tab', page: 'dashboard' });
    expect(dashboard.page).toBe('dashboard');
    expect(dashboard.collection).toEqual(EGG_LOCATION);

    const back = resolveNavigation(dashboard, { type: 'tab', page: 'collection' });
    expect(back.page).toBe('collection');
    expect(back.collection).toEqual(EGG_LOCATION);
  });

  test('点「我的」页签回到首页分区（从身份/积分回来不再停在旧分区）', () => {
    // 我的 → 身份
    const inIdentity = resolveNavigation(initialNavigation('profile', null), {
      type: 'open-profile',
      section: 'identity',
    });
    expect(inIdentity.profileSection).toBe('identity');

    // 切走再点「我的」：必须回首页（data），不能继续显示身份那一屏
    const away = resolveNavigation(inIdentity, { type: 'tab', page: 'dashboard' });
    const back = resolveNavigation(away, { type: 'tab', page: 'profile' });
    expect(back.page).toBe('profile');
    expect(back.profileSection).toBe('data');

    // 积分分区同理
    const inPoints = resolveNavigation(initialNavigation('profile', null), {
      type: 'open-profile',
      section: 'points',
    });
    expect(resolveNavigation(inPoints, { type: 'tab', page: 'profile' }).profileSection).toBe('data');
  });

  test('重复直达同一目标也递增 focusRevision（聚焦 effect 必须重跑）', () => {
    const first = openCollection(initialNavigation('dashboard', null), EGG_LOCATION);
    const second = openCollection(first, EGG_LOCATION);
    expect(second.focusRevision).toBe(first.focusRevision + 1);
  });

  test('直达切换子视图后不再保留旧蛋组聚焦', () => {
    const focused = openCollection(initialNavigation('dashboard', null), {
      kind: 'studs',
      view: 'coverage',
      groupId: 5,
    });
    expect(focused.collection).toMatchObject({ groupId: 5 });
  });

  test('切普通主导航后再打开我的：分区回到首页', () => {
    const profile = resolveNavigation(initialNavigation('swap', 'sharing'), {
      type: 'open-profile',
      section: 'identity',
    });
    expect(profile.page).toBe('profile');
    expect(profile.profileSection).toBe('identity');
    expect(resolveNavigation(profile, { type: 'tab', page: 'dashboard' }).profileSection).toBe(
      'identity',
    );
  });
});

describe('货架 / 订单直达（2026-12-07 我的页四入口）', () => {
  test('open-market 切到换蛋页并落到集市的对应二级视图', () => {
    const mine = resolveNavigation(initialNavigation('profile', null), {
      type: 'open-market',
      view: 'mine',
    });
    expect(mine.page).toBe('groups');
    expect(mine.marketView).toBe('mine');

    const orders = resolveNavigation(mine, { type: 'open-market', view: 'orders' });
    expect(orders.page).toBe('groups');
    expect(orders.marketView).toBe('orders');
  });

  test('切页签 / 打开我的 / 打开蛋仓后清掉集市落地视图', () => {
    const opened = resolveNavigation(initialNavigation('profile', null), {
      type: 'open-market',
      view: 'orders',
    });
    const intents: NavigationIntent[] = [
      { type: 'tab', page: 'groups' },
      { type: 'open-profile', section: 'data' },
      { type: 'open-egg-stock' },
    ];
    for (const intent of intents) expect(resolveNavigation(opened, intent).marketView).toBeNull();
  });
});

describe('蛋仓直达（U2「我的」→ 换蛋 · 蛋仓，2026-11-25）', () => {
  test('open-egg-stock 切到换蛋页并挂起一次蛋仓请求', () => {
    const nav = resolveNavigation(initialNavigation('profile', null), { type: 'open-egg-stock' });
    expect(nav.page).toBe('groups');
    expect(eggStockPending(nav)).toBe(true);
    expect(nav.eggStockRevision).toBe(1);
  });

  test('请求被消费后仍记住来源是「我的」，返回该回我的而不是换蛋页', () => {
    const opened = resolveNavigation(initialNavigation('profile', null), { type: 'open-egg-stock' });
    expect(opened.eggStockFromProfile).toBe(true);
    const consumed = resolveNavigation(opened, {
      type: 'consume-egg-stock',
      revision: opened.eggStockRevision,
    });
    // 消费只影响「要不要再自动打开」，不影响来源：用户在蛋仓屏里点返回还得回「我的」
    expect(eggStockPending(consumed)).toBe(false);
    expect(consumed.eggStockFromProfile).toBe(true);
  });

  test('离开换蛋页（切页签 / 打开我的 / 去收集）后来源作废', () => {
    const opened = resolveNavigation(initialNavigation('profile', null), { type: 'open-egg-stock' });
    const intents: NavigationIntent[] = [
      { type: 'tab', page: 'groups' },
      { type: 'open-profile', section: 'data' },
      { type: 'open-collection', location: EGG_LOCATION },
    ];
    for (const intent of intents) {
      expect(resolveNavigation(opened, intent).eggStockFromProfile).toBe(false);
    }
  });

  test('重复直达同一目标也递增（第二次点也要重新打开蛋仓）', () => {
    const first = resolveNavigation(initialNavigation('profile', null), { type: 'open-egg-stock' });
    const consumed = resolveNavigation(first, {
      type: 'consume-egg-stock',
      revision: first.eggStockRevision,
    });
    expect(eggStockPending(consumed)).toBe(false);
    const second = resolveNavigation(consumed, { type: 'open-egg-stock' });
    expect(second.eggStockRevision).toBe(2);
    expect(eggStockPending(second)).toBe(true);
  });

  test('晚到的旧消费不能清掉后来的新请求', () => {
    const first = resolveNavigation(initialNavigation('profile', null), { type: 'open-egg-stock' });
    const second = resolveNavigation(first, { type: 'open-egg-stock' });
    const late = resolveNavigation(second, {
      type: 'consume-egg-stock',
      revision: first.eggStockRevision,
    });
    expect(late).toBe(second);
    expect(eggStockPending(late)).toBe(true);
  });
});

describe('focusRevision 消费', () => {
  test('成功后 consume-focus 关闭待聚焦；旧消费不改状态', () => {
    const nav = openCollection(initialNavigation('dashboard', null), EGG_LOCATION);
    expect(focusPending(nav)).toBe(true);

    const stale = resolveNavigation(nav, { type: 'consume-focus', revision: nav.focusRevision - 1 });
    expect(stale).toBe(nav);
    expect(focusPending(stale)).toBe(true);

    const consumed = resolveNavigation(nav, { type: 'consume-focus', revision: nav.focusRevision });
    expect(focusPending(consumed)).toBe(false);
  });

  test('晚到的旧消费不能清掉后来的新直达', () => {
    const first = openCollection(initialNavigation('dashboard', null), EGG_LOCATION);
    const second = openCollection(first, EGG_LOCATION);
    const late = resolveNavigation(second, {
      type: 'consume-focus',
      revision: first.focusRevision,
    });
    expect(focusPending(late)).toBe(true);
  });
});

describe('legacyLocation：新页面写回旧键', () => {
  const base = initialNavigation('dashboard', null);

  test('换蛋页 → swap/eggs', () => {
    expect(legacyLocation({ ...base, page: 'groups' })).toEqual({
      lastTab: 'swap',
      swapView: 'eggs',
    });
  });

  test('收集页的种公页不再写回已下线的 swap/eggs（2026-11-01 R2-5-M02）', () => {
    expect(legacyLocation({ ...base, page: 'collection', collection: EGG_LOCATION })).toEqual({
      lastTab: 'coverage',
      swapView: 'eggs',
    });
  });

  test('收集页的图鉴视图 → pokedex（保留换蛋子视图 eggs）', () => {
    expect(
      legacyLocation({ ...base, page: 'collection', collection: { kind: 'pokedex' } }),
    ).toEqual({ lastTab: 'pokedex', swapView: 'eggs' });
  });

  test('覆盖矩阵 → coverage', () => {
    expect(
      legacyLocation({
        ...base,
        page: 'collection',
        collection: { kind: 'studs', view: 'coverage' },
      }).lastTab,
    ).toBe('coverage');
  });

  test('库存 / 母本 → myPets；我的 → import；看板 → dashboard', () => {
    expect(
      legacyLocation({ ...base, page: 'collection', collection: { kind: 'inventory' } }).lastTab,
    ).toBe('myPets');
    expect(
      legacyLocation({ ...base, page: 'collection', collection: { kind: 'mothers', status: 'collecting' } })
        .lastTab,
    ).toBe('myPets');
    expect(legacyLocation({ ...base, page: 'profile' }).lastTab).toBe('import');
    expect(legacyLocation({ ...base, page: 'dashboard' }).lastTab).toBe('dashboard');
  });

  test('家园 → home', () => {
    expect(legacyLocation({ ...base, page: 'home' })).toEqual({
      lastTab: 'home',
      swapView: 'eggs',
    });
    expect(legacyLocation({ ...base, page: 'nearby' })).toEqual({
      lastTab: 'import',
      swapView: 'eggs',
    });
  });

  test('旧 market 书签回落到换蛋页（不再有顶层集市页签）', () => {
    expect(initialNavigation('market', null).page).toBe('groups');
  });

  test('不把新 page 字符串写进旧 lastTab', () => {
    for (const page of ['dashboard', 'collection', 'groups', 'profile', 'nearby'] as const) {
      const legacy = legacyLocation({ ...base, page });
      expect(['dashboard', 'myPets', 'coverage', 'swap', 'import']).toContain(legacy.lastTab);
      expect(legacy.lastTab).not.toBe('market');
    }
  });

  test('母本各子视图写回旧键后再启动仍能回到同一子视图', () => {
    for (const status of ['missing', 'collecting', 'collected'] as const) {
      const nav: AppNavigation = {
        ...base,
        page: 'collection',
        collection: { kind: 'mothers', status },
      };
      const legacy = legacyLocation(nav);
      expect(legacy.lastTab).toBe('myPets');
      expect(initialNavigation(legacy.lastTab, legacy.swapView).collection).toEqual({
        kind: 'mothers',
        status,
      });
    }
  });
});

describe('2027-01-01 6+4：只有 4 个扩展玩法是独立二级页，6 个核心常用回页内', () => {
  test('一级 4 主页（首页工作台 / 看板 / 收集主视图 / 换蛋主视图）均返回 false', () => {
    const profileHome = initialNavigation('import', null);
    expect(isSubpageNavigation(profileHome)).toBe(false);
    expect(isSubpageNavigation(resolveNavigation(profileHome, { type: 'tab', page: 'dashboard' }))).toBe(false);
    expect(isSubpageNavigation(resolveNavigation(profileHome, { type: 'tab', page: 'collection' }))).toBe(false);
    expect(isSubpageNavigation(resolveNavigation(profileHome, { type: 'tab', page: 'groups' }))).toBe(false);
    expect(isSubpageNavigation(resolveNavigation(profileHome, { type: 'open-market', view: 'browse' }))).toBe(false);
  });

  test('从首页点图鉴 / 背包 / 母本仍是收集页子视图，不隐藏主 Tab、不套全屏壳', () => {
    const fromDashboard = resolveNavigation(initialNavigation('dashboard', null), {
      type: 'open-collection',
      location: { kind: 'studs', view: 'coverage' },
    });
    expect(fromDashboard.collectionFromProfile).toBe(false);
    expect(isSubpageNavigation(fromDashboard)).toBe(false);

    const fromHome = resolveNavigation(initialNavigation('import', null), {
      type: 'open-collection',
      location: { kind: 'pokedex' },
    });
    expect(fromHome.collectionFromProfile).toBe(false);
    expect(isSubpageNavigation(fromHome)).toBe(false);

    // 在收集页内切换视图仍是一级收集页
    const switchedInSubpage = resolveNavigation(fromHome, {
      type: 'open-collection',
      location: { kind: 'inventory' },
    });
    expect(switchedInSubpage.collectionFromProfile).toBe(false);
    expect(isSubpageNavigation(switchedInSubpage)).toBe(false);

    const backHome = resolveNavigation(switchedInSubpage, { type: 'open-profile', section: 'data' });
    expect(backHome.collectionFromProfile).toBe(false);
    expect(isSubpageNavigation(backHome)).toBe(false);
  });

  test('附近 / 家园 / 精灵赐福是独立二级页；蛋仓、我的身份、积分都回页内', () => {
    const home = initialNavigation('import', null);
    expect(isSubpageNavigation(resolveNavigation(home, { type: 'tab', page: 'nearby' }))).toBe(true);
    expect(isSubpageNavigation(resolveNavigation(home, { type: 'tab', page: 'home' }))).toBe(true);
    expect(isSubpageNavigation(resolveNavigation(home, { type: 'open-profile', section: 'identity' }))).toBe(false);
    expect(isSubpageNavigation(resolveNavigation(home, { type: 'open-profile', section: 'points' }))).toBe(false);

    const eggStock = resolveNavigation(home, { type: 'open-egg-stock' });
    expect(eggStock.eggStockFromProfile).toBe(true);
    expect(isSubpageNavigation(eggStock)).toBe(false);

    const blessing = resolveNavigation(home, { type: 'open-blessing' });
    expect(blessing.blessingFromProfile).toBe(true);
    expect(blessingOpenPending(blessing)).toBe(true);
    expect(isSubpageNavigation(blessing)).toBe(true);

    // 切回换蛋主 Tab 后复位为一级主页
    const groupsMain = resolveNavigation(blessing, { type: 'tab', page: 'groups' });
    expect(groupsMain.blessingFromProfile).toBe(false);
    expect(isSubpageNavigation(groupsMain)).toBe(false);
  });
});
