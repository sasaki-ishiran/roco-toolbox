import { frozen } from './frozen-suites.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

// Expected outputs frozen from the pre-bridge TS functions and eggWeights.json.
const pt = (x,y) => ({x,y});
const ratio = (male,female) => ({genderRatio:{male,female}});
const cases = [
  ['nearestFreeSpot',[[]],pt(-1,-1)],
  ['nearestFreeSpot',[[pt(0,0)]],pt(-8,-8)],
  ['buildClusterOffsets',[0],[]],
  ['buildClusterOffsets',[4],[pt(12,8),pt(4,8),pt(8,0),pt(0,0)]],
  ['arrangeClusters',[[]],[]],
  ['arrangeClusters',[[[pt(0,0)],[pt(0,0)]]],[[pt(0,0)],[pt(24,0)]]],
  ['backupFileName',['2026-12-30T00:00:00Z'],'小布助手备份-2026-12-30.json'],
  ['isToolboxBackup',[{type:'roco-toolbox-backup'}],true],
  ['isToolboxBackup',[{type:'locke-toolbox-backup'}],true],
  ['isToolboxBackup',[{}],false],
  ['isToolboxBackup',[{type:'unknown'}],false],
  ['genderShareOf',[null,'母'],0.5],
  ['genderShareOf',[ratio(0,0),'公'],0.5],
  ['canProduceGender',[ratio(2,8),'公'],false],
  ['canProduceGender',[ratio(8,2),'母'],true],
  ['canProduceGender',[{maleCapable:false},'公'],false],
  ['genderFactorOf',[ratio(8,2),'母'],0.4],
  ['isSkewedGender',[ratio(5,5)],false],
  ['isSkewedGender',[ratio(8,2)],true],
  ['speciesDisplayName',[null,'未知'],'未知'],
  ['speciesDisplayName',[{name:'甲',form:'冬'},'未知'],'甲_冬'],
  ['speciesDisplayName',[{name:'甲',form:'冬',officialName:'乙'},'未知'],'乙'],
  ['eggWeightOf',[null],null],
  ['eggWeightOf',['一窝蜂_冬'],{min:1.4,max:2.2,small:1.416,big:2.184}],
  ['requiredEggWeight',['满体重','一窝蜂'],{kind:'max',weight:2.2}],
  ['requiredEggWeight',['零体重','一窝蜂'],{kind:'min',weight:1.4}],
  ['requiredEggWeight',['正常','一窝蜂'],null],
  ['requiredEggWeight',['满体重','未知'],null],
  ['heightPercentOf',[{min:0,max:1},0.015],0.01],
];
assert.deepEqual(cases, frozen('domain'));

const addon = createRequire(import.meta.url)('../bridge/dist/roco.node');
const bytes = readFileSync(new URL('../bridge/dist/roco.wasm', import.meta.url));
const wasm = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
function invokeWasm(op,args) {
  const input = Buffer.from(JSON.stringify([op,args]));
  const ptr = wasm.alloc(input.length);
  try {
    new Uint8Array(wasm.memory.buffer,ptr,input.length).set(input);
    const pair = wasm.invoke(ptr,input.length);
    const out = Number(pair & 0xffffffffn);
    const len = Number(pair >> 32n);
    try { return JSON.parse(Buffer.from(wasm.memory.buffer,out,len).toString()); }
    finally { wasm.free(out,len); }
  } finally { wasm.free(ptr,input.length); }
}

for (const [op,args,expected] of cases) {
  test(JSON.stringify([op,args]), () => {
    const actual = [JSON.parse(addon.invoke(op,JSON.stringify(args))),invokeWasm(op,args)];
    assert.deepEqual(actual,[expected,expected]);
  });
}
