// Golden-sample harness shared by golden-freeze.mjs (TS oracle) and golden.test.mjs (native + wasm replay).
//
// - Loads production TS entries through vite SSR exactly like the existing acceptance tests, but WITHOUT any
//   probe/override plugin: bridge modes exercise the real production invoke path.
// - Encodes values into a JSON-safe canonical form that preserves undefined, NaN, -0, ±Infinity, Set, Map,
//   BigInt and typed arrays, and sorts object keys. Deep comparison is a canonical-string comparison.
// - Decodes the stored args back into JS values (Sets etc.) and wires the deterministic naturesOf callback.
import { createServer } from 'vite';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const GOLDEN_DIR = join(ROOT, 'rust', 'acceptance', 'golden');
export const WASM_PATH = join(ROOT, 'rust', 'bridge', 'dist', 'roco.wasm');
export const NODE_PATH = join(ROOT, 'rust', 'bridge', 'dist', 'roco.node');
const harnessRequire = createRequire(import.meta.url);
const NATIVE_ADDON_RE = /rust[\\/]bridge[\\/]dist[\\/]roco\.node$/;

/** Whether the native addon (roco.node) is currently present in Node's shared require cache. */
function nativeAddonLoaded() {
  return Object.keys(harnessRequire.cache).some((key) => NATIVE_ADDON_RE.test(key));
}

/* ------------------------------------------------------------ canonical codec */
export function encodeValue(value) {
  if (value === undefined) return { $undef: true };
  if (value === null) return null;
  const t = typeof value;
  if (t === 'boolean' || t === 'string') return value;
  if (t === 'number') {
    if (Number.isNaN(value)) return { $num: 'NaN' };
    if (Object.is(value, -0)) return { $num: '-0' };
    if (value === Infinity) return { $num: 'Infinity' };
    if (value === -Infinity) return { $num: '-Infinity' };
    return value;
  }
  if (t === 'bigint') return { $bigint: value.toString() };
  if (t === 'function') return { $function: value.name || 'anonymous' };
  if (t === 'symbol') return { $symbol: String(value) };
  if (Array.isArray(value)) return value.map((item) => encodeValue(item));
  if (value instanceof Date) return { $date: value.toISOString() };
  if (value instanceof Set) return { $set: [...value].map((item) => encodeValue(item)) };
  if (value instanceof Map) {
    return { $map: [...value.entries()].map(([k, v]) => [encodeValue(k), encodeValue(v)]) };
  }
  if (ArrayBuffer.isView(value)) {
    return { $typed: value.constructor?.name ?? 'TypedArray', data: [...value].map((n) => encodeValue(n)) };
  }
  if (t === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = encodeValue(value[key]);
    return out;
  }
  return { $unknown: String(value) };
}

export function decodeValue(encoded) {
  if (encoded === null || typeof encoded !== 'object') return encoded;
  if (Array.isArray(encoded)) return encoded.map((item) => decodeValue(item));
  const keys = Object.keys(encoded);
  if (keys.length === 1) {
    if (keys[0] === '$undef') return undefined;
    if (keys[0] === '$num') {
      const tag = encoded.$num;
      if (tag === 'NaN') return NaN;
      if (tag === '-0') return -0;
      if (tag === 'Infinity') return Infinity;
      if (tag === '-Infinity') return -Infinity;
      return Number(tag);
    }
    if (keys[0] === '$bigint') return BigInt(encoded.$bigint);
    if (keys[0] === '$set') return new Set(encoded.$set.map((item) => decodeValue(item)));
    if (keys[0] === '$map') {
      return new Map(encoded.$map.map(([k, v]) => [decodeValue(k), decodeValue(v)]));
    }
    if (keys[0] === '$date') return new Date(encoded.$date);
    if (keys[0] === '$typed') {
      const Ctor = globalThis[encoded.$typed];
      const data = encoded.data.map((n) => decodeValue(n));
      return typeof Ctor === 'function' ? new Ctor(data) : data;
    }
  }
  const out = {};
  for (const key of keys) out[key] = decodeValue(encoded[key]);
  return out;
}

export const encodeArgs = (args) => args.map((a) => encodeValue(a));
export const decodeArgs = (args) => args.map((a) => decodeValue(a));

