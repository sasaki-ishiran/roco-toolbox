// 运行时适配自测（P3，T-20270101-02）：
// 1) Node 默认条件 → rustBridge.js 的 #roco-runtime 解析到 rocoRuntimeDefault.js → napi .node，真实调用 Rust；
// 2) workerd 条件 → rocoRuntimeWorkerd.js → 静态导入 roco.wasm 预编译模块，真实调用 Rust（用 esbuild 复现 workerd 打包）；
// 3) 桥产物缺失 → invoke === null，invokeOrThrow 显式抛 bridge-unavailable（不静默回退）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const bridgeJs = join(root, 'src/shared/rustBridge.js');
const wasmFile = join(root, 'rust/bridge/dist/roco.wasm');
const nodeFile = join(root, 'rust/bridge/dist/roco.node');

test('Node 默认解析到 native 桥并真实调用 Rust', async () => {
  assert.ok(existsSync(nodeFile), '缺少 rust/bridge/dist/roco.node，先跑 npm run rust:bridge');
  // 带上 query 避免与其他用例共享模块实例（模块内部条件解析相同）
  const mod = await import(`${pathToFileURL(bridgeJs).href}?runtime-test=native`);
  assert.equal(typeof mod.invoke, 'function');
  assert.deepEqual(mod.invoke('mutationKindOf', ['x']), { kind: 'special', specialCategory: 'special' });
  assert.equal(mod.invokeOrThrow('mutationKindOf', ['x']).kind, 'special');
});

test('workerd 条件静态导入预编译 wasm 并真实调用 Rust', async () => {
  assert.ok(existsSync(wasmFile), '缺少 rust/bridge/dist/roco.wasm，先跑 npm run rust:bridge');
  const esbuild = await import('esbuild');
  const dir = mkdtempSync(join(tmpdir(), 'roco-runtime-workerd-'));
  try {
    const entry = join(dir, 'entry.mjs');
    writeFileSync(
      entry,
      [
        `import { invoke, invokeOrThrow } from ${JSON.stringify(bridgeJs.replaceAll("\\", "/"))};`,
        'export const probe = () => ({ kind: invoke("mutationKindOf", ["x"]), threw: (() => { try { invokeOrThrow("mutationKindOf", ["x"]); return false; } catch { return true; } })() });',
      ].join('\n'),
    );
    const outfile = join(dir, 'bundle.mjs');
    const wasmBase64 = readFileSync(wasmFile).toString('base64');
    const built = await esbuild.build({
      entryPoints: [entry],
      bundle: true,
      format: 'esm',
      platform: 'node',
      target: 'node22',
      write: false,
      outfile,
      logLevel: 'silent',
      // workerd 打包时启用的条件：命中 package.json imports 的 workerd 分支
      conditions: ['workerd', 'import', 'default'],
      plugins: [
        {
          name: 'workerd-wasm-module',
          setup(build) {
            // workerd 里 `import m from './x.wasm'` 得到预编译的 WebAssembly.Module；这里等价模拟。
            build.onLoad({ filter: /\.wasm$/ }, () => ({
              contents: `export default new WebAssembly.Module(Uint8Array.from(atob(${JSON.stringify(wasmBase64)}), (c) => c.charCodeAt(0)).buffer);`,
              loader: 'js',
            }));
          },
        },
      ],
    });
    const code = built.outputFiles[0].text;
    writeFileSync(outfile, code);
    assert.ok(!code.includes('getBuiltinModule'), 'workerd 分支不应打入 Node 原生加载逻辑');
    assert.ok(!code.includes('roco.node'), 'workerd 分支不应引用 native 产物');
    const bundle = await import(pathToFileURL(outfile).href);
    const result = bundle.probe();
    assert.deepEqual(result.kind, { kind: 'special', specialCategory: 'special' });
    assert.equal(result.threw, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('桥产物缺失时显式报 bridge-unavailable', () => {
  const dir = mkdtempSync(join(tmpdir(), 'roco-runtime-missing-'));
  try {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    mkdirSync(join(dir, 'src/shared'), { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ type: 'module', imports: pkg.imports }, null, 2));
    for (const name of ['rustBridge.js', 'rocoRuntimeDefault.js', 'rocoRuntimeWasm.js', 'rocoRuntimeWorkerd.js']) {
      cpSync(join(root, 'src/shared', name), join(dir, 'src/shared', name));
    }
    // 故意不复制 rust/bridge/dist：resolveBridge 走 MODULE_NOT_FOUND → null
    const script = [
      `const m = await import(${JSON.stringify(pathToFileURL(join(dir, 'src/shared/rustBridge.js')).href)});`,
      'let out = { invoke: m.invoke };',
      'try { m.invokeOrThrow("mutationKindOf", ["x"]); } catch (e) { out = { invoke: m.invoke, name: e.name, reason: e.reason, message: e.message }; }',
      'console.log(JSON.stringify(out));',
    ].join('\n');
    const stdout = execFileSync(process.execPath, ['--input-type=module', '-e', script], { cwd: dir, encoding: 'utf8' });
    const out = JSON.parse(stdout.trim().split('\n').pop());
    assert.equal(out.invoke, null);
    assert.equal(out.name, 'RocoBridgeError');
    assert.equal(out.reason, 'bridge-unavailable');
    assert.match(out.message, /bridge-unavailable/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
