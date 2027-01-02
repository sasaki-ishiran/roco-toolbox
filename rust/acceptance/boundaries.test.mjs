import { frozen } from './frozen-suites.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';

const marker = 'qa-bridge-only';
function trace(op,result) {
  if(op==='buildNestPlans' && result?.length) result[0].account=marker;
  if(op==='buildMotherNestSuggestions' && result?.length) result[0][1].account=marker;
  if(op==='applyEggAction' && result?.ok && result.value.eggs.length) result.value.eggs[0].nature=marker;
  return result;
}
const json = value => JSON.parse(JSON.stringify(value));
const gameAccountKey='uid:123';
const stock = {id:'e',eggGameId:3227,nature:'固执',body:'',voice:'',kind:'ordinary',gameAccountKey};
const blank = {demands:[],eggs:[],trades:[],watermarks:{},orders:{},gifts:[],chances:{}};
const species=[{key:'a',gameId:801,name:'喵喵',number:'801',eggGameId:801,eggGroups:[6,9],maleCapable:true,genderRatio:{male:5,female:5}}];
const accounts=['20','3','甲'];
const owned=accounts.flatMap(account=>['公','母'].map(gender=>({gameId:801,name:'喵喵',gender,nature:'踏实',voiceDb:100,medalBody:'大块头',account,isShiny:false})));
const coverage={total:1,covered:0,cells:[{groupId:6,natureId:2,natureName:'踏实',grade:'大婉',state:'breedable'}],groupSummary:[],passedGroups:0,groupCount:1};
const plan={species,owned,mode:'perfect',coverage,coverageByAccount:new Map([...accounts].reverse().map(a=>[a,coverage]))};

function exercise(api) {
 const ids=[];
 const mother={...plan,owned:owned.map(p=>p.gender==='母'?{...p,nature:'开朗'}:p),grade:'大婉',criteria:{grades:['大婉'],targetMode:'perfect',recommendedNatures:true,bodies:[],voices:[]},academyNest:true,naturesOf:id=>{ids.push(id);return ['踏实'];},plans:accounts.map(account=>({account,slots:[],nestsUsed:0,nestsTotal:11}))};
 const sync=(state,capturedAt)=>api.applyEggAction(state,'g','a',{type:'stock-sync',gameAccountKey,capturedAt,complete:true,eggs:[{...stock}]},capturedAt);
 const first=sync(structuredClone(blank),100);
 const future={...first,futureEnvelope:{version:9},eggs:[...first.eggs,{...first.eggs[0],accountId:'b',id:'other',futureTag:{source:'v9'}}]};
 const second=sync(future,200);
 const stale=sync(second,150);
 const nests=api.buildNestPlans(plan);
 const mothers=api.buildMotherNestSuggestions(mother);
 const outputs={first:json(first),second:json(second),stale:json(stale),nests:json(nests),mothers:json([...mothers]),ids:[...ids]};
 globalThis.__qaProbe=trace;
 outputs.probes=[sync(structuredClone(blank),100).eggs[0]?.nature,api.buildNestPlans(plan)[0]?.account,api.buildMotherNestSuggestions(mother).get('20')?.account];
 return outputs;
}

async function run(mode) {
 process.env.ROCO_TS_ORACLE = '0';
 if(mode==='wasm') globalThis.__ROCO_WASM__=readFileSync(new URL('../bridge/dist/roco.wasm',import.meta.url)).toString('base64');
 globalThis.__qaProbe=(_,result)=>result;
 const server=await createServer({configFile:false,server:{middlewareMode:true,watch:null,hmr:false,ws:false},optimizeDeps:{noDiscovery:true},plugins: [{
  name:'result-probe',
  transform(code,id) {
   if(id.endsWith('/src/shared/rustBridge.js')) return code.replace('export const invoke = resolveBridge();','const real = resolveBridge(); export const invoke = real && ((op,args)=>globalThis.__qaProbe(op,real(op,args)));');
  }
 }]});
 try {
  const api={};
  for(const path of ['domain/nestPlan.ts','domain/motherNest.ts','shared/eggWorkflow.ts']) Object.assign(api,await server.ssrLoadModule('/src/'+path));
  return exercise(api);
 } finally {
  await server.close();
  delete globalThis.__qaProbe;
  delete globalThis.__ROCO_WASM__;
  delete process.env.ROCO_TS_ORACLE;
 }
}

const ts = frozen('boundaries');
assert.deepEqual(ts.second.futureEnvelope,{version:9});
assert.deepEqual(ts.second.eggs.find(egg=>egg.id==='other').futureTag,{source:'v9'});
assert.deepEqual(ts.stale,ts.second);
assert.deepEqual(ts.mothers.map(([a])=>a),accounts);
assert.ok(ts.ids.length>1 && ts.ids.every(id=>id===801));
for(const mode of ['native','wasm']) {
 const actual=await run(mode);
 for(const key of ['first','second','stale','nests','mothers']) test(mode+' '+key,()=>assert.deepEqual(actual[key],ts[key]));
 test(mode+' repeated species lookup',()=>assert.deepEqual([...new Set(actual.ids)],[801]));
 for(const [i,op] of ['applyEggAction','buildNestPlans','buildMotherNestSuggestions'].entries()) test(mode+' uses '+op+' output',()=>assert.equal(actual.probes[i],marker));
}


