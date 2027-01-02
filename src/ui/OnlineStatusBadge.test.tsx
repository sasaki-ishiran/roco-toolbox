import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { formatLogoutAgo, OnlineStatusBadge } from './OnlineStatusBadge';
import {
  clearLocalOnlineStatusCache,
  ONLINE_STATUS_CACHE_TTL_MS,
  writeLocalOnlineStatus,
} from '../api/onlineStatus';

const TOKEN_KEY = 'roco.deviceToken';

describe('OnlineStatusBadge', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    clearLocalOnlineStatusCache();
    window.localStorage.setItem(TOKEN_KEY, 'test-token-123');
  });

  afterEach(() => {
    cleanup();
    clearLocalOnlineStatusCache();
    window.localStorage.removeItem(TOKEN_KEY);
    globalThis.fetch = originalFetch;
  });

  test('无有效数字 UID 时不渲染任何内容且不发请求', () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const { container } = render(<OnlineStatusBadge uid="market:acc-1" />);
    expect(container.firstChild).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('默认只展示「查在线 · 5 积分」按钮不自动发请求，点击后实时查询成功显示「● 状态 · 时间」与扣分提示', async () => {
    const now = Date.now();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          cached: false,
          charged: 5,
          balance: 95,
          status: {
            uid: '123456789',
            online: true,
            statusText: '对战中',
            detail: { uid: '123456789', nick: '小洛克', battleStateName: '对战中', lastLogoutTime: null },
            checkedAt: now,
            expiresAt: now + 600_000,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(<OnlineStatusBadge uid="uid:123456789" />);
    expect(fetchMock).not.toHaveBeenCalled();

    const btn = screen.getByTestId('online-status-badge-btn');
    expect(btn.textContent).toContain('查在线 · 5 积分');

    fireEvent.click(btn);
    await waitFor(() => {
      const result = screen.getByTestId('online-status-badge-result').textContent ?? '';
      expect(result).toContain('●');
      expect(result).toContain('对战中 · ');
    });
    expect(screen.getByTestId('online-status-badge-notice').textContent).toContain('已扣 5 积分');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('命中全站共享缓存时提示「命中缓存，本次免费」', async () => {
    const now = Date.now();
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          cached: true,
          charged: 0,
          status: {
            uid: '987654321',
            online: false,
            statusText: '离线',
            detail: { uid: '987654321', nick: '', battleStateName: '', lastLogoutTime: null },
            checkedAt: now - 120_000,
            expiresAt: now + 480_000,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    ) as unknown as typeof fetch;

    render(<OnlineStatusBadge uid="987654321" />);
    fireEvent.click(screen.getByTestId('online-status-badge-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('online-status-badge-result').textContent).toContain('● 离线 · 2分钟前');
    });
    expect(screen.getByTestId('online-status-badge-notice').textContent).toBe('命中缓存，本次免费');
  });

  test('余额不足与上游失败时展示清晰错误提示', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: false,
          code: 'insufficient_points',
          balance: 2,
          required: 5,
          charged: 0,
          error: '积分不足，查询在线需要 5 积分',
        }),
        { status: 409, headers: { 'Content-Type': 'application/json' } },
      ),
    ) as unknown as typeof fetch;

    render(<OnlineStatusBadge uid="123456789" />);
    fireEvent.click(screen.getByTestId('online-status-badge-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('online-status-badge-error').textContent).toContain('积分不足');
    });
  });

  test('未登录点击时直接提示请先登录且不发请求', async () => {
    window.localStorage.removeItem(TOKEN_KEY);
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(<OnlineStatusBadge uid="123456789" />);
    fireEvent.click(screen.getByTestId('online-status-badge-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('online-status-badge-error').textContent).toContain('请先登录');
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('initialStatus 在 10 分钟有效期内时直接展示状态胶囊且不发请求', () => {
    const now = Date.now();
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(
      <OnlineStatusBadge
        uid="uid:123456789"
        initialStatus={{
          uid: '123456789',
          online: true,
          statusText: '对战中',
          checkedAt: now - 3 * 60_000,
          expiresAt: now + 7 * 60_000,
        }}
      />,
    );

    expect(screen.getByTestId('online-status-badge-result').textContent).toContain('● 对战中 · 3分钟前');
    expect(screen.queryByTestId('online-status-badge-btn')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('initialStatus 超过 10 分钟时展示按钮与历史参考（小时前/天前），点击可刷新覆盖', async () => {
    const now = Date.now();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          cached: false,
          charged: 5,
          balance: 95,
          status: {
            uid: '123456789',
            online: true,
            statusText: '在线',
            detail: { uid: '123456789', nick: '小洛克', battleStateName: '', lastLogoutTime: null },
            checkedAt: now,
            expiresAt: now + ONLINE_STATUS_CACHE_TTL_MS,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const checked3DaysAgo = now - 3 * 24 * 60 * 60 * 1000;
    render(
      <OnlineStatusBadge
        uid="123456789"
        initialStatus={{
          uid: '123456789',
          online: false,
          statusText: '离线',
          checkedAt: checked3DaysAgo,
          expiresAt: checked3DaysAgo + ONLINE_STATUS_CACHE_TTL_MS,
        }}
      />,
    );

    expect(screen.getByTestId('online-status-badge-btn').textContent).toContain('查在线 · 5 积分');
    expect(screen.queryByTestId('online-status-badge-history')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('online-status-badge-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('online-status-badge-result').textContent).toContain('● 在线 · 刚刚');
    });
    expect(screen.queryByTestId('online-status-badge-history')).toBeNull();
  });

  test('本地缓存与 initialStatus 同时存在时按 checkedAt 取较新一份，且不匹配 UID 时忽略', () => {
    const now = Date.now();
    writeLocalOnlineStatus({
      uid: '123456789',
      online: true,
      statusText: '在线',
      detail: { uid: '123456789', nick: '', battleStateName: '', lastLogoutTime: null },
      checkedAt: now - 5 * 60_000,
      expiresAt: now + 5 * 60_000,
    });

    const { rerender } = render(
      <OnlineStatusBadge
        uid="123456789"
        initialStatus={{
          uid: '123456789',
          online: false,
          statusText: '离线',
          checkedAt: now - 60_000,
          expiresAt: now + 9 * 60_000,
        }}
      />,
    );
    expect(screen.getByTestId('online-status-badge-result').textContent).toContain('● 离线 · 1分钟前');

    clearLocalOnlineStatusCache();
    rerender(
      <OnlineStatusBadge
        uid="123456789"
        initialStatus={{
          uid: '999999999',
          online: true,
          statusText: '在线',
          checkedAt: now - 60_000,
          expiresAt: now + 9 * 60_000,
        }}
      />,
    );
    expect(screen.queryByTestId('online-status-badge-result')).toBeNull();
    expect(screen.getByTestId('online-status-badge-btn')).toBeTruthy();
  });

  test('formatLogoutAgo 按分钟/小时/天正确格式化上次下线时间', () => {
    const now = Date.UTC(2027, 0, 2, 12, 0, 0);
    const nowSec = Math.floor(now / 1000);
    expect(formatLogoutAgo(nowSec - 30, now)).toBe('刚刚下线');
    expect(formatLogoutAgo(nowSec - 26 * 60, now)).toBe('26分钟前下线');
    expect(formatLogoutAgo(nowSec - 3 * 3600, now)).toBe('3小时前下线');
    expect(formatLogoutAgo(nowSec - 2 * 86400, now)).toBe('2天前下线');
  });

  test('10 分钟内离线态优先展示上次下线时间，兼容顶层 lastLogoutTime 与 detail.lastLogoutTime', async () => {
    const now = Date.now();
    const logout26mAgo = Math.floor((now - 26 * 60_000) / 1000);

    // 1. 列表缓存顶层 lastLogoutTime
    const { unmount } = render(
      <OnlineStatusBadge
        uid="123456789"
        initialStatus={{
          uid: '123456789',
          online: false,
          statusText: '离线',
          lastLogoutTime: logout26mAgo,
          checkedAt: now - 2 * 60_000,
          expiresAt: now + 8 * 60_000,
        }}
      />,
    );
    expect(screen.getByTestId('online-status-badge-result').textContent).toContain('● 离线 · 26分钟前下线');
    unmount();

    // 2. 主动查询返回 detail.lastLogoutTime
    const logout2hAgo = Math.floor((now - 2 * 60 * 60_000) / 1000);
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          cached: false,
          charged: 5,
          balance: 95,
          status: {
            uid: '555666777',
            online: false,
            statusText: '离线',
            detail: { uid: '555666777', nick: '离线玩家', battleStateName: '', lastLogoutTime: logout2hAgo },
            checkedAt: now,
            expiresAt: now + ONLINE_STATUS_CACHE_TTL_MS,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    ) as unknown as typeof fetch;

    render(<OnlineStatusBadge uid="555666777" />);
    fireEvent.click(screen.getByTestId('online-status-badge-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('online-status-badge-result').textContent).toContain('● 离线 · 2小时前下线');
    });
  });

  test('离线 30 分钟内保持直显下线时间；超过有效期（离线>30分钟 / 在线>10分钟）不展示过时提示，只留查询按钮', () => {
    const now = Date.now();
    const checked20mAgo = now - 20 * 60_000;
    const logout25mAgo = Math.floor((now - 25 * 60_000) / 1000);
    const checked2hAgo = now - 2 * 60 * 60_000;
    const logout3hAgo = Math.floor((now - 3 * 60 * 60_000) / 1000);

    // 离线 20 分钟（在 30 分钟有效期内）：直接展示
    const { rerender } = render(
      <OnlineStatusBadge
        uid="123456789"
        initialStatus={{
          uid: '123456789',
          online: false,
          statusText: '离线',
          lastLogoutTime: logout25mAgo,
          checkedAt: checked20mAgo,
          expiresAt: checked20mAgo + 30 * 60_000,
        }}
      />,
    );
    expect(screen.getByTestId('online-status-badge-result').textContent).toContain('● 离线 · 25分钟前下线');

    // 离线超过 30 分钟：不展示过时历史提示，只留查询按钮
    rerender(
      <OnlineStatusBadge
        uid="123456789"
        initialStatus={{
          uid: '123456789',
          online: false,
          statusText: '离线',
          lastLogoutTime: logout3hAgo,
          checkedAt: checked2hAgo,
          expiresAt: checked2hAgo + 30 * 60_000,
        }}
      />,
    );
    expect(screen.queryByTestId('online-status-badge-result')).toBeNull();
    expect(screen.queryByTestId('online-status-badge-history')).toBeNull();
    expect(screen.getByTestId('online-status-badge-btn').textContent).toContain('查在线 · 5 积分');

    // 在线超过 10 分钟：同样不展示过时历史提示，只留查询按钮
    rerender(
      <OnlineStatusBadge
        uid="123456789"
        initialStatus={{
          uid: '123456789',
          online: true,
          statusText: '对战中',
          lastLogoutTime: logout3hAgo,
          checkedAt: checked2hAgo,
          expiresAt: checked2hAgo + ONLINE_STATUS_CACHE_TTL_MS,
        }}
      />,
    );
    expect(screen.queryByTestId('online-status-badge-result')).toBeNull();
    expect(screen.queryByTestId('online-status-badge-history')).toBeNull();
    expect(screen.getByTestId('online-status-badge-btn').textContent).toContain('查在线 · 5 积分');
  });

  test('直显离线状态时旁边提供「刷新 · 5 积分」，点击传 force=true 强制刷新最新状态', async () => {
    const now = Date.now();
    const logout10mAgo = Math.floor((now - 10 * 60_000) / 1000);
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          cached: false,
          charged: 5,
          balance: 95,
          status: {
            uid: '123456789',
            online: true,
            statusText: '在线',
            detail: { uid: '123456789', nick: '已上线', battleStateName: '', lastLogoutTime: null },
            checkedAt: now,
            expiresAt: now + ONLINE_STATUS_CACHE_TTL_MS,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(
      <OnlineStatusBadge
        uid="123456789"
        initialStatus={{
          uid: '123456789',
          online: false,
          statusText: '离线',
          lastLogoutTime: logout10mAgo,
          checkedAt: now - 5 * 60_000,
          expiresAt: now + 25 * 60_000,
        }}
      />,
    );

    expect(screen.getByTestId('online-status-badge-result').textContent).toContain('● 离线 · 10分钟前下线');
    const refreshBtn = screen.getByTestId('online-status-badge-refresh-btn');
    expect(refreshBtn.textContent).toBe('刷新 · 5 积分');

    fireEvent.click(refreshBtn);
    await waitFor(() => {
      expect(screen.getByTestId('online-status-badge-result').textContent).toContain('● 在线 · 刚刚');
    });
    const reqInit = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(JSON.parse(String(reqInit.body))).toMatchObject({ uid: '123456789', force: true });
    expect(screen.getByTestId('online-status-badge-notice').textContent).toBe('已扣 5 积分');
  });
});
