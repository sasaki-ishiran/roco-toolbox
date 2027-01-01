import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const output = 'rust/bridge/dist';
mkdirSync(output, { recursive: true });
const target = resolve(process.env.CARGO_TARGET_DIR ?? 'target');
const wasm = 'wasm32-unknown-unknown';
const debug = process.argv.includes('--debug');
const profile = debug ? 'debug' : 'release';
const options = ['build', '--locked', '-p', 'roco-bridge'];
if (!debug) options.push('--release');
function build(args, env = process.env) {
  execFileSync('cargo', [...options, ...args], { stdio: 'inherit', env });
}

const wasmTarget = 'rust/bridge/dist/roco.wasm';
const nodeTarget = 'rust/bridge/dist/roco.node';

/** 产物自检：两个文件都必须存在、非空，且头部是各自的二进制魔数。 */
export function verifyArtifacts({ requireNative = true } = {}) {
  const problems = [];
  const read = (file) => {
    if (!existsSync(file)) {
      problems.push(`${file}: missing`);
      return null;
    }
    const bytes = readFileSync(file);
    if (bytes.length === 0) {
      problems.push(`${file}: empty`);
      return null;
    }
    return bytes;
  };
  const wasm = read(wasmTarget);
  if (wasm && !(wasm[0] === 0x00 && wasm[1] === 0x61 && wasm[2] === 0x73 && wasm[3] === 0x6d)) {
    problems.push(`${wasmTarget}: not a wasm module`);
  }
  if (requireNative) {
    const node = read(nodeTarget);
    if (node && !(node[0] === 0x4d && node[1] === 0x5a)) problems.push(`${nodeTarget}: not a PE/MZ native addon`);
  }
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  if (!pkg.build?.files?.includes('rust/bridge/dist/roco.node')) {
    problems.push('package.json build.files: missing rust/bridge/dist/roco.node');
  }
  if (!pkg.imports?.['#roco-runtime']) {
    problems.push('package.json imports: missing #roco-runtime runtime mapping');
  }
  return problems;
}

if (process.argv.includes('--check')) {
  const problems = verifyArtifacts();
  if (problems.length) {
    console.error('Rust bridge artifacts check failed:\n  ' + problems.join('\n  '));
    process.exit(1);
  }
  console.log('Rust bridge artifacts OK: ' + wasmTarget + ', ' + nodeTarget);
  process.exit(0);
}
if (!process.argv.includes('--wasm-only')) {
  const native = { win32: 'roco_bridge.dll', linux: 'libroco_bridge.so', darwin: 'libroco_bridge.dylib' }[process.platform];
  if (!native) throw new Error('Unsupported Node-API platform');
  const env = { ...process.env };
  if (process.platform === 'darwin') {
    env.RUSTFLAGS = (env.RUSTFLAGS ?? '') + ' -C link-arg=-undefined -C link-arg=dynamic_lookup';
  }
  build([], env);
  copyFileSync(resolve(target, profile, native), output + '/roco.node');
}
// A clean rustup installation only has the native standard library.
const sysroot = execFileSync('rustc', ['--print', 'target-libdir', '--target', wasm], { encoding: 'utf8' }).trim();
if (!existsSync(sysroot)) execFileSync('rustup', ['target', 'add', wasm], { stdio: 'inherit' });
build(['--target', wasm]);
copyFileSync(resolve(target, wasm, profile, 'roco_bridge.wasm'), output + '/roco.wasm');
if (!process.argv.includes('--wasm-only')) {
  const problems = verifyArtifacts();
  if (problems.length) {
    console.error('Rust bridge artifacts check failed:\n  ' + problems.join('\n  '));
    process.exit(1);
  }
}
