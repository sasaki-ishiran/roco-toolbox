import { frozen } from './frozen-suites.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createServer } from 'vite';

const empty = { listings: [], orders: [], ledger: [] };
const at = Date.parse('2026-12-30T16:00:00Z');
const hour = 3600_000;
const listing = { id: 'L', eggId: 'E', sellerAccountId: 's', price: 20, status: 'active', createdAt: at, updatedAt: at };
const order = { id: 'O', listingId: 'L', eggId: 'E', sellerAccountId: 's', buyerAccountId: 'b', price: 20, status: 'placed', createdAt: at };
const listed = { ...empty, listings: [listing], ledger: [{ id: 'i', accountId: 'b', delta: 100, reason: 'init', at }] };
const placed = { ...listed, orders: [order], ledger: [...listed.ledger, { id: 'h', accountId: 'b', delta: -20, reason: 'hold', orderId: 'O', at }] };
const delivered = { ...placed, orders: [{ ...order, status: 'delivered', deliveredAt: at + 1 }] };
const signed = { ...empty, ledger: [{ id: 's', accountId: 'b', delta: 50, reason: 'sign-in', at: at - 1 }] };
const balances = [[empty, 'b'], [placed, 'b'], [delivered, 's']];
const markets = {
  shanghaiDayKey: [[at - 1], [at]],
  accountBalance: balances, frozenBalance: balances, availableBalance: balances,
  hasSignedInToday: [[empty, 'b', at], [signed, 'b', at - 1], [signed, 'b', at]],
  initPoints: [[empty, 'b', at], [empty, 's', at, 3], [listed, 'b', at]],
  signIn: [[empty, 'b', at], [signed, 'b', at - 1], [signed, 'b', at]],
  chargeBotFeature: [[listed, 'b', at], [empty, 'b', at]],
  createListing: [1, 999, 0].map(price => [empty, { eggId: 'E', sellerAccountId: 's', price, at }]),
  changePrice: [[listed, 'L', 999, at + 1], [placed, 'L', 1, at], [empty, 'L', 1, at]],
  unlist: [[listed, 'L', at + 1], [placed, 'L', at]],
  placeOrder: ['b', 's', 'other'].map(buyerAccountId => [listed, { listingId: 'L', buyerAccountId, at }]),
  markDelivered: [[placed, 'O', at + 1], [delivered, 'O', at]],
  confirmOrder: [[delivered, 'O', at + 2], [placed, 'O', at]],
  cancelByBuyer: [[placed, 'O', at + 1], [delivered, 'O', at + 2]],
  expireUnDelivered: [[placed, at + 48 * hour], [placed, at + 48 * hour - 1], [empty, at, 3]],
  autoConfirmDelivered: [[delivered, at + 72 * hour + 1], [delivered, at + 72 * hour], [empty, at, 3]],
};

const species = ['贝贝', '阿狸', '阿狸'].map((name, i) => {
  const gameId = 203 - i;
  return { name, gameId, key: String(gameId), number: String(gameId), eggGameId: gameId, eggGroups: [3] };
});
const mother = { gameId: 201, account: '甲', gender: '母', nature: '勇敢', name: '阿狸',
  isShiny: false, voiceDb: 100, medalBody: '大块头' };
const time = new Date(at).toISOString();
const snapshot = { gameId: 12, accountKey: 'uid:12', accountName: '甲', eggs: [],
  exportedAt: time, importedAt: time, pets: [mother, { ...mother, gender: '公', nature: '胆小' }] };
const group = { catalogVersion: 'v1', criteriaId: 'perfect', members: [] };
const resource = { ...group, accounts: ['uid:10', 'uid:2'].map(accountKey =>
  ({ accountKey, sourceExportedAt: time, accountName: '甲', eggGameIds: [201], lines: [] })) };
const sorting = {
  buildMotherCoverage: [[{ ...group, species: [] }], [{ ...group, species, members: [{ accountId: 'a', resource }] }]],
  buildProductionLines: [[{ snapshots: [], species, mode: 'perfect' }], [{ snapshots: [snapshot], species, mode: 'perfect' }]],
};