/** Stable canonical JSON text used for deep comparison (key order irrelevant, special values tagged). */
export function canonicalText(value) {
  return JSON.stringify(encodeValue(value));
}

/** Compare two expect envelopes: {kind:'value', value} or {kind:'error', name, message}. */
export function expectEqual(actual, expected) {
  return canonicalText(actual) === canonicalText(expected);
}

export function describeDiff(actual, expected, maxLen = 1600) {
  const a = canonicalText(actual);
  const e = canonicalText(expected);
  if (a === e) return '';
  let i = 0;
  while (i < a.length && i < e.length && a[i] === e[i]) i += 1;
  const from = Math.max(0, i - 120);
  return [
    `first difference at char ${i}`,
    `  expected: …${e.slice(from, from + maxLen)}`,
    `  actual  : …${a.slice(from, from + maxLen)}`,
  ].join('\n');
}

/* ------------------------------------------------------------------ goldens */
export function goldenFiles() {
  if (!existsSync(GOLDEN_DIR)) return [];
  return readdirSync(GOLDEN_DIR)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => ({ name, path: join(GOLDEN_DIR, name), doc: JSON.parse(readFileSync(join(GOLDEN_DIR, name), 'utf8')) }));
}

export function loadAllEntries() {
  const out = [];
  for (const { name, doc } of goldenFiles()) {
    for (const entry of doc.entries ?? []) {
      out.push({ file: name, moduleFile: doc.module, fileMigrated: doc.migrated === true, ...entry });
    }
  }
  return out;
}

/* ------------------------------------------------------------ vite SSR modes */
function moduleKeyFor(moduleFile) {
  if (moduleFile.includes('importDiff')) return 'importDiff';
  if (moduleFile.includes('shinyCollection')) return 'shiny';
  if (moduleFile.includes('shinyIdentity')) return 'shinyIdentity';
  if (moduleFile.includes('genderRatio')) return 'genderRatio';
  if (moduleFile.includes('suggestions')) return 'suggestions';
  throw new Error(`unknown module for golden entry: ${moduleFile}`);
}

