import { frozen } from './frozen-suites.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createServer} from 'vite';

const species = [3386,3814,3814].map((gameId,i)=>({
  gameId,key:String(i),name:'宠物'+i,number:String(gameId),eggGameId:gameId,eggGroups:[9,6,1],maleCapable:true,
}));
const owned = ['20','3','安','A'].map((account,i)=>({
  account,gameId:3814,name:'宠物2',gender:i===0?'公':'母',nature:i===1?'认真':'固执',
  voiceDb:i===3?96:100,medalBody:'大块头',isShiny:false,captureId:'p'+i,
}));
const names={9:'九组'};
const slots=[9,6,12,9].map((groupId,i)=>({groupId,natureId:i,natureName:i===3?'认真':'固执',grade:'大婉'}));
const demands=['20','3','20','安','A','','X'].map((claimerAccountId,i)=>({id:String(i),status:i===6?'open':'done',claimerAccountId}));
const tags={'voice:100':[7,2,10],'voice:96':[1,3,4],'body:大':[3,2,7,10],'body:小':[4,1]};
const selected=['body:大','voice:96','voice:100'];
const coverageArgs=[[[],[],[],{},'perfect'],[slots,species,owned,names,'perfect'],[slots,species,[],names,'perfect'],[slots,species,owned,names,'medal']];
const catalog=[
  {...species[1],evolutionId:'20',name:'Ab',form:'冬',officialName:'AB_冬'},
  {...species[0],evolutionId:'3',name:'Beta'},
  {...species[2],gameId:3815,evolutionId:'20',name:'丙',number:'003'},
  {...species[0],key:'无蛋',gameId:999,eggGameId:undefined,name:'无蛋'},
];
const vectors={
  buildTagIndex:[
    [[],new Map(),{}],
    [owned.map((p,i)=>({...p,isShiny:i===0,isColorful:i<2,heightPercent:i?0:100,weightPercent:i?100:0})),new Map(species.map(s=>[s.gameId,s])),names],
    [[{...owned[0],gender:'未知',gameId:999,voiceDb:-96}],new Map(),{}],
  ],
  buildChainSearchIndex:[[[]],[catalog],[[catalog[0],catalog[0]]]],
  buildEggSearchIndex:[[[]],[catalog],[[catalog[3]]]],
  computeStudCoverage:coverageArgs,computeStudCoverageByAccount:coverageArgs,
  buildPriorityStuds:[[[],{}],[species,names],[[species[1]],{}]],
  completedDemandCounts:[[[]],[demands],[[demands.at(-1)]]],
  filterByTags:[[{},[]],[tags,selected],[tags,['voice:100','body:未知']],[tags,[]]],
  computeFacetCounts:[[{},[]],[tags,selected,[10,4,3,1],'voice'],[tags,selected,[]],[tags,[]]],
};

function normalize(op,result) {
  const indices=rows=>rows.cells.map(cell=>cell.matched.map(p=>owned.indexOf(p)));
  const refs=op==='computeStudCoverage'?indices(result):
    op==='computeStudCoverageByAccount'?[...result.values()].flatMap(indices):
    op==='buildPriorityStuds'?result.map(item=>species.indexOf(item.entry)):null;
  const value=result instanceof Map?[...result]:result;
  return {map:result instanceof Map,refs,value:JSON.parse(JSON.stringify(value))};
}

async function evaluate(mode) {
  process.env.ROCO_TS_ORACLE = '0';
  if(mode==='wasm') globalThis.__ROCO_WASM__=readFileSync(new URL('../bridge/dist/roco.wasm',import.meta.url)).toString('base64');
  const server=await createServer({configFile:false,server:{middlewareMode:true,watch:null,hmr:false,ws:false},optimizeDeps:{noDiscovery:true},
    plugins: [{name:'bridge-result-probe',transform(code,id) {
      if(id.endsWith('/src/shared/rustBridge.js')) return code.replace('export const invoke = resolveBridge();',
        'const real=resolveBridge(); export const invoke=real && ((op,args)=>globalThis.__qaValue(op,real(op,args)));');
    }}],
  });
  try {
    const api={};
    for(const name of ['studCoverage','studPriority','demandStats','petFilters']) Object.assign(api,await server.ssrLoadModule('/src/domain/'+name+'.ts'));
    const results={};
    for(const [op,inputs] of Object.entries(vectors)) {
      let empty,seen=0;
      globalThis.__qaValue=(name,value)=>value;
      const runs=inputs.map((args,i)=>{
        globalThis.__qaValue=(name,value)=>{
          if(name===op) {
            if(i===0) empty=structuredClone(value);
            if(i===1) seen++;
          }
          return value;
        };
        return normalize(op,api[op](...args));
      });
      // Replay the actual empty Rust result on populated input. A call followed
      // by recomputation in TS would still return the populated result.
      globalThis.__qaValue=(name,value)=>name===op && empty!==undefined?structuredClone(empty):value;
      let probe;
      try { probe=normalize(op,api[op](...inputs[1])); } catch(e) { probe={error:e.message}; }
      results[op]={runs,seen,probe};
    }
    return results;
  } finally {
    await server.close();
    delete globalThis.__qaValue;
    delete globalThis.__ROCO_WASM__;
    delete process.env.ROCO_TS_ORACLE;
  }
}
const ts = frozen('coverage');
assert.ok(ts.computeStudCoverage.runs[1].refs.flat().includes(0));
assert.deepEqual(ts.buildPriorityStuds.runs[1].refs,[2,0]);
assert.deepEqual(ts.completedDemandCounts.runs[1].value,[['20',2],['3',1],['安',1],['A',1]]);
assert.deepEqual(ts.filterByTags.runs[1].value,[2,3,7,10]);
for(const mode of ['native','wasm']) {
  const results=await evaluate(mode);
  for(const [op,{runs,seen,probe}] of Object.entries(results)) test(mode+' '+op,()=>{
    assert.equal(ts[op].seen,0);
    assert.ok(seen>0,'missing Rust operation '+op);
    assert.deepEqual(runs,ts[op].runs);
    assert.deepEqual(probe,ts[op].runs[0]);
  });
}

