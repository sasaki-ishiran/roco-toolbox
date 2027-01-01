import { frozen } from './frozen-suites.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const demand={id:'d',groupId:'g',demanderAccountId:'a',eggGameId:3,natures:['勇敢'],body:'大块头',voice:'婉转声',quantity:1,fulfilled:0,status:'open'};
const egg={eggGameId:3,nature:'勇敢',body:'满体重',voice:'+100'};
const available={status:'available',kind:'normal'};
const cases=[
 ['voiceLabelOf',[null],''],['voiceLabelOf',[96],'婉转声'],['voiceLabelOf',[-100],'-100'],
 ['averageVoice',[-99,-98],-98],['averageVoice',[95,98],96],
 ['memberPairKeyOf',['z','a'],'a|z'],['exchangeKeyOf',['z','1','a','2'],'a:2|z:1'],
 ['giftClaimBlockedReason',['open','a','a'],'不能领自己送出的蛋'],
 ['giftClaimBlockedReason',['open','a','b'],null],
 ['giftClaimBlockedReason',['closed','a','b'],'这颗蛋已经被领走了'],
 ['neutralGroupWords',['组长在组内广场'],'管理员在集市'],
 ['obtainedAtOf',['2026-12-30T00:00:00Z'],'2026-12-30T00:00:00Z'],
 ['obtainedAtOf',['invalid'],null],
 ['canCirculateEgg',[available],true],
 ['canCirculateEgg',[{...available,incubating:true}],false],
 ['canCirculateEgg',[{...available,incubating:false}],true],
 ['canCirculateEgg',[{...available,kind:'shiny'}],false],
 ['canCirculateEgg',[{...available,kind:'special'}],false],
 ['canCirculateEgg',[{status:'reserved'}],false],
 ['canMatchDemand',[demand,egg],true],
 ['canMatchDemand',[demand,{...egg,nature:'温和'}],false],
 ['canMatchDemand',[demand,{...egg,voice:'-100'}],false],
];
assert.deepEqual(cases, frozen('shared'));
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

