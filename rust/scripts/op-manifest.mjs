#!/usr/bin/env node
// Generate / verify the op -> (TS call sites, Rust dispatch arms, acceptance tests, ts fallback, golden samples) manifest.
// Usage:
//   node rust/scripts/op-manifest.mjs            # write ops-manifest.json + docs report
//   node rust/scripts/op-manifest.mjs --check    # verify the files on disk match the current sources (exit 0/1)
// Read-only with respect to everything except the two output files. No network, no cargo.
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname, relative, basename, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const posix = (p) => p.split(sep).join('/');
const rel = (p) => posix(relative(ROOT, p));

/* ------------------------------------------------------------------ walk */
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', '.git', 'coverage']);
function walk(dir, filter, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir).sort()) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, filter, out);
    else if (filter(full)) out.push(full);
  }
  return out;
}

/* ---------------------------------------------------- scan TS invoke calls */
const TS_EXT = new Set(['.ts', '.tsx', '.js']);
const CALL_RE = /\binvoke(?:!|\?\.)?\s*\(\s*(['"])([A-Za-z0-9_]+)\1/g;
// Required bridge entries: calling one of these is itself evidence that the op has NO TS fallback.
const REQUIRED_CALL_ENTRIES = ['invokeOrThrow'];
const REQUIRED_CALL_RE = new RegExp(
  String.raw`\b(?:${REQUIRED_CALL_ENTRIES.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\??\.?\(\s*(['"])([A-Za-z0-9_]+)\1`,
  'g',
);
// Helpers that forward a dynamic op name into `invoke(op, ...)` or a required bridge entry
// (`invokeOrThrow(op, ...)`). A helper whose own body calls a required entry is classified as
// `required-call` at its literal-op call sites (e.g. shinyCollection's motherResult -> invokeOrThrow).
const DYNAMIC_HELPERS = ['marketTransition', 'motherResult', 'stockFromRust', 'recommendedFromRust'];
const DYNAMIC_RE = new RegExp(
  String.raw`\b(${DYNAMIC_HELPERS.join('|')})\s*\(\s*(['"])([A-Za-z0-9_]+)\2`,
  'g',
);

const lineOf = (text, index) => {
  let line = 1;
  for (let i = 0; i < index; i += 1) if (text.charCodeAt(i) === 10) line += 1;
  return line;
};

function scanTsCalls(helperDefs) {
  const files = walk(join(ROOT, 'src'), (f) => TS_EXT.has(extname(f)));
  /** @type {Map<string, Array<{file:string,line:number,via:string,helper?:string}>>} */
  const ops = new Map();
  const add = (op, site) => {
    if (!ops.has(op)) ops.set(op, []);
    ops.get(op).push(site);
  };
  for (const full of files) {
    const text = readFileSync(full, 'utf8');
    const file = rel(full);
    REQUIRED_CALL_RE.lastIndex = 0;
    let m;
    while ((m = REQUIRED_CALL_RE.exec(text))) {
      add(m[2], { file, line: lineOf(text, m.index), via: 'required-call' });
    }
    CALL_RE.lastIndex = 0;
    while ((m = CALL_RE.exec(text))) {
      const via = m[0].includes('?.') ? 'optional-call' : 'direct-call';
      add(m[2], { file, line: lineOf(text, m.index), via });
    }
    DYNAMIC_RE.lastIndex = 0;
    while ((m = DYNAMIC_RE.exec(text))) {
      if (helperDefs[m[1]]?.requiredForward) {
        add(m[3], { file, line: lineOf(text, m.index), via: 'required-call', helper: m[1] });
      } else {
        add(m[3], { file, line: lineOf(text, m.index), via: `dynamic:${m[1]}`, helper: m[1] });
      }
    }
  }
  return ops;
}

function findDynamicHelperDefs() {
  const defs = {};
  const files = walk(join(ROOT, 'src'), (f) => TS_EXT.has(extname(f)));
  const requiredForwardRe = new RegExp(
    String.raw`\b(?:${REQUIRED_CALL_ENTRIES.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\??\.?\(\s*op\b`,
  );
  for (const helper of DYNAMIC_HELPERS) {
    for (const full of files) {
      const text = readFileSync(full, 'utf8');
      // allow generic parameter lists: `function marketTransition<T extends MarketState>(…)`
      const defRe = new RegExp(String.raw`function\s+${helper}\b`);
      const dm = defRe.exec(text);
      if (!dm) continue;
      const startLine = lineOf(text, dm.index);
      const lines = text.split('\n');
      let invokeLine = null;
      let requiredLine = null;
      for (let i = startLine - 1; i < lines.length; i += 1) {
        if (invokeLine === null && /\binvoke(?:!|\?\.)?\s*\(\s*op\b/.test(lines[i])) {
          invokeLine = i + 1;
        }
        if (requiredLine === null && requiredForwardRe.test(lines[i])) requiredLine = i + 1;
        if (invokeLine !== null && requiredLine !== null) break;
        if (i > startLine - 1 && /^\}/.test(lines[i])) break;
        if (i > startLine + 120) break;
      }
      defs[helper] = {
        file: rel(full), line: startLine, invokeLine,
        ...(requiredLine !== null ? { requiredLine, requiredForward: true } : {}),
      };
      break;
    }
  }
  return defs;
}

/* --------------------------------------------------- scan Rust dispatch arms */
function decodeRustString(raw) {
  // Only the escapes that can matter for op names.
  return raw.replace(/\\(.)/g, (_, c) => ({ n: '\n', t: '\t', r: '\r', '"': '"', '\\': '\\', '\'': '\'' }[c] ?? c));
}

function tokenizeRust(src) {
  const tokens = [];
  let i = 0;
  let line = 1;
  const isIdentStart = (c) => /[A-Za-z_]/.test(c);
  const isIdent = (c) => /[A-Za-z0-9_]/.test(c);
  while (i < src.length) {
    const c = src[i];
    if (c === '\n') { line += 1; i += 1; continue; }
    if (c === ' ' || c === '\t' || c === '\r') { i += 1; continue; }
    if (c === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i += 1;
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      i += 2;
      let depth = 1;
      while (i < src.length && depth > 0) {
        if (src[i] === '/' && src[i + 1] === '*') { depth += 1; i += 2; }
        else if (src[i] === '*' && src[i + 1] === '/') { depth -= 1; i += 2; }
        else { if (src[i] === '\n') line += 1; i += 1; }
      }
      continue;
    }
    // raw string r#"..."# / r"..." (not br#"..." or identifiers)
    if (c === 'r' && (src[i + 1] === '#' || src[i + 1] === '"')) {
      let j = i + 1;
      let hashes = 0;
      while (src[j] === '#') { hashes += 1; j += 1; }
      if (src[j] === '"') {
        j += 1;
        const end = `"${'#'.repeat(hashes)}`;
        const idx = src.indexOf(end, j);
        const body = idx < 0 ? src.slice(j) : src.slice(j, idx);
        const startLine = line;
        line += (body.match(/\n/g) || []).length;
        tokens.push({ type: 'str', value: body, line: startLine });
        i = idx < 0 ? src.length : idx + end.length;
        continue;
      }
    }
    if (c === '"') {
      let j = i + 1;
      let raw = '';
      const startLine = line;
      while (j < src.length && src[j] !== '"') {
        if (src[j] === '\\' && j + 1 < src.length) { raw += src[j] + src[j + 1]; j += 2; continue; }
        if (src[j] === '\n') line += 1;
        raw += src[j];
        j += 1;
      }
      tokens.push({ type: 'str', value: decodeRustString(raw), line: startLine });
      i = j + 1;
      continue;
    }
    if (isIdentStart(c)) {
      let j = i + 1;
      while (j < src.length && isIdent(src[j])) j += 1;
      tokens.push({ type: 'ident', value: src.slice(i, j), line });
      i = j;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (['=>', '==', '!=', '->', '::', '&&', '||', '<=', '>='].includes(two)) {
      tokens.push({ type: 'punct', value: two, line });
      i += 2;
      continue;
    }
    tokens.push({ type: 'punct', value: c, line });
    i += 1;
  }
  return tokens;
}

function isCfgTestAttr(t, i) {
  return (
    t[i]?.value === '#' && t[i + 1]?.value === '[' && t[i + 2]?.value === 'cfg' &&
    t[i + 3]?.value === '(' && t[i + 4]?.value === 'test' && t[i + 5]?.value === ')' &&
    t[i + 6]?.value === ']'
  );
}

function skipCfgTestItem(t, start) {
  // start points at the token right after `#[cfg(test)]`.
  let i = start;
  if (!t[i]) return i;
  if (t[i].value === '{') {
    let depth = 0;
    for (; i < t.length; i += 1) {
      if (t[i].value === '{') depth += 1;
      else if (t[i].value === '}') { depth -= 1; if (depth === 0) return i + 1; }
    }
    return i;
  }
  // mod tests { ... } / fn x() { ... } / use ...; / struct ...
  let j = i;
  let sawBrace = false;
  for (; j < t.length; j += 1) {
    if (t[j].value === '(' || t[j].value === '[') {
      // skip balanced groups
      const open = t[j].value;
      const close = open === '(' ? ')' : ']';
      let d = 0;
      for (; j < t.length; j += 1) {
        if (t[j].value === open) d += 1;
        else if (t[j].value === close) { d -= 1; if (d === 0) break; }
      }
      continue;
    }
    if (t[j].value === ';') return j + 1;
    if (t[j].value === '{') { sawBrace = true; break; }
  }
  if (!sawBrace) return j;
  let depth = 0;
  for (; j < t.length; j += 1) {
    if (t[j].value === '{') depth += 1;
    else if (t[j].value === '}') { depth -= 1; if (depth === 0) return j + 1; }
  }
  return j;
}

function stripCfgTest(tokens) {
  const out = [];
  let i = 0;
  while (i < tokens.length) {
    if (isCfgTestAttr(tokens, i)) {
      i = skipCfgTestItem(tokens, i + 7);
      continue;
    }
    // also drop #[test] attributes and their item inside non-excluded code (defensive)
    out.push(tokens[i]);
    i += 1;
  }
  return out;
}

function classifyRustLiteral(tokens, i, parenStack) {
  const prev = tokens[i - 1];
  const next = tokens[i + 1];
  const inMatches = parenStack[parenStack.length - 1] === 'matches';
  if (inMatches) return 'matches-macro';
  if (next?.value === '=>' || prev?.value === '|' || next?.value === '|') return 'match-arm';
  if (prev?.value === '==' || next?.value === '==') return 'comparison';
  return 'other-literal';
}

function scanRustDispatch() {
  const files = walk(join(ROOT, 'rust', 'bridge', 'src'), (f) => extname(f) === '.rs');
  /** @type {Map<string, Array<{file:string,line:number,kind:string}>>} */
  const occ = new Map();
  for (const full of files) {
    const src = readFileSync(full, 'utf8');
    const tokens = stripCfgTest(tokenizeRust(src));
    const parenStack = [];
    const file = rel(full);
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      if (tok.type === 'punct' && tok.value === '(') {
        const isMatches = tokens[i - 1]?.value === 'matches' && tokens[i - 2]?.value === '!';
        parenStack.push(isMatches ? 'matches' : 'other');
        continue;
      }
      if (tok.type === 'punct' && tok.value === ')') { parenStack.pop(); continue; }
      if (tok.type !== 'str') continue;
      const kind = classifyRustLiteral(tokens, i, parenStack);
      if (!occ.has(tok.value)) occ.set(tok.value, []);
      occ.get(tok.value).push({ file, line: tok.line, kind });
    }
  }
  return occ;
}

/* --------------------------------------------------------- golden coverage */
function scanGoldenCoverage() {
  const dir = join(ROOT, 'rust', 'acceptance', 'golden');
  /** @type {Map<string, string[]>} */
  const map = new Map();
  if (!existsSync(dir)) return map;
  for (const name of readdirSync(dir).sort()) {
    if (!name.endsWith('.json')) continue;
    const doc = JSON.parse(readFileSync(join(dir, name), 'utf8'));
    for (const entry of doc.entries ?? []) {
      if (!entry.op) continue;
      if (!map.has(entry.op)) map.set(entry.op, []);
      map.get(entry.op).push(entry.id);
    }
  }
  // Grouped legacy vectors use their original test adapters for projections, Maps and callbacks.
  const suiteDir = join(dir, 'suites');
  if (existsSync(suiteDir)) {
    for (const file of readdirSync(suiteDir).filter(f => f.endsWith('.json')).sort()) {
      const doc = JSON.parse(readFileSync(join(suiteDir, file), 'utf8'));
      for (const [suite, group] of Object.entries(doc.suites ?? {})) {
        for (const op of group.ops) {
          if (!map.has(op)) map.set(op, []);
          map.get(op).push(suite + '.' + op);
        }
      }
      for (const { op, id } of doc.entries ?? []) {
        if (!map.has(op)) map.set(op, []);
        map.get(op).push(id);
      }
    }
  }
  return map;
}

/* ------------------------------------------------------------ acceptance tests */
function scanTests(ops, opsByModule) {
  const dir = join(ROOT, 'rust', 'acceptance');
  const files = existsSync(dir)
    ? readdirSync(dir).filter((n) => n.endsWith('.test.mjs') && !n.startsWith('golden')).sort()
    : [];
  const texts = files.map((name) => ({ name, text: readFileSync(join(dir, name), 'utf8') }));
  const coverage = new Map();
  for (const op of ops.keys()) {
    const modules = [...new Set(ops.get(op).map((c) => basename(c.file, extname(c.file))))].sort();
    const hits = [];
    for (const { name, text } of texts) {
      const opHit = new RegExp(`(?<![A-Za-z0-9_])${op.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9_])`).test(text);
      const moduleHit = modules.filter((mod) => new RegExp(`(?<![A-Za-z0-9_$])${mod.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9_$])`).test(text));
      if (opHit || moduleHit.length > 0) {
        const via = opHit && moduleHit.length > 0 ? 'op+module' : opHit ? 'op' : 'module';
        hits.push({ file: `rust/acceptance/${name}`, via, ...(moduleHit.length > 0 ? { modules: moduleHit } : {}) });
      }
    }
    coverage.set(op, hits);
  }
  return coverage;
}

/* --------------------------------------------------- TS fallback heuristic */
const FALLBACK_SIGNALS = [
  { rx: /!\s*invoke\b/, label: '!invoke' },
  { rx: /\binvoke\s*===?\s*(?:null|undefined)\b/, label: 'invoke === null/undefined' },
  { rx: /\binvoke\s*!==?\s*(?:null|undefined)\b/, label: 'invoke !== null/undefined' },
  { rx: /\binvoke\s*&&/, label: 'invoke && ...' },
  { rx: /\bif\s*\(\s*invoke\b/, label: 'if (invoke)' },
  { rx: /\bif\s*\(\s*!rust\s*\)/, label: 'if (!rust)' },
];

function scanFallback(ops, helperDefs) {
  const fileCache = new Map();
  const readLines = (file) => {
    if (!fileCache.has(file)) fileCache.set(file, readFileSync(join(ROOT, file), 'utf8').split('\n'));
    return fileCache.get(file);
  };
  const out = new Map();
  for (const [op, calls] of ops) {
    const legacyCalls = calls.filter((c) => c.via !== 'required-call');
    if (legacyCalls.length === 0) {
      // All call sites go through a required bridge entry (e.g. invokeOrThrow): no TS fallback evidence by construction.
      out.set(op, { value: 'no', heuristic: true, migrated: true, evidence: [] });
      continue;
    }
    const files = [...new Set(legacyCalls.map((c) => c.file))].sort();
    const evidence = [];
    let fallbackYes = false;
    for (const c of legacyCalls) {
      if (c.via === 'optional-call') {
        fallbackYes = true;
        evidence.push({ file: c.file, line: c.line, signal: 'invoke?.() optional call' });
      }
      if (c.via.startsWith('dynamic:')) {
        const helper = c.helper;
        const def = helperDefs[helper];
        fallbackYes = true;
        evidence.push({ file: c.file, line: c.line, signal: `dynamic helper ${helper}()` });
        if (def) {
          const lines = readLines(def.file);
          const guardLine = lines.findIndex((l) => /!\s*invoke\b|\binvoke\s*===?\s*null\b|\bif\s*\(\s*invoke\b/.test(l));
          if (guardLine >= 0) evidence.push({ file: def.file, line: guardLine + 1, signal: 'helper ' + helper + ': ' + lines[guardLine].trim() });
          if (def.invokeLine) evidence.push({ file: def.file, line: def.invokeLine, signal: `helper ${helper} calls invoke(op, ...)` });
        }
      }
    }
    for (const file of files) {
      const lines = readLines(file);
      for (const { rx, label } of FALLBACK_SIGNALS) {
        const idx = lines.findIndex((l) => rx.test(l));
        if (idx >= 0) {
          fallbackYes = true;
          if (!evidence.some((e) => e.file === file && e.line === idx + 1 && e.signal === label)) {
            evidence.push({ file, line: idx + 1, signal: label });
          }
        }
      }
    }
    evidence.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.signal.localeCompare(b.signal));
    out.set(op, {
      value: fallbackYes ? 'yes' : 'no',
      heuristic: true,
      evidence,
    });
  }
  return out;
}

/* ------------------------------------------------------------------- build */
export function buildManifest() {
  const helperDefs = findDynamicHelperDefs();
  const tsOps = scanTsCalls(helperDefs);
  const rustOcc = scanRustDispatch();
  const golden = scanGoldenCoverage();
  const tests = scanTests(tsOps);
  const fallback = scanFallback(tsOps, helperDefs);

  const ops = [...tsOps.keys()].sort().map((op) => {
    const calls = [...tsOps.get(op)].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.via.localeCompare(b.via));
    // de-dup identical call records
    const uniqueCalls = calls.filter((c, i) => i === 0 || JSON.stringify(c) !== JSON.stringify(calls[i - 1]));
    const rust = [...(rustOcc.get(op) ?? [])].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.kind.localeCompare(b.kind));
    const dispatch = rust.filter((r) => r.kind !== 'other-literal');
    const t = tests.get(op) ?? [];
    const g = [...(golden.get(op) ?? [])].sort();
    return {
      op,
      calls: uniqueCalls,
      modules: [...new Set(uniqueCalls.map((c) => c.file))].sort(),
      rust,
      missingInRust: dispatch.length === 0,
      ...(rust.length > 0 && dispatch.length === 0 ? { rustNonDispatchOnly: true } : {}),
      tests: t,
      hasTestCoverage: t.length > 0,
      tsFallback: fallback.get(op),
      golden: g,
      hasGolden: g.length > 0,
    };
  });

  const totalCallSites = ops.reduce((n, o) => n + o.calls.length, 0);
  const summary = {
    totalOps: ops.length,
    totalCallSites,
    staticDirectOps: ops.filter((o) => o.calls.some((c) => c.via === 'direct-call')).length,
    optionalCallOps: ops.filter((o) => o.calls.some((c) => c.via === 'optional-call')).length,
    requiredCallOps: ops.filter((o) => o.calls.some((c) => c.via === 'required-call')).length,
    dynamicHelperOps: ops.filter((o) => o.calls.every((c) => c.via.startsWith('dynamic:'))).length,
    missingInRust: ops.filter((o) => o.missingInRust).length,
    opsWithTestCoverage: ops.filter((o) => o.hasTestCoverage).length,
    opsWithTsFallback: ops.filter((o) => o.tsFallback.value === 'yes').length,
    opsWithoutTsFallback: ops.filter((o) => o.tsFallback.value === 'no').length,
    opsWithGolden: ops.filter((o) => o.hasGolden).length,
    goldenEntries: ops.reduce((n, o) => n + o.golden.length, 0),
    tsModulesCallingOps: new Set(ops.flatMap((o) => o.modules)).size,
  };

  return {
    schema: 1,
    generatedBy: 'rust/scripts/op-manifest.mjs',
    testCoveredHeuristic: true,
    testCoverageRule: 'coarse-text: rust/acceptance/*.test.mjs (excluding golden*.test.mjs) mentions the op name or its TS module basename; means "mentioned in a test file", NOT per-op assertion/execution coverage; may overestimate',
    tsFallbackHeuristic: true,
    tsFallbackRule: 'evidence-based: required bridge entries (invokeOrThrow, via "required-call") never add TS fallback evidence; an op whose call sites are all required-call gets tsFallback {value:"no", migrated:true, evidence:[]}. Optional calls, dynamic helpers and file-level fallback signals are only counted for non-required call sites.',
    requiredCallEntries: REQUIRED_CALL_ENTRIES,
    summary,
    helperDefs,
    ops,
  };
}

/* -------------------------------------------------------------- markdown */
function shortRust(file) {
  return file.replace(/^rust\/bridge\/src\//, '');
}

function buildMarkdown(manifest) {
  const { summary, ops, helperDefs } = manifest;
  const L = [];
  L.push('# 去 TS 兼容 · invoke op 映射清单（2026-12-31）');
  L.push('');
  L.push('> 本文由 `node rust/scripts/op-manifest.mjs` 生成，数据源为 `rust/acceptance/ops-manifest.json`；`node rust/scripts/op-manifest.mjs --check` 校验清单与源码一致。**请勿手改**，改扫描规则请改生成器。');
  L.push('');
  L.push('## 统计');
  L.push('');
  L.push('| 指标 | 数值 |');
  L.push('| --- | ---: |');
  L.push(`| 总 op 数（TS 侧被调用、去重） | ${summary.totalOps} |`);
  L.push(`| 调用点总数（文件:行，去重） | ${summary.totalCallSites} |`);
  L.push(`| 含直接调用 \`invoke('op')\` 的 op | ${summary.staticDirectOps} |`);
  L.push(`| 含必需桥调用 \`invokeOrThrow('op')\` 的 op（无 TS 回退） | ${summary.requiredCallOps} |`);
  L.push(`| 含可选链 \`invoke?.('op')\` 调用的 op | ${summary.optionalCallOps} |`);
  L.push(`| 仅经动态 helper 传 op 名的 op | ${summary.dynamicHelperOps} |`);
  L.push(`| \`missingInRust\`（Rust 分发臂缺失） | ${summary.missingInRust} |`);
  L.push(`| 有既有验收测试覆盖的 op（启发式，见下；\`testCoveredHeuristic: true\`） | ${summary.opsWithTestCoverage} |`);
  L.push(`| 启发式判定带 TS 回退（\`tsFallback.value === 'yes'\`）的 op | ${summary.opsWithTsFallback} |`);
  L.push(`| 无 TS 回退证据（仅必需桥调用，\`migrated: true\`）的 op | ${summary.opsWithoutTsFallback} |`);
  L.push(`| 有金样本覆盖的 op | ${summary.opsWithGolden}（金样本 ${summary.goldenEntries} 条） |`);
  L.push(`| 调用 op 的 TS 模块数 | ${summary.tsModulesCallingOps} |`);
  L.push('');
  L.push('## 口径与判定规则');
  L.push('');
  L.push('- **TS 调用点**：扫描 `src/**/*.{ts,tsx,js}`（跳过 `node_modules/dist/build/.git/coverage`）。');
  L.push('  - 直接/可选调用：正则 `\\binvoke\\??\\.?\\(\\s*([\'"])([A-Za-z0-9_]+)\\1`，记录 `文件:行` 与 `via`（`direct-call` / `optional-call`）。');
  L.push('  - 必需桥调用：正则 `\\binvokeOrThrow\\??\\.?\\(\\s*([\'"])([A-Za-z0-9_]+)\\1`，记录 `via: required-call`；表示生产代码显式调用 `invokeOrThrow(\'op\', …)`（桥不可用/不支持即抛 `RocoBridgeError`），是 P1 去 TS 兼容的迁移标志，这类调用点不产生 TS 回退证据。后续同类必需调用入口加入 `REQUIRED_CALL_ENTRIES` 即可。');
  L.push('  - 经 helper 转发的必需桥调用：`helper(\'op\', …)` 的 helper 函数体内调用的是 `REQUIRED_CALL_ENTRIES` 中的入口且 op 为 `op` 形参（当前 `motherResult` → `invokeOrThrow(op, …)`）时，调用点同样记 `via: required-call`（附 `helper` 字段），不产生 TS 回退证据；helper 定义行见下表 `requiredForward`。');
  L.push('  - 动态 helper：`marketTransition(\'op\', …)`、`stockFromRust(\'op\', …)` 这类把字符串 op 名作为实参传入、在 helper 内再 `invoke(op, …)`（带 `!invoke` 守卫/可选链回退）的调用，按 helper 实参字面量记录（`via: dynamic:<helper>`），调用点即该 helper 调用所在行；helper 定义与 `invoke(op, …)` 行见下表。');
  L.push('  - 去重：同一 op 的 `(文件, 行, via)` 只记一次；按 `文件、行、via` 排序。');
  L.push('  - 注意：`invoke?.(' + "'op'" + ')` 与 `invoke(' + "'op'" + ')` 都计入；任务卡早期口径「130 个」只统计了不带可选链的 `invoke(' + "'op'" + ')`，本清单把可选链调用和动态 helper 一并计入，因此总数更大（以本清单为准）。');
  L.push('- **Rust 分发臂**：扫描 `rust/bridge/src/**/*.rs`，词法级剥离注释、字符串外内容按 token 处理，并跳过 `#[cfg(test)]` 修饰的整项（含 `mod tests { … }`）及其内部字面量。op 字符串字面量出现位置按上下文归类：`match-arm`（`match op` 分支）、`matches-macro`（`matches!(op, …)`）、`comparison`（`op == "…"`）、`other-literal`（其它位置的字符串字面量）。');
  L.push('  - 只有 `match-arm` / `matches-macro` / `comparison` 才算「在分发里」；若某 op 在 Rust 源码里只以 `other-literal` 出现，也标 `missingInRust: true` 并加 `rustNonDispatchOnly: true`。');
  L.push('  - 清单里 `rust` 字段列出该 op 在 Rust 侧的全部字面量位置及 kind。`rust/bridge/src/lib.rs` 先用 `matches!(op, …)` 把一批 op 路由到 `batch4/batch5/collection` 等子模块，再在 `match op` 里处理其余；两条路径都算分发。');
  L.push('- **既有验收覆盖**：在 `rust/acceptance/*.test.mjs`（排除 `golden*.test.mjs`，因为那是本次新增的金样本回归，不计入「既有」）中按文本判定：');
  L.push('  - 顶层字段 `testCoveredHeuristic: true` 与 `testCoverageRule` 明示：`hasTestCoverage` / `opsWithTestCoverage` 是粗粒度文本启发式（高估风险），不代表该 op 被逐条断言或真正执行；顶层 `tsFallbackHeuristic: true` 只描述非必需调用 op 的回退启发式，必需调用入口（`invokeOrThrow`）的 `no/migrated` 由调用入口类型确定。');
  L.push('  - `via: op`：文件文本出现 op 名（前后不能紧邻 `[A-Za-z0-9_]`）；');
  L.push('  - `via: module`：文件文本出现调用该 op 的任一 TS 模块文件名（去扩展名，如 `importDiff`、`shinyCollection`，前后不能紧邻 `[A-Za-z0-9_$]`）；');
  L.push('  - 两者都命中记 `op+module`。这是**粗粒度文本判定**：命中只代表该测试文件提及该 op/模块，不代表每条断言都实际调用到该 op，也可能因模块名是常见英文词（如 `market`、`backup`）而高估。');
  L.push('- **TS 回退体（启发式 + 必需调用入口判定）**：`tsFallback` 按证据判定：');
  L.push('  - 若一个 op 的调用点全部是 `required-call`（`invokeOrThrow(\'op\', …)`，含 `motherResult(\'op\', …)` 这类确定转发到 `invokeOrThrow(op, …)` 的 helper），该 op 不产生任何 TS 回退证据，固定为 `value: "no"`、`migrated: true`、`evidence: []`——桥不可用/不支持时显式抛错，不存在纯 TS 回退路径（如本清单的 `importDiff` 2 个 op 与 `shinyCollection` 19 个 op）。');
  L.push('  - 其余 op（仍有 `direct-call` / `optional-call` / 动态 helper 调用点）沿用文件级启发式：以下任一信号命中即标 `value: "yes"`，否则 `no`（不带 `migrated`）。仅为启发式而非语义分析，可能把同文件里为别的 op 写的回退算到本 op 头上：');
  L.push('    - 调用点本身是 `invoke?.(\'op\')` 可选链（`undefined` 时函数体内有默认/纯 TS 分支）；');
  L.push('    - 调用点经动态 helper（helper 内带 `!invoke` 守卫）；');
  L.push('    - 调用所在的 TS 文件（只统计该 op 的非 `required-call` 调用所在文件）内出现 `!invoke`、`invoke === null/undefined`、`invoke !== null/undefined`、`invoke && …`、`if (invoke)`、`if (!rust)` 之一。');
  L.push('  - 证据行见 JSON 的 `tsFallback.evidence`；`migrated: true` 只在全必需调用的 op 上出现；`required-call` 调用点本身不产生回退证据。');
  L.push('- **golden 覆盖**：`rust/acceptance/golden/*.json` 中所有 `entries[].op` 的去重集合；`y (N)` 表示有 N 条金样本以该 op 为被测入口。金样本的冻结/回放方式见 `rust/acceptance/golden-harness.mjs` 与回执。');
  L.push('- **按 TS 模块分组**：以调用点所在文件分组；同一个 op 被多个模块调用时在多个分组各出现一次，因此各组 op 数之和可能大于总 op 数。');
  L.push('');
  L.push('### 动态 / 转发 helper 定义');
  L.push('');
  L.push('| helper | 定义文件:行 | `invoke(op, …)` 行 | 分类 |');
  L.push('| --- | --- | --- | --- |');
  for (const [name, def] of Object.entries(helperDefs)) {
    L.push(`| \`${name}\` | \`${def.file}:${def.line}\` | \`${def.file}:${def.invokeLine ?? '?'}\` | ${def.requiredForward ? `required-forward → \`invokeOrThrow(op, …)\` @ \`${def.file}:${def.requiredLine}\`` : 'dynamic fallback (`invoke(op, …)`)'} |`);
  }
  L.push('');
  const missing = ops.filter((o) => o.missingInRust);
  L.push('### `missingInRust` 清单');
  L.push('');
  if (missing.length === 0) {
    L.push('无：全部被 TS 调用的 op 均在 Rust 分发臂（match-arm / matches!(op, …) / op == \"…\"）中出现。');
  } else {
    L.push('| op | 调用点 | Rust 字面量 | 说明 |');
    L.push('| --- | --- | --- | --- |');
    for (const o of missing) {
      L.push(`| \`${o.op}\` | ${o.calls.map((c) => `\`${c.file}:${c.line}\``).join('<br>')} | ${o.rust.length ? o.rust.map((r) => `\`${rel(join(ROOT, r.file))}:${r.line}\`(${r.kind})`).join('<br>') : '—'} | ${o.rustNonDispatchOnly ? '仅非分发字面量' : '未找到'} |`);
    }
  }
  L.push('');
  const modules = [...new Set(ops.flatMap((o) => o.modules))].sort();
  L.push('## 按 TS 模块分组');
  L.push('');
  for (const mod of modules) {
    const modOps = ops.filter((o) => o.modules.includes(mod));
    L.push(`### \`${mod}\`（${modOps.length} 个 op）`);
    L.push('');
    L.push('| op | 调用点 | Rust 文件 | 覆盖验收（既有） | TS 回退（启发式/必需调用） | golden 覆盖 |');
    L.push('| --- | --- | --- | --- | --- | --- |');
    for (const o of modOps) {
      const calls = o.calls.filter((c) => c.file === mod).map((c) => {
        const tag = c.via === 'direct-call' ? '' : c.via === 'optional-call' ? ' `invoke?.`' : c.via === 'required-call' ? ' `invokeOrThrow`' : ` \`${c.via}\``;
        return `\`${c.line}\`${tag}`;
      }).join('<br>');
      const rust = o.rust.length
        ? [...new Set(o.rust.map((r) => `${shortRust(r.file)}:${r.line}`))].join('<br>')
        : '**缺**';
      const tests = o.tests.length
        ? o.tests.map((t) => `\`${t.file.replace('rust/acceptance/', '')}\` (${t.via})`).join('<br>')
        : '—';
      const fb = o.tsFallback.value === 'yes' ? 'y' : o.tsFallback.migrated ? 'n (required-call)' : 'n';
      const g = o.hasGolden ? `y (${o.golden.length})` : 'n';
      L.push(`| \`${o.op}\` | ${calls} | ${rust} | ${tests} | ${fb} | ${g} |`);
    }
    L.push('');
  }
  L.push('## 附：op 总表（稳定排序）');
  L.push('');
  L.push('| # | op | 调用点 | Rust | 验收 | 回退 | golden |');
  L.push('| ---: | --- | ---: | ---: | ---: | :---: | :---: |');
  ops.forEach((o, i) => {
    L.push(`| ${i + 1} | \`${o.op}\` | ${o.calls.length} | ${o.rust.length} | ${o.tests.length} | ${o.tsFallback.value === 'yes' ? 'y' : o.tsFallback.migrated ? 'n (required-call)' : 'n'} | ${o.hasGolden ? 'y' : 'n'} |`);
  });
  L.push('');
  return L.join('\n');
}

/* ------------------------------------------------------------------- main */
const OUTPUT_JSON = join(ROOT, 'rust', 'acceptance', 'ops-manifest.json');
const OUTPUT_MD = join(ROOT, 'docs', '汇报', '去TS兼容-映射清单-2026-12-31.md');

function stableJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const check = process.argv.includes('--check');
  const manifest = buildManifest();
  const json = stableJson(manifest);
  const md = buildMarkdown(manifest);
  if (check) {
    const problems = [];
    for (const [file, expected] of [[OUTPUT_JSON, json], [OUTPUT_MD, md]]) {
      if (!existsSync(file)) { problems.push(`缺少 ${rel(file)}`); continue; }
      const actual = readFileSync(file, 'utf8');
      if (actual !== expected) problems.push(`${rel(file)} 与当前源码不一致（实际 ${actual.length} 字符，应为 ${expected.length} 字符）`);
    }
    if (problems.length) {
      for (const p of problems) console.error(`[op-manifest --check] ${p}`);
      console.error('[op-manifest --check] FAILED：请运行 node rust/scripts/op-manifest.mjs 重新生成');
      process.exit(1);
    }
    console.log(`[op-manifest --check] OK：${summaryLine(manifest.summary)}`);
  } else {
    mkdirSync(dirname(OUTPUT_JSON), { recursive: true });
    mkdirSync(dirname(OUTPUT_MD), { recursive: true });
    writeFileSync(OUTPUT_JSON, json);
    writeFileSync(OUTPUT_MD, md);
    console.log(`[op-manifest] wrote ${rel(OUTPUT_JSON)} (${Buffer.byteLength(json)} B) and ${rel(OUTPUT_MD)} (${Buffer.byteLength(md)} B)`);
    console.log(`[op-manifest] ${summaryLine(manifest.summary)}`);
  }
}

function summaryLine(s) {
  return `totalOps=${s.totalOps} callSites=${s.totalCallSites} direct=${s.staticDirectOps} required=${s.requiredCallOps} optional=${s.optionalCallOps} dynamicOnly=${s.dynamicHelperOps} missingInRust=${s.missingInRust} testCovered=${s.opsWithTestCoverage} tsFallback=${s.opsWithTsFallback} tsFallbackNo=${s.opsWithoutTsFallback} goldenOps=${s.opsWithGolden} goldenEntries=${s.goldenEntries} tsModulesCallingOps=${s.tsModulesCallingOps}`;
}
