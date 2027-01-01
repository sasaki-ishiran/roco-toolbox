import { frozen } from './frozen-suites.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';

const accounts = ['安', 'A'];
function input(order) {
  const species = [{key:'a',gameId:801,name:'喵喵',number:'801',eggGameId:801,eggGroups:[6,9],maleCapable:true,genderRatio:{male:5,female:5}}];
  const owned = order.flatMap(account => ['公','母'].map(gender => ({
    gameId:801,name:'喵喵',gender,nature:'踏实',voiceDb:100,medalBody:'大块头',account,isShiny:false,
  })));
  const coverage = {total:1,covered:0,cells:[{groupId:6,natureId:2,natureName:'踏实',grade:'大婉',state:'breedable'}],groupSummary:[],passedGroups:0,groupCount:1};
  return {species,owned,mode:'perfect',coverage,coverageByAccount:new Map(order.map(a=>[a,coverage]))};
}

async function plans(mode) {
  process.env.ROCO_TS_ORACLE = '0';
  if (mode === 'wasm') globalThis.__ROCO_WASM__ = readFileSync(new URL('../bridge/dist/roco.wasm',import.meta.url)).toString('base64');
  globalThis.__qaPlans = 0;
  const server = await createServer({
    configFile:false,server:{middlewareMode:true,watch:null,hmr:false,ws:false},optimizeDeps:{noDiscovery:true},
    plugins: [{name:'locale-probe',transform(code,id) {
      if (id.endsWith('/src/shared/rustBridge.js')) return code.replace('export const invoke = resolveBridge();',
        'const real = resolveBridge(); export const invoke = real && ((op,args)=>{const result=real(op,args); if(op==="buildNestPlans" && Array.isArray(result)) globalThis.__qaPlans++; return result;});');
    }}],
  });
  try {
    const { buildNestPlans } = await server.ssrLoadModule('/src/domain/nestPlan.ts');
    const results = [accounts,[...accounts].reverse()].map(order=>JSON.parse(JSON.stringify(buildNestPlans(input(order)))));
    assert.equal(globalThis.__qaPlans,2);
    return results;
  } finally {
    await server.close();
    delete globalThis.__qaPlans;
    delete globalThis.__ROCO_WASM__;
    delete process.env.ROCO_TS_ORACLE;
  }
}

const oracle = frozen('locale');
for (const result of oracle) {
  assert.deepEqual(result.map(p=>p.account), [...accounts].sort((a,b)=>a.localeCompare(b)));
  assert.ok(result.some(p=>p.pairings.length>0));
}
for (const mode of ['native','wasm']) test(mode+' tied account order and pairings follow runtime TS localeCompare',async()=>{
  const results = await plans(mode);
  for (const [i,result] of results.entries()) {
    assert.deepEqual(result.map(p=>p.account),oracle[i].map(p=>p.account));
    assert.deepEqual(result,oracle[i]);
  }
});
