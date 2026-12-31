import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { OnlineStatusBadge } from './OnlineStatusBadge';
import { clearLocalOnlineStatusCache } from '../api/onlineStatus';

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

  test('默认只展示「查在线（5分）」按钮不自动发请求，点击后实时查询成功显示状态与扣分提示', async () => {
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
    expect(btn.textContent).toContain('查在线（5分）');

    fireEvent.click(btn);
    await waitFor(() => {
      expect(screen.getByTestId('online-status-badge-result').textContent).toContain('对战中');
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
      expect(screen.getByTestId('online-status-badge-result').textContent).toContain('离线 · 2分钟前');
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
});