function evaluate(api, op, inputs) {
  const args = structuredClone(inputs);
  let result;
  try { result = api[op](...args); }
  catch (error) { result = { error: error.message }; }
  assert.deepEqual(args, inputs, op + ' mutated input');
  if (!result?.ledger) return result;
  // Only new ledger ids contain a random suffix.
  const out = structuredClone(result);
  for (const row of out.ledger.slice(inputs[0].ledger.length)) {
    assert.ok(row.id.startsWith([row.reason, row.accountId, row.at, ''].join('-')));
    delete row.id;
  }
  return out;
}

const oracle = new Map(Object.entries(frozen('batch13')));
for (const mode of ['native', 'wasm']) {
  process.env.ROCO_TS_ORACLE = '0';
  if (mode === 'wasm') globalThis.__ROCO_WASM__ = readFileSync(new URL('../bridge/dist/roco.wasm', import.meta.url)).toString('base64');
  const server = await createServer({
    configFile: false, server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
    plugins: [{ name: 'batch13-probe', transform(code, id) {
      if (id.endsWith('/src/shared/rustBridge.js')) return code.replace('export const invoke = resolveBridge();',
        'const real = resolveBridge(); export const invoke = real && ((op,args) => globalThis.__batch13(op,real(op,args)));');
    } }],
  });
  try {
    let log = [];
    let override;
    globalThis.__batch13 = (op, raw) => {
      log.push({ op, raw: structuredClone(raw) });
      return override?.op === op ? override.value : raw;
    };
    const load = file => server.ssrLoadModule('/src/domain/' + file);
    await test(mode + ' breedable group interval', async () => {
      const { isBreedableGroup } = await load('eggs.ts');
      assert.deepEqual([1, 2, 2.5, 15, 16, NaN].map(isBreedableGroup), [false, true, true, true, false, false]);
      assert.deepEqual(frozen('constants').breedableGroupBounds, [2, 15]);
      assert.deepEqual(log.filter(x => x.op === 'breedableGroupBounds').map(x => x.raw), [[2, 15]]);
      override = { op: 'breedableGroupBounds', value: [4, 6] };
      try {
        const probe = await load('eggs.ts?batch13');
        assert.deepEqual([2, 4, 6, 15].map(probe.isBreedableGroup), [false, true, true, false]);
      } finally { override = undefined; }
    });
    for (const [op, cases] of Object.entries({ ...markets, ...sorting })) {
      await test(mode + ' ' + op, async () => {
        const api = await load(op === 'buildMotherCoverage' ? 'motherSharing.ts' :
          op === 'buildProductionLines' ? 'productionLines.ts' : 'market.ts');
        const results = cases.map(inputs => {
          log = [];
          const value = evaluate(api, op, inputs);
          {
            const call = log.find(x => x.op === op);
            assert.ok(call, 'missing ' + op + ' ' + JSON.stringify(value?.error));
            assert.ok(call.raw != null && !call.raw.unsupported, op + ' silently fell back');
            if (value?.error) assert.deepEqual(call.raw, value);
            if (op in sorting) assert.deepEqual(call.raw, value);
          }
          return value;
        });
        assert.ok(!results[0]?.error, JSON.stringify(results[0]));
        if (op === 'buildMotherCoverage') assert.deepEqual(results[1].map(row => row.eggGameId), [201, 202, 203]);
        if (op === 'buildProductionLines') assert.deepEqual(results[1][0].lines[0].natures, ['胆小', '勇敢']);
        assert.deepEqual(results, oracle.get(op));
        const read = typeof results[0] !== 'object' || op in sorting;
        const expected = read ? results[0] : { error: 'batch13-probe' };
        override = { op, value: structuredClone(expected) };
        try {
          if (read) assert.notDeepEqual(results[0], results[1]);
          assert.deepEqual(evaluate(api, op, cases[read ? 1 : 0]), expected, op + ' ignored Rust result');
        } finally { override = undefined; }
      });
    }
  } finally {
    await server.close();
    delete globalThis.__batch13;
    delete globalThis.__ROCO_WASM__;
    delete process.env.ROCO_TS_ORACLE;
  }
}
