import { frozen } from './frozen-suites.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';

async function scenario(mode) {
 process.env.ROCO_TS_ORACLE = '0';
 if(mode==='wasm') globalThis.__ROCO_WASM__=readFileSync(new URL('../bridge/dist/roco.wasm',import.meta.url)).toString('base64');
 const server=await createServer({configFile:false,server:{middlewareMode:true,watch:null,hmr:false,ws:false},optimizeDeps:{noDiscovery:true}});
 try {
  const {emptyEggWorkflow,applyEggAction}=await server.ssrLoadModule('/src/shared/eggWorkflow.ts');
  const state={...emptyEggWorkflow(),chances:{b:{balance:1,grantedTotal:1,claimedTotal:0}},futureFlag:{format:4}};
  const gameAccountKey='uid:1';
  const stock={type:'stock-sync',capturedAt:1,gameAccountKey,complete:true,eggs:[{id:'e',nature:'固执',eggGameId:3227,body:'',voice:'',kind:'ordinary',gameAccountKey}]};
  const first=applyEggAction(state,'g','a',stock,1);
  const duplicate=applyEggAction(first,'g','a',stock,2);
  const posted=applyEggAction(first,'g','a',{type:'gift-publish',eggId:'e',id:'gift',note:'  测试  '},3);
  const claim={type:'gift-claim',id:'gift',claimId:'c1',gameAccountKey:'uid:2'};
  const claimed=applyEggAction(posted,'g','b',claim,4);
  const replay=applyEggAction(claimed,'g','b',claim,5);
  const cancel={type:'gift-cancel',id:'gift'};
  const cancelled=applyEggAction(posted,'g','a',cancel,6);
  const again=applyEggAction(cancelled,'g','a',cancel,7);
  assert.equal(duplicate,first);
  assert.equal(replay,claimed);
  assert.equal(again,cancelled);
  assert.equal(replay.chances.b.balance,0);
  assert.equal(replay.chances.b.claimedTotal,1);
  assert.equal(posted.chances.b.balance,1);
  assert.throws(()=>applyEggAction(claimed,'g','c',claim,8),/这颗蛋已经被领走了/);
  return JSON.parse(JSON.stringify({posted,claimed,cancelled}));
 } finally {
  await server.close();
  delete globalThis.__ROCO_WASM__;
  delete process.env.ROCO_TS_ORACLE;
 }
}
const oracle = frozen('gift-replay');
for(const mode of ['native','wasm']) test(mode+' stock and gift replay identity, cross-account debit and cancellation',async()=>assert.deepEqual(await scenario(mode),oracle));

