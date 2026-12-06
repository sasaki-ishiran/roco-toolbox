import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
const script=resolve('scripts/deploy-web.mjs');
const PAGES_APK='https://roco-toolbox-downloads.pages.dev/android/roco-toolbox-latest.apk';
const XBZS_APK='https://xbzs.fun/dl/android/roco-toolbox-latest.apk';
function fixture(text='RocoServer',apkUrl=PAGES_APK){
 const root=mkdtempSync(join(tmpdir(),'roco-web-release-'));
 const dist=join(root,'retained-build');
 mkdirSync(join(dist,'assets'),{recursive:true});mkdirSync(join(dist,'android'));
 writeFileSync(join(dist,'index.html'),'<script src="/assets/index-QA123.js"></script>');
 writeFileSync(join(dist,'assets/index-QA123.js'),text);
 const manifest=JSON.stringify({versionCode:40,versionName:'1.5.6',apkUrl});
 for(const name of ['version.json','version-18.json'])writeFileSync(join(dist,'android',name),manifest);
 return {root,dist,run:(extra=[])=>spawnSync(process.execPath,[script,'--branch','main','--dist',dist,'--dry-run',...extra],{cwd:root,encoding:'utf8'})};
}
test('release can validate a uniquely named retained build without using or overwriting dist',()=>{
 const f=fixture();const r=f.run(['--approve-production']);
 assert.equal(r.status,0,r.stdout+r.stderr);assert.match(r.stdout,/QA123/);assert.match(r.stdout,/SHA-256/);
});
test('production manifest accepts every allowlisted download source',()=>{
 // 正式下载源允许列表：Pages 主源 + 用户自己的服务器 xbzs.fun（2026-12-06 起）
 for(const apkUrl of [PAGES_APK,XBZS_APK]){
  const r=fixture('RocoServer',apkUrl).run(['--approve-production']);
  assert.equal(r.status,0,`${apkUrl}\n${r.stdout}${r.stderr}`);
  assert.match(r.stdout,/正式清单/);
 }
});
test('production manifest still rejects internal, test and unlisted download sources',()=>{
 const rejected=[
  'https://roco-toolbox-downloads.pages.dev/internal/roco-toolbox-latest.apk',
  'https://test.roco-toolbox.pages.dev/android/roco-toolbox-latest.apk',
  'https://evil.example/android/roco-toolbox-latest.apk',
 ];
 for(const apkUrl of rejected){
  const r=fixture('RocoServer',apkUrl).run(['--approve-production']);
  assert.notEqual(r.status,0,`${apkUrl} 应被拒绝`);
  assert.match(r.stderr,/apkUrl 指向内测|apkUrl 不是正式包/);
  assert.match(r.stderr,/允许的正式地址/,'报错必须打印允许列表');
  assert.ok(r.stderr.includes(PAGES_APK)&&r.stderr.includes(XBZS_APK),'允许列表里两条都要打印');
 }
});
test('custom build paths keep production authorization and forbidden feature guards',()=>{
 assert.notEqual(fixture().run().status,0);
 const r=fixture('RocoServer 收集计划').run(['--approve-production']);
 assert.notEqual(r.status,0);assert.match(r.stderr,/内容断言/);
});
test('npm deploy scripts only go through the guarded release script',()=>{
 const pkg=JSON.parse(readFileSync(resolve('package.json'),'utf8'));
 for(const name of ['deploy:test','deploy:prod']){
  assert.match(pkg.scripts[name],/node scripts\/deploy-web\.mjs/,`${name} 必须走 scripts/deploy-web.mjs`);
  assert.doesNotMatch(pkg.scripts[name],/wrangler pages deploy/,`${name} 不允许直连 wrangler`);
 }
 assert.match(pkg.scripts['deploy:test'],/--branch test\b/);
 assert.match(pkg.scripts['deploy:prod'],/--branch main\b/);
 assert.doesNotMatch(pkg.scripts['deploy:prod'],/--approve-production/, '正式放行参数只能手动追加，不能写死');
});
test('npm verify still runs the copy gate',()=>{
 const pkg=JSON.parse(readFileSync(resolve('package.json'),'utf8'));
 assert.match(pkg.scripts.verify,/node tools\/lint-copy\.mjs/, 'verify 必须包含文案闸门');
});
