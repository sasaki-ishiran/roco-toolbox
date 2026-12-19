import { afterEach, describe, expect, test, vi } from 'vitest';
import { SHELL_CAPTURE_URL, fetchShellCapture, takeNativeShare } from './nativeShare';

afterEach(() => {
  window.__rocoPendingShare = undefined;
  vi.unstubAllEnvs();
});

describe('原生壳分享进来的内容', () => {
  test('壳还没注入时返回 null', () => {
    expect(takeNativeShare()).toBeNull();
  });

  test('文本分享（旧备份 JSON）不再消费：取走后清空，返回 null', () => {
    window.__rocoPendingShare = { name: 'hatch-backup.json', text: '{"accounts":[]}' };
    expect(takeNativeShare()).toBeNull();
    expect(takeNativeShare()).toBeNull();
  });

  test('抓包分享：给出壳上的取用地址，默认走约定地址', () => {
    window.__rocoPendingShare = { kind: 'capture', name: 'capture-1.pcap' };
    expect(takeNativeShare()).toEqual({
      kind: 'capture',
      name: 'capture-1.pcap',
      url: SHELL_CAPTURE_URL,
    });
    expect(takeNativeShare()).toBeNull();
  });

  test('壳给了自定义取用地址时以它为准', () => {
    window.__rocoPendingShare = { kind: 'capture', name: 'x.pcap', url: 'https://example.invalid/a' };
    expect(takeNativeShare()).toEqual({
      kind: 'capture',
      name: 'x.pcap',
      url: 'https://example.invalid/a',
    });
  });

  test('注入的内容既不是抓包也不是文本时当作没有', () => {
    window.__rocoPendingShare = { name: 'bad.json' };
    expect(takeNativeShare()).toBeNull();
  });
});

describe('离线自持包（VITE_EAVON_OFFLINE=1）恢复文本分享（备份 JSON / 抓包 JSON）', () => {
  test('旧壳文本分享（无 kind 字段）：离线返回 text，只消费一次，取走后清空', () => {
    vi.stubEnv('VITE_EAVON_OFFLINE', '1');
    window.__rocoPendingShare = { name: 'hatch-backup.json', text: '{"accounts":[]}' };
    expect(takeNativeShare()).toEqual({
      kind: 'text',
      name: 'hatch-backup.json',
      text: '{"accounts":[]}',
    });
    expect(window.__rocoPendingShare).toBeUndefined();
    expect(takeNativeShare()).toBeNull();
  });

  test('新壳 kind=text：离线返回 text；没给 name 时 name 为空串', () => {
    vi.stubEnv('VITE_EAVON_OFFLINE', '1');
    window.__rocoPendingShare = { kind: 'text', name: 'capture.json', text: '{}' };
    expect(takeNativeShare()).toEqual({ kind: 'text', name: 'capture.json', text: '{}' });
    expect(window.__rocoPendingShare).toBeUndefined();
    expect(takeNativeShare()).toBeNull();

    window.__rocoPendingShare = { kind: 'text', text: '[]' };
    expect(takeNativeShare()).toEqual({ kind: 'text', name: '', text: '[]' });
  });

  test('离线也只认文本与抓包：没有 text、或 kind 既不是 text 也不是 capture 的注入当作没有', () => {
    vi.stubEnv('VITE_EAVON_OFFLINE', '1');
    window.__rocoPendingShare = { name: 'bad.json' };
    expect(takeNativeShare()).toBeNull();
    window.__rocoPendingShare = { kind: 'other', name: 'x.json', text: '{}' };
    expect(takeNativeShare()).toBeNull();
  });

  test('非离线（未设 flag）：kind=text 也保持旧行为丢弃（取走后清空）', () => {
    window.__rocoPendingShare = { kind: 'text', name: 'x.json', text: '{}' };
    expect(takeNativeShare()).toBeNull();
    expect(window.__rocoPendingShare).toBeUndefined();
  });
});

describe('从壳里取抓包字节', () => {
  test('拿不到时给出可读的错误', async () => {
    const original = globalThis.fetch;
    globalThis.fetch = () => Promise.reject(new Error('network down'));
    try {
      await expect(fetchShellCapture(SHELL_CAPTURE_URL)).rejects.toThrow(/重新分享/);
    } finally {
      globalThis.fetch = original;
    }
  });

  test('壳回了非 200 时也不静默当作空数据', async () => {
    const original = globalThis.fetch;
    globalThis.fetch = () =>
      Promise.resolve({
        ok: false,
        status: 500,
        arrayBuffer: async () => new ArrayBuffer(0),
      } as unknown as Response);
    try {
      await expect(fetchShellCapture(SHELL_CAPTURE_URL)).rejects.toThrow(/HTTP 500/);
    } finally {
      globalThis.fetch = original;
    }
  });
});