// P1 migrated modules must replay against real bridges. ts mode is only for absence probes.
export async function openModules(mode) {
  if (!['ts', 'native', 'wasm'].includes(mode)) throw new Error(`unknown mode ${mode}`);
  const prevOracle = process.env.ROCO_TS_ORACLE;
  const prevWasm = Object.getOwnPropertyDescriptor(globalThis, '__ROCO_WASM__');
  const restore = () => {
    if (prevOracle === undefined) delete process.env.ROCO_TS_ORACLE;
    else process.env.ROCO_TS_ORACLE = prevOracle;
    if (prevWasm === undefined) delete globalThis.__ROCO_WASM__;
    else Object.defineProperty(globalThis, '__ROCO_WASM__', prevWasm);
  };
  if (mode === 'ts') process.env.ROCO_TS_ORACLE = '1';
  else delete process.env.ROCO_TS_ORACLE;
  if (mode === 'wasm') globalThis.__ROCO_WASM__ = readFileSync(WASM_PATH).toString('base64');
  else delete globalThis.__ROCO_WASM__;

  // Bridge evidence: proves which real bridge implementation was constructed when rustBridge.js was evaluated.
  // - wasm: count WebAssembly.Instance constructions while the production modules / rustBridge.js load.
  // - native: the addon must end up in Node's shared require cache (createRequire(...).cache).
  const evidence = {
    wasmInstances: 0,
    nativeLoadedBefore: nativeAddonLoaded(),
    nativeLoaded: false,
    bridgeInvokeType: 'unloaded',
    mode,
  };
  const RealWasmInstance = WebAssembly.Instance;
  let wrappedWasmInstance = false;
  if (mode === 'wasm') {
    WebAssembly.Instance = new Proxy(RealWasmInstance, {
      construct(target, args, newTarget) {
        evidence.wasmInstances += 1;
        return Reflect.construct(target, args, newTarget);
      },
      apply(target, thisArg, args) {
        evidence.wasmInstances += 1;
        return Reflect.apply(target, thisArg, args);
      },
    });
    wrappedWasmInstance = true;
  }

  let server;
  try {
    server = await createServer({
      root: ROOT,
      // Only the negative fixture disconnects the bridge. Production has no TS oracle switch.
      plugins: mode === 'ts' ? [{ name: 'disconnected-bridge', transform(source, id) {
        if (id.endsWith('/src/shared/rustBridge.js')) return source.replace(
          'export const invoke = resolveBridge();', 'export const invoke = null;');
      } }] : [],
      configFile: false,
      logLevel: 'silent',
      server: { middlewareMode: true, watch: null, hmr: false, ws: false },
      optimizeDeps: { noDiscovery: true },
    });
    const mods = {
      importDiff: await server.ssrLoadModule('/src/domain/importDiff.ts'),
      shiny: await server.ssrLoadModule('/src/domain/shinyCollection.ts'),
      shinyIdentity: await server.ssrLoadModule('/src/domain/shinyIdentity.ts'),
      genderRatio: await server.ssrLoadModule('/src/domain/genderRatio.ts'),
      suggestions: await server.ssrLoadModule('/src/domain/suggestions.ts'),
      catalog: await server.ssrLoadModule('/src/data/catalog.ts'),
      backup: await server.ssrLoadModule('/src/domain/backup.ts'),
      parseBackupModule: await server.ssrLoadModule('/src/domain/parseBackup.ts'),
    };
    mods.parseBackup = mods.parseBackupModule.parseBackup;
    // Same vite SSR module graph as the production modules imported above: invoke is the resolved bridge
    // (null when ROCO_TS_ORACLE=1 or when the bridge artifact is missing, which means TS fallback).
    const bridge = await server.ssrLoadModule('/src/shared/rustBridge.js');
    evidence.bridgeInvokeType = typeof bridge.invoke;
    evidence.nativeLoaded = nativeAddonLoaded();
    return {
      mode,
      mods,
      bridge,
      evidence,
      async close() {
        try { await server.close(); } finally { restore(); }
      },
    };
  } catch (err) {
    if (server) await server.close().catch(() => {});
    restore();
    throw err;
  } finally {
    if (wrappedWasmInstance) WebAssembly.Instance = RealWasmInstance;
  }
}

/**
 * Replay one golden entry / scenario against loaded production modules.
 * Returns { expect, calls } where expect is the canonical envelope and calls is the naturesOf call log.
 */
export function replayEntry(mods, entry) {
  const modKey = moduleKeyFor(entry.module);
  const mod = mods[modKey];
  const fn = mod?.[entry.entry];
  if (typeof fn !== 'function') {
    return {
      expect: { kind: 'error', name: 'HarnessError', message: `missing export ${modKey}.${entry.entry}` },
      calls: [],
    };
  }
  const args = decodeArgs(entry.args ?? []);
  const calls = [];
  if (entry.callback) {
    const { placement, seq } = entry.callback;
    const cb = (eggId) => {
      const answer = [...seq[calls.length % seq.length]];
      calls.push({ eggId, answer: [...answer] });
      return [...answer];
    };
    if (placement.type === 'arg') {
      // args[index] is a placeholder slot when the scenario carries trailing optional args
      if (placement.index < args.length) args[placement.index] = cb;
      else if (placement.index === args.length) args.push(cb);
      else throw new Error(`callback arg index gap for ${entry.id}`);
    }
    else if (placement.type === 'prop') args[placement.argIndex][placement.key] = cb;
    else throw new Error(`unknown callback placement for ${entry.id}`);
  }
  try {
    const value = fn(...args);
    return { expect: { kind: 'value', value: encodeValue(value) }, calls };
  } catch (err) {
    // RocoBridgeError (src/shared/rustBridge.js) carries op/reason. They are part of the golden envelope for
    // migrated modules so the class of bridge failure (bridge-unavailable / unsupported / invalid-result) is
    // pinned by the regression, not just the error class name.
    const bridge = err && err.name === 'RocoBridgeError' && typeof err.op === 'string' && typeof err.reason === 'string';
    return {
      expect: {
        kind: 'error',
        name: err?.name ?? 'Error',
        ...(bridge ? { op: err.op, reason: err.reason } : {}),
        message: String(err?.message ?? err),
      },
      calls,
    };
  }
}
