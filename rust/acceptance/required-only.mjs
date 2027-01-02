import assert from 'node:assert/strict';

// In the reference run, retain TS parents while their required dependencies
// (invokeOrThrow) execute the real native bridge. Only optional imports see null.
// The normal native/wasm runs keep the original result and replay probes.
export function requiredOnly(mode) {
  if (mode !== 'required-only') return false;
  return {
    name: 'required-only-reference',
    enforce: 'pre',
    transform(code, id) {
      if (!id.endsWith('/src/shared/rustBridge.js')) return;
      const declaration = 'export const invoke = resolveBridge();';
      assert.ok(code.includes(declaration), 'rustBridge export changed');
      return code.replace(declaration, `
        const invoke = resolveBridge();
        if (!invoke) throw new Error('Native bridge required for reference dependencies');
        const optional = null;
        export { optional as invoke };
      `);
    },
  };
}
