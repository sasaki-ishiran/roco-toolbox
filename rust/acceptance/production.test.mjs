import { frozen } from './frozen-suites.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createServer} from 'vite';

const species=[{key:'a',gameId:801,name:'喵喵',number:'801',eggGameId:801,eggGroups:[6,9],maleCapable:true,genderRatio:{male:5,female:5}}];
const pets=['公','母'].map(gender=>({gameId:801,name:'喵喵',gender,nature:'踏实',voiceDb:100,medalBody:'大块头',account:'甲',isShiny:false}));
const coverage={total:1,covered:0,cells:[{groupId:6,natureId:2,natureName:'踏实',grade:'大婉',state:'breedable'}],groupSummary:[],passedGroups:0,groupCount:1};
const vectors=[];
for(const owned of [[],pets,pets.slice(0,1)]) {
 const input={species,owned,mode:'perfect',coverage,coverageByAccount:new Map([['甲',coverage]])};
 vectors.push(['buildNestPlans',[input]]);
 vectors.push(['buildMotherNestSuggestions',[{...input,owned:owned.map(p=>p.gender==='母'?{...p,nature:'开朗'}:p),grade:'大婉',criteria:{grades:['大婉'],targetMode:'perfect',recommendedNatures:true,bodies:[],voices:[]},academyNest:true,naturesOf:()=>['踏实'],plans:[{account:'甲',slots:[],nestsUsed:0,nestsTotal:11}]}]]);
}
const state={demands:[],eggs:[],trades:[],watermarks:{},orders:{},gifts:[],chances:{}};
for(const eggs of [[],[{id:'e',eggGameId:3227,nature:'固执',body:'',voice:'',kind:'ordinary',gameAccountKey:'uid:1'}]]) {
 vectors.push(['applyEggAction',[state,'g','a',{type:'stock-sync',gameAccountKey:'uid:1',capturedAt:1,complete:true,eggs},1]]);
}
vectors.push(['applyEggAction',[state,'g','a',{type:'unknown'},1]]);
vectors.push(['bodyMedalOf',[{small:2,big:98},98]],['heightPercentOf',[{min:1,max:2},199.96]],['weightPercentOf',[{small:2,big:98},94.96]]);

async function evaluate(mode) {
 const calls=[];
 globalThis.__qaTrace=op=>calls.push(op);
 process.env.ROCO_TS_ORACLE = '0';
 if(mode==='electron') {
   Object.defineProperty(process.versions,'electron',{value:'34.0.0',configurable:true});
   globalThis.__ROCO_WASM__=readFileSync(new URL('../bridge/dist/roco.wasm',import.meta.url)).toString('base64');
 }
 const server=await createServer({configFile:false,server:{middlewareMode:true,watch:null,hmr:false},optimizeDeps:{noDiscovery:true},plugins: [{
   name:'trace-actual-bridge',
   transform(code,id) {
    if(!id.endsWith('/src/shared/rustBridge.js')) return;
    return code.replace('export const invoke = resolveBridge();','const real = resolveBridge(); export const invoke = real && ((op,args)=>{globalThis.__qaTrace(op);return real(op,args)});');
   }
 }]});
 try {
   const api={};
   for(const path of ['domain/nestPlan.ts','domain/motherNest.ts','shared/eggWorkflow.ts','shared/bodySize.js']) Object.assign(api,await server.ssrLoadModule('/src/'+path));
   return vectors.map(([op,args])=>{
     calls.length=0;
     try {
       const result=api[op](...args);
       return {calls:[...calls],out:JSON.parse(JSON.stringify(result instanceof Map?[...result]:result))};
     } catch(e) {return {calls:[...calls],error:e.message};}
   });
 } finally {
   await server.close();
   delete globalThis.__qaTrace;
   delete process.env.ROCO_TS_ORACLE;
   if(mode==='electron'){ delete process.versions.electron;delete globalThis.__ROCO_WASM__; }
 }
}

const ts = frozen('production');
assert.ok(ts[2].out[0].pairings.length);
assert.ok(ts[3].out[0][1].pairings.length);
assert.equal(ts[7].out.eggs.length,1);
assert.ok(ts[8].error);
for(const mode of ['node','electron']) {
 const actual=await evaluate(mode);
 vectors.forEach(([op],i)=>test(mode+' '+op+' '+i,()=>{
   const {calls,...value}=actual[i];
   const {calls:baseline,...expected}=ts[i];
   assert.deepEqual(baseline,[]);
   assert.ok(calls.includes(op),'missing Rust invocation '+op);
   assert.deepEqual(value,expected);
 }));
}

