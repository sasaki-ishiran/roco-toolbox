import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  getRustBridgeError,
  initRustBridge,
  invoke,
  invokeOrThrow,
  isRustBridgeReady,
} from './rustBridge';
import { initBridge as initBrowserBridge, resolveBridge as resolveBrowserBridge } from './rocoRuntimeBrowser';

const wasmPath = resolve(process.cwd(), 'rust/bridge/dist/roco.wasm');

describe('rustBridge (Batch 0 infra)', () => {
  it('Vitest (Node) 环境同步就绪并可调用 Rust op', async () => {
    expect(typeof invoke).toBe('function');
    expect(isRustBridgeReady()).toBe(true);
    expect(getRustBridgeError()).toBeNull();
    expect(await initRustBridge()).toBe(true);
    expect(invokeOrThrow('mutationKindOf', ['x'])).toEqual({
      kind: 'special',
      specialCategory: 'special',
    });
  });

  it('浏览器运行时通过独立 .wasm 资产异步实例化（含 arrayBuffer 兜底）', async () => {
    expect(resolveBrowserBridge()).toBeNull();

    const wasmBytes = readFileSync(wasmPath);
    const mockFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      clone: () => ({ ok: true }),
      arrayBuffer: async () => wasmBytes.buffer.slice(wasmBytes.byteOffset, wasmBytes.byteOffset + wasmBytes.byteLength),
    }));
    vi.stubGlobal('fetch', mockFetch);

    try {
      const browserInvoke = await initBrowserBridge();
      expect(typeof browserInvoke).toBe('function');
      expect(browserInvoke!('mutationKindOf', ['x'])).toEqual({
        kind: 'special',
        specialCategory: 'special',
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
