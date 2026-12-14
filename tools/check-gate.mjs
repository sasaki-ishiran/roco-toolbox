#!/usr/bin/env node
/**
 * 动作闸门（2026-12-06，S12）。
 *
 * 背景：越权改 `src/`、跳过原型确认派 UI、从 test 构建发 main、未取证就把新口径写进方案——
 * 这些规则写在 `AGENTS.md` 里，靠人记没用。这个脚本把「动手前」变成一次可执行的检查：
 * 放行时说明依据，拦下时给出具体原因和下一步。
 *
 * 用法：
 *   node tools/check-gate.mjs code   [--task "<代号>"]
 *   # 改已有页面（默认 existing，不要原型）：测试站真页面 + 注入标注
 *   node tools/check-gate.mjs ui --test-url "https://test.roco-toolbox.pages.dev/..." \
 *     --annotator --acceptance <docs/验收/*.md> --approval "<用户原话>"
 *   # 全新页面：出原型
 *   node tools/check-gate.mjs ui --target=prototype --prototype <原型.html> \
 *     --acceptance <docs/验收/*.md> --approval "<用户原话>"
 *   node tools/check-gate.mjs deploy --branch test|main --receipt <回执.md>
 *
 * `ui --target=prototype` 不只看确认：原型要引用共用外壳、真实构建 CSS（≥100KB 或含
 * `.shadow-card`）、可标注（annotator 脚本 + `data-ann` ≥ 40）、登记在
 * `docs/设计资产/registry.json`；横屏稿只警告。以上硬检查缺一条都拒绝。
 * `design-assets --check` 的全仓校验不在派活闸门里（独立台账修复任务）。
 *
 * 通用：
 *   - 退出码 0 = 放行，1 = 拒绝；拒绝时一条原因一行；
 *   - 加 `--json` 输出 {action, ok, checks:[{name, ok, detail}], warnings:[...]}；
 *   - 加 `--strict`：清单引用的路径不存在时直接拒绝（日期过期仍只警告）；
 *   - **只读**：只跑 `git status` / `git rev-parse` / `git rev-list`、读文件与 dist 目录，
 *     不联网、不写任何文件（需要 fetch / 构建时由人自己做，闸门只报缺什么）。
 *
 * 已知边界（不冒充的能力）：
 *   - 只按 `git status` 的路径判断有没有碰业务代码，不分析改动内容；
 *   - 工作区身份按目录名判断（`wt-phase15` / 主仓库 / `wt-*`），识别不出时**失败关闭**（拒绝）；
 *   - 不覆盖「打包」「删除或覆盖」两类红线动作，也不替代 check-receipt / check-review 的细节校验；
 *   - 防不住存心绕过（比如硬编码跳过），它的作用是让默认路径先撞一下。
 */
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { reportChecklists } from './checklist-freshness.mjs';

const TOOLS_DIR = dirname(fileURLToPath(import.meta.url));

/** 助理常驻的两个工作区（目录名 / 绝对路径）。命中即不许改业务代码。 */
const ASSISTANT_WORKSPACE_NAME = 'wt-phase15';
const MAIN_REPO = 'D:\\desk\\洛克工具箱';

/** 业务代码目录：改动落在这里就要过闸门。 */
const GATED_DIRS = ['src', 'scripts', 'tools', 'functions'];

/**
 * 受管业务目录（改这些路径就要过 code 闸；助理工作区一律不许改）
 * 最近核对：2026-12-08
 * 核对方式：`ls -d src scripts tools functions`
 * 下次核对：新增/重命名 src 顶级模块后，或每季度
 */
const CHECKLISTS = [
  { name: '受管业务目录', checkedAt: '2026-12-08', items: GATED_DIRS },
];

const ACTIONS = ['code', 'ui', 'deploy'];

/** 真实构建 CSS 的最低体积；低于它的本地 CSS 必须含 `.shadow-card` 才算。 */
const MIN_CSS_BYTES = 100 * 1024;

/** 解析 `--key value` / `--key=value` / `--flag`。 */
export function parseArgs(argv) {
  const flags = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') {
      flags.json = true;
      continue;
    }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq > 2) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
        continue;
      }
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = true;
      }
      continue;
    }
    flags._.push(arg);
  }
  return flags;
}

const check = (name, ok, detail) => ({ name, ok, detail });

/** 跑一条 git 命令（不抛异常，结果交给调用方判断）。 */
function git(args, cwd) {
  const run = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  const failedToStart = run.error ? `无法执行 git：${run.error.message}` : '';
  return {
    status: run.status ?? 1,
    stdout: run.stdout ?? '',
    stderr: (run.stderr ?? '').trim() || failedToStart,
  };
}

/** 解析短路径（Windows 8.3）与符号链接，保证和命令行传入的路径能按同一形式比较。 */
function canonicalPath(target) {
  try {
    return realpathSync.native(target);
  } catch {
    return resolve(target);
  }
}

/** 仓库根目录；不是 git 仓库时退回当前目录（随后 git status 会失败并给出原因）。 */
function repoRoot(cwd) {
  const run = git(['rev-parse', '--show-toplevel'], cwd);
  const top = run.stdout.trim();
  return run.status === 0 && top ? canonicalPath(top) : resolve(cwd);
}

function isFile(target) {
  try {
    return statSync(target).isFile();
  } catch {
    return false;
  }
}

function isDir(target) {
  try {
    return statSync(target).isDirectory();
  } catch {
    return false;
  }
}

/** 取 `git status --porcelain -z` 的路径（含暂存 / 未暂存 / 未跟踪；重命名两侧都算）。 */
function changedPaths(root) {
  const run = git(['status', '--porcelain=v1', '-z', '--untracked-files=all'], root);
  if (run.status !== 0) {
    return { ok: false, detail: `git status 失败：${run.stderr || `退出码 ${run.status}`}` };
  }
  const parts = run.stdout.split('\0');
  const paths = [];
  for (let i = 0; i < parts.length; i += 1) {
    const entry = parts[i];
    if (!entry) continue;
    const code = entry.slice(0, 2);
    paths.push(entry.slice(3));
    // 重命名 / 复制：`R  <新路径>\0<旧路径>\0`，旧路径也要算改动
    if (code.startsWith('R') || code.startsWith('C')) {
      const original = parts[i + 1];
      if (original) {
        paths.push(original);
        i += 1;
      }
    }
  }
  return { ok: true, paths };
}

/** 路径落在哪个受管目录（`src/` 等）；不在受管目录返回 null。 */
function gatedDirOf(path) {
  const normalized = path.replace(/\\/g, '/').replace(/^\.\//, '');
  const top = normalized.split('/')[0];
  return GATED_DIRS.includes(top) ? top : null;
}

/** 判断当前工作区身份：assistant（不许改业务代码）/ impl（wt-*）/ unknown（失败关闭）。 */
function workspaceKind(root) {
  const name = basename(root);
  if (resolve(root).toLowerCase() === resolve(MAIN_REPO).toLowerCase()) {
    return { kind: 'assistant', reason: `主仓库 ${MAIN_REPO}` };
  }
  if (name.toLowerCase() === ASSISTANT_WORKSPACE_NAME) {
    return { kind: 'assistant', reason: `工作区 ${name}` };
  }
  if (/^wt-/i.test(name)) {
    return { kind: 'impl', reason: `实现工作区 ${name}` };
  }
  return { kind: 'unknown', reason: `工作区 ${root}` };
}

/** 在 `docs/会话台账.md` 里按「独立代号」找一行，避免 S1 命中 S12。 */
function ledgerHasTask(root, code) {
  const ledger = join(root, 'docs', '会话台账.md');
  if (!isFile(ledger)) {
    return { ok: false, detail: '找不到 docs/会话台账.md，无法核对代号' };
  }
  const text = readFileSync(ledger, 'utf8');
  const escaped = code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`(^|[^0-9A-Za-z_-])${escaped}(?=[^0-9A-Za-z_-]|$)`, 'i');
  if (!pattern.test(text)) {
    return { ok: false, detail: `docs/会话台账.md 里没有代号「${code}」` };
  }
  return { ok: true, detail: `docs/会话台账.md 里有代号「${code}」` };
}

function excerpt(text, max = 24) {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function readApproval(flags) {
  return typeof flags.approval === 'string' ? flags.approval.trim() : '';
}

function approvalCheck(flags) {
  const approval = readApproval(flags);
  const ok = approval.length >= 4;
  return check(
    'approval',
    ok,
    ok
      ? `带用户原话（${approval.length} 字）：${excerpt(approval)}`
      : '缺少 --approval "<用户原话>" 或不足 4 字：没有用户明确确认，不许当作已确认',
  );
}

/** 归一化路径，用于跟 registry 里的 path 比对（Windows 大小写不敏感）。 */
function normalizeRepoPath(value) {
  return value.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
}

/** 原型是否登记在 `docs/设计资产/registry.json` 的 assets[].files[].path 里。 */
function registryHasPath(root, repoPath) {
  const registryFile = join(root, 'docs', '设计资产', 'registry.json');
  if (!isFile(registryFile)) {
    return { ok: false, detail: '找不到 docs/设计资产/registry.json：原型没有登记进设计资产台账' };
  }
  let data;
  try {
    data = JSON.parse(readFileSync(registryFile, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    return { ok: false, detail: `docs/设计资产/registry.json 解析失败：${error.message}` };
  }
  const assets = Array.isArray(data.assets) ? data.assets : [];
  const target = normalizeRepoPath(repoPath);
  const registered = assets.some(
    (asset) =>
      Array.isArray(asset?.files) &&
      asset.files.some((file) => typeof file?.path === 'string' && normalizeRepoPath(file.path) === target),
  );
  return registered
    ? { ok: true, detail: `已在 docs/设计资产/registry.json 登记：${repoPath}` }
    : { ok: false, detail: `原型未登记：${repoPath}（docs/设计资产/registry.json 的 assets[].files[].path 里没有）` };
}

/** 提取 HTML 里的 stylesheet href（属性引号可省略）。 */
function stylesheetHrefs(html) {
  const hrefs = [];
  for (const tag of html.matchAll(/<link\b[^>]*>/gi)) {
    if (!/\brel\s*=\s*["']?stylesheet/i.test(tag[0])) continue;
    const href = tag[0].match(/\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i);
    const value = href?.[1] ?? href?.[2] ?? href?.[3];
    if (value) hrefs.push(value);
  }
  return hrefs;
}

/**
 * 真实构建 CSS（2026-12-06 加硬）：
 * 本地文件 ≥100KB 或含 `.shadow-card`；线上只认 Vite 构建产物的 `/assets/index-*.css`。
 * 自制 Tailwind 子集会缺类，页面退化成框线图。
 */
function evaluateCss(prototypePath, html) {
  const hrefs = stylesheetHrefs(html);
  if (hrefs.length === 0) {
    return { ok: false, detail: '原型没有引用任何 CSS：拿不到真实构建样式' };
  }
  const local = [];
  const remote = [];
  for (const href of hrefs) {
    if (/^(?:https?:)?\/\//i.test(href)) {
      remote.push(href);
      continue;
    }
    if (/^data:/i.test(href)) continue;
    const clean = href.split('#')[0].split('?')[0];
    const cssPath = resolve(dirname(prototypePath), clean);
    if (!isFile(cssPath)) {
      local.push({ href, size: null, shadow: false });
      continue;
    }
    const size = statSync(cssPath).size;
    let shadow = false;
    if (size < MIN_CSS_BYTES) {
      try {
        shadow = readFileSync(cssPath, 'utf8').includes('.shadow-card');
      } catch {
        shadow = false;
      }
    }
    local.push({ href, size, shadow });
  }

  const real = local.find((item) => item.size !== null && (item.size >= MIN_CSS_BYTES || item.shadow));
  if (real) {
    return {
      ok: true,
      detail: `引用真实构建 CSS：${real.href}（${Math.round(real.size / 1024)}KB${real.shadow ? '，含 .shadow-card' : ''}）`,
    };
  }
  const remoteBuild = remote.find((href) => /\/assets\/index-[^/?#]+\.css(?:[?#]|$)/i.test(href));
  if (remoteBuild) {
    return { ok: true, detail: `引用线上构建 CSS：${remoteBuild}（闸门不联网，按构建产物路径放行）` };
  }
  const listed = local
    .map((item) =>
      item.size === null ? `${item.href}（不存在）` : `${item.href}（${Math.round(item.size / 1024)}KB）`,
    )
    .concat(remote.map((href) => `${href}（不是 /assets/index-*.css）`))
    .join('、');
  return {
    ok: false,
    detail: `用的是自制 CSS 子集，会退化成框线：${listed || '没有可读取的 CSS'}（需要 ≥100KB 或含 .shadow-card，或直接引用线上 /assets/index-*.css）`,
  };
}

/**
 * 横屏稿（2026-12-06 降为警告）：同目录有 `*844*.png`，或原型含
 * `@media (min-width: 768px)` 分支。用户已停掉横屏布局原型、改走
 * 「测试站真页面 + 注入标注」，所以缺横屏不再拦派活。
 */
function evaluateLandscape(prototypePath, html) {
  const dir = dirname(prototypePath);
  const shots = isDir(dir) ? readdirSync(dir).filter((name) => /844.*\.png$/i.test(name)) : [];
  if (shots.length > 0) return { ok: true, detail: `同目录有横屏截图：${shots[0]}` };
  if (/@media[^{]*min-width\s*:\s*768px/.test(html)) {
    return { ok: true, detail: '原型含 @media (min-width: 768px) 横屏分支' };
  }
  return {
    ok: true,
    detail: '没有横屏稿（警告，不阻止）：横屏布局原型已停用，改走测试站真页面 + 注入标注',
    warning: '⚠️ 没有横屏稿（不阻止本次派活）：横屏布局原型已停用，改走测试站真页面 + 注入标注',
  };
}

/** 可标注：引用 annotator 脚本，且 `data-ann` ≥ 40。 */
function evaluateAnnotator(html) {
  const count = (html.match(/data-ann\s*=/g) ?? []).length;
  const script = html.match(/[\w./-]*annotator[^"'\s>]*\.js/i);
  const problems = [];
  if (!script) problems.push('没有引用 annotator 脚本');
  if (count < 40) problems.push(`data-ann 只有 ${count} 处（至少 40）`);
  return problems.length === 0
    ? { ok: true, detail: `可标注：引用 ${script[0]}，data-ann ${count} 处` }
    : { ok: false, detail: `不可标注：${problems.join('；')}` };
}

/** action = code：准备改 src/ scripts/ tools/ functions/。 */
function evaluateCode(cwd, flags) {
  const checks = [];
  const hints = [];
  const root = repoRoot(cwd);
  const status = changedPaths(root);

  if (!status.ok) {
    checks.push(check('git-status', false, status.detail));
    hints.push('在 git 仓库根目录里跑闸门；仓库坏了先修 git，不靠猜。');
    return { checks, hints };
  }

  const gated = new Map();
  for (const path of status.paths) {
    const dir = gatedDirOf(path);
    if (!dir) continue;
    if (!gated.has(dir)) gated.set(dir, []);
    gated.get(dir).push(path);
  }

  if (gated.size === 0) {
    checks.push(check('code-changes', true, '无业务代码改动（src/ scripts/ tools/ functions/ 均干净）'));
    return { checks, hints };
  }

  const summary = [...gated.entries()].map(([dir, paths]) => `${dir}/（${paths.length} 个）`).join('、');
  checks.push(check('code-changes', true, `检测到业务代码改动：${summary}`));

  const workspace = workspaceKind(root);
  if (workspace.kind === 'assistant') {
    checks.push(
      check('workspace', false, `${workspace.reason} 属于助理工作区：助理工作区不得改业务代码，交给实现会话`),
    );
    hints.push('把这段改动派给实现会话（工作区与代号见 docs/会话台账.md），或撤回改动后再动手。');
    return { checks, hints };
  }
  if (workspace.kind === 'unknown') {
    checks.push(
      check('workspace', false, `识别不出工作区类型（${workspace.reason}）：只允许 wt-* 实现工作区改业务代码`),
    );
    hints.push('业务代码改动请在 `D:\\roco-build\\wt-<用途>-<日期>` 这类实现工作区里做，并先记台账。');
    return { checks, hints };
  }
  checks.push(check('workspace', true, `${workspace.reason}，允许改业务代码`));

  const task = typeof flags.task === 'string' ? flags.task.trim() : '';
  if (!task) {
    checks.push(check('task', false, '缺少 --task "<代号>"：实现工作区改业务代码必须报出会话代号'));
    hints.push('用法：node tools/check-gate.mjs code --task "S12"');
    return { checks, hints };
  }
  const ledger = ledgerHasTask(root, task);
  checks.push(check('task-ledger', ledger.ok, ledger.detail));
  if (!ledger.ok) {
    hints.push(`先在 docs/会话台账.md 记一行「${task}」（代号 / 工作区 / 产出），再回来跑闸门。`);
  }
  return { checks, hints };
}

/**
 * 验收用例表检查（2026-12-06 补）。
 * - 带 `--acceptance`：文件存在、在 docs/验收/ 下、含「反向用例」、至少 3 条 AC- 编号；
 * - 没带：待评审阶段（无 --approval）只警告；带 --approval 要派实现，直接拒绝。
 */
function evaluateAcceptance(cwd, root, flags) {
  const arg = typeof flags.acceptance === 'string' ? flags.acceptance.trim() : '';
  const approval = readApproval(flags);

  if (!arg) {
    if (approval) {
      return {
        checks: [
          check(
            'acceptance',
            false,
            '缺少 --acceptance <docs/验收/*.md>：带 --approval 派实现必须附验收用例表（含「反向用例」与至少 3 条 AC- 编号）',
          ),
        ],
      };
    }
    return {
      checks: [check('acceptance', true, '未提供验收用例表（待评审阶段，仅警告）')],
      warnings: ['⚠️ 待评审阶段未提供验收用例表：派实现前必须补 docs/验收/*.md 并重新跑闸门'],
    };
  }

  const acceptancePath = canonicalPath(resolve(cwd, arg));
  if (!isFile(acceptancePath)) {
    return { checks: [check('acceptance', false, `验收用例表不存在：${arg}`)] };
  }
  const repoPath = relative(root, acceptancePath).split(sep).join('/');
  if (repoPath.startsWith('..')) {
    return { checks: [check('acceptance', false, `验收用例表不在仓库内：${repoPath}`)] };
  }
  if (!/^docs\/验收\/.+\.md$/i.test(repoPath)) {
    return {
      checks: [
        check('acceptance', false, `验收用例表必须放在 docs/验收/ 下（当前：${repoPath}）`),
      ],
    };
  }

  const text = readFileSync(acceptancePath, 'utf8');
  const hasReverse = text.includes('反向用例');
  const acIds = new Set(text.match(/AC-[A-Za-z0-9_-]+/g) ?? []);
  const enoughAc = acIds.size >= 3;
  const problems = [];
  if (!hasReverse) problems.push('缺「反向用例」字样');
  if (!enoughAc) problems.push(`AC- 条目只有 ${acIds.size} 条（至少 3 条）`);

  return {
    checks: [
      check(
        'acceptance',
        problems.length === 0,
        problems.length === 0
          ? `验收用例表齐全：反向用例 ✓，AC- 条目 ${acIds.size} 条：${repoPath}`
          : `验收用例表不全（${repoPath}）：${problems.join('；')}`,
      ),
    ],
  };
}

/** 改造已有页面（2026-12-07 新路线）：不要求原型，要求测试站地址 + 注入标注 + 用例表 + 确认。 */
function evaluateExistingUi(cwd, flags) {
  const checks = [];
  const warnings = [];
  const hints = [];
  const root = repoRoot(cwd);

  const urlArg = typeof flags['test-url'] === 'string' ? flags['test-url'].trim() : '';
  if (!urlArg) {
    checks.push(check('test-url', false, '缺少 --test-url <https://…>：改已有页面必须给测试站真页面地址'));
  } else {
    let problem = '';
    try {
      const url = new URL(urlArg);
      if (url.protocol !== 'https:') {
        problem = `必须是 https（当前 ${url.protocol}）`;
      } else if (!/^test\./i.test(url.hostname)) {
        problem = `指向的不是测试站：${url.hostname}（应以 test. 开头，如 test.roco-toolbox.pages.dev）`;
      }
    } catch {
      problem = '不是合法 URL';
    }
    checks.push(
      check(
        'test-url',
        problem === '',
        problem === '' ? `测试站地址：${urlArg}` : `--test-url 不合格：${urlArg}（${problem}）`,
      ),
    );
  }

  const annotatorArg = flags.annotator;
  const annotatorOk =
    annotatorArg === true || (typeof annotatorArg === 'string' && annotatorArg.trim().length > 0);
  checks.push(
    check(
      'annotator',
      annotatorOk,
      annotatorOk
        ? `已声明注入标注可用：${annotatorArg === true ? '--annotator' : excerpt(String(annotatorArg).trim(), 40)}`
        : '缺少 --annotator：改已有页面要确认测试站已注入标注（VITE_ANNOTATOR=1）',
    ),
  );

  checks.push(approvalCheck(flags));
  const acceptance = evaluateAcceptance(cwd, root, flags);
  checks.push(...acceptance.checks);
  if (acceptance.warnings) warnings.push(...acceptance.warnings);

  if (checks.some((item) => !item.ok)) {
    hints.push(
      '改已有页面用法：node tools/check-gate.mjs ui --test-url "https://test.roco-toolbox.pages.dev/<页面>" --annotator --approval "<用户原话>" --acceptance <docs/验收/*.md>',
    );
    if (checks.some((item) => item.name === 'test-url' && !item.ok)) {
      hints.push('用测试站真页面地址，不要用正式站或本地文件。');
    }
    if (checks.some((item) => item.name === 'annotator' && !item.ok)) {
      hints.push('测试站构建需 VITE_ANNOTATOR=1 注入标注；确认手机上能打开标注入口后加 --annotator。');
    }
  }
  return { checks, warnings, hints };
}

/**
 * action = ui：准备派 UI 任务。
 * `--target=existing`（默认）：改已有页面，走真页面标注，不要求原型；
 * `--target=prototype`：全新页面，走原型检查。
 */
function evaluateUi(cwd, flags) {
  const raw = typeof flags.target === 'string' ? flags.target.trim() : '';
  const target = raw || 'existing';
  if (target !== 'existing' && target !== 'prototype') {
    return {
      checks: [check('target', false, `--target 只支持 existing / prototype（当前：${target}）`)],
      hints: ['用法见 docs/流程/闸门检查.md'],
    };
  }
  return target === 'existing' ? evaluateExistingUi(cwd, flags) : evaluatePrototypeUi(cwd, flags);
}

/** 全新页面：原型模式（外壳 / 真实 CSS / 可标注 / 台账 / 用例 / 确认）。 */
function evaluatePrototypeUi(cwd, flags) {
  const checks = [];
  const warnings = [];
  const hints = [];
  const root = repoRoot(cwd);
  const prototypeArg = typeof flags.prototype === 'string' ? flags.prototype.trim() : '';
  let prototypePath = '';

  if (!prototypeArg) {
    checks.push(check('prototype', false, '缺少 --prototype <路径>：派 UI 任务必须指定已确认的原型文件'));
  } else {
    prototypePath = canonicalPath(resolve(cwd, prototypeArg));
    if (!isFile(prototypePath)) {
      checks.push(check('prototype', false, `原型文件不存在：${prototypeArg}`));
      prototypePath = '';
    } else {
      checks.push(check('prototype', true, `原型存在：${prototypeArg}`));
    }
  }

  if (prototypePath) {
    const html = readFileSync(prototypePath, 'utf8');

    const shell = html.match(/toolbox-shell\.(?:css|js)/);
    checks.push(
      check(
        'shell',
        Boolean(shell),
        shell
          ? `原型引用了共用外壳：${shell[0]}`
          : '原型没有引用共用外壳：整页 HTML 必须出现 toolbox-shell.css 或 toolbox-shell.js（规范见 docs/设计资产/原型与外壳规范.md）',
      ),
    );
    if (!shell) {
      hints.push(
        '整页原型接入共用外壳：`<link rel="stylesheet" href="docs/prototypes/shared/toolbox-shell.css">`（脚本同理加 toolbox-shell.js）。',
      );
    }

    const css = evaluateCss(prototypePath, html);
    checks.push(check('css', css.ok, css.detail));
    if (!css.ok) {
      hints.push(
        '样式引用线上真实构建 CSS（`https://test.roco-toolbox.pages.dev/assets/index-*.css`），或本地 ≥100KB / 含 `.shadow-card` 的构建产物；不要自己生成 Tailwind 子集。',
      );
    }

    const landscape = evaluateLandscape(prototypePath, html);
    checks.push(check('landscape', landscape.ok, landscape.detail));
    if (landscape.warning) warnings.push(landscape.warning);

    const annotator = evaluateAnnotator(html);
    checks.push(check('annotator', annotator.ok, annotator.detail));
    if (!annotator.ok) {
      hints.push('原型要能标注：引用 `mobile-annotator.js`，并给区块/控件加 `data-ann`（至少 40 处）。');
    }

    const repoPath = relative(root, prototypePath).split(sep).join('/');
    const registry = repoPath.startsWith('..')
      ? { ok: false, detail: `原型不在仓库内（${repoPath}），无法登记到设计资产台账` }
      : registryHasPath(root, repoPath);
    checks.push(check('registry', registry.ok, registry.detail));
    if (!registry.ok) {
      hints.push(
        '把原型登记进 docs/设计资产/registry.json（assets[].files[].path），跑 node scripts/design-assets.mjs --write 生成索引。',
      );
    }
  }

  checks.push(approvalCheck(flags));

  const acceptance = evaluateAcceptance(cwd, root, flags);
  checks.push(...acceptance.checks);
  if (acceptance.warnings) warnings.push(...acceptance.warnings);

  if (checks.some((item) => !item.ok)) {
    hints.push(
      '先出原型、拿到用户确认：node tools/check-gate.mjs ui --prototype <原型.html> --approval "<用户确认的原话>"',
    );
    if (checks.some((item) => item.name === 'acceptance' && !item.ok)) {
      hints.push(
        '按 docs/流程/开发流程-v2.md 第 2 步补验收用例表：结构用例从原型 data-ann 派生，反向用例必须有，S0/S1 各覆盖一次。',
      );
    }
  }
  return { checks, warnings, hints };
}

/** action = deploy：准备发版。 */
function evaluateDeploy(cwd, flags) {
  const checks = [];
  const warnings = [];
  const hints = [];

  const branch = typeof flags.branch === 'string' ? flags.branch.trim() : '';
  const branchOk = branch === 'test' || branch === 'main';
  checks.push(
    check(
      'branch',
      branchOk,
      branchOk
        ? `目标分支：${branch}`
        : `必须显式带 --branch test 或 --branch main（当前：${branch || '未提供'}），避免误发正式`,
    ),
  );

  const headRun = git(['rev-parse', 'HEAD'], cwd);
  const head = headRun.stdout.trim();
  const headOk = headRun.status === 0 && head.length > 0;
  checks.push(
    check('head', headOk, headOk ? `HEAD = ${head.slice(0, 12)}` : `读不到 HEAD：${headRun.stderr || '不是 git 仓库'}`),
  );

  const readRef = (ref) => {
    const run = git(['rev-parse', '--verify', '--quiet', ref], cwd);
    return run.status === 0 ? run.stdout.trim() : '';
  };
  const count = (range) => {
    const run = git(['rev-list', '--count', range], cwd);
    const text = run.stdout.trim();
    return run.status === 0 && /^\d+$/.test(text) ? Number(text) : null;
  };

  if (headOk && branchOk) {
    const testSha = readRef('origin/test');
    const releaseSha = readRef('origin/release');

    if (branch === 'test') {
      if (!testSha) {
        checks.push(check('test-relation', false, '本地没有 origin/test：先 git fetch origin test'));
      } else {
        const behind = count('HEAD..origin/test');
        const ahead = count('origin/test..HEAD');
        checks.push(
          check(
            'test-relation',
            behind === 0,
            behind === 0
              ? `HEAD 不落后 origin/test（落后 0，领先 ${ahead ?? '?'} 个提交）`
              : `HEAD 落后 origin/test ${behind} 个提交：从旧分支发 test 会把线上已有的改动回退，先合并 origin/test`,
          ),
        );
      }
    } else {
      if (!releaseSha) {
        checks.push(check('release-relation', false, '本地没有 origin/release：先 git fetch origin release'));
      } else {
        const aheadRelease = count('origin/release..HEAD');
        checks.push(
          check(
            'release-relation',
            aheadRelease === 0,
            aheadRelease === 0
              ? 'HEAD 在 origin/release 上（origin/release..HEAD = 0）'
              : `HEAD 有 ${aheadRelease} 个 origin/release 没有的提交：正式站必须从 release 构建，先把改动合进 release 再发`,
          ),
        );
      }

      if (!testSha) {
        checks.push(check('test-relation', false, '本地没有 origin/test：无法核对落后多少（先 git fetch origin test）'));
      } else {
        const behindTest = count('HEAD..origin/test');
        if (behindTest > 0) {
          warnings.push(
            `⚠ HEAD 落后 origin/test ${behindTest} 个提交：发 main 会把 test 上这些改动从线上回退（与 deploy-web 规则一致，只允许从 release 发）`,
          );
        }
      }
    }
  }

  const receiptArg = typeof flags.receipt === 'string' ? flags.receipt.trim() : '';
  if (!receiptArg) {
    checks.push(check('receipt', false, '缺少 --receipt <文件>：发版必须带一份回执'));
  } else {
    const receiptPath = resolve(cwd, receiptArg);
    if (!isFile(receiptPath)) {
      checks.push(check('receipt', false, `回执文件不存在：${receiptArg}`));
    } else {
      const run = spawnSync(process.execPath, [join(TOOLS_DIR, 'check-receipt.mjs'), receiptPath], {
        encoding: 'utf8',
        windowsHide: true,
      });
      const ok = run.status === 0;
      const issue = (run.stdout ?? '')
        .split(/\r?\n/)
        .find((line) => line.trim().startsWith('- '));
      checks.push(
        check(
          'receipt',
          ok,
          ok
            ? `回执通过 tools/check-receipt.mjs：${receiptArg}`
            : `回执没通过 tools/check-receipt.mjs（退出码 ${run.status}）${issue ? `：${issue.trim()}` : ''}`,
        ),
      );
    }
  }

  const distDir = resolve(cwd, 'dist');
  const built = findBuiltIndexes(distDir);
  const builtRel = built.map((file) => relative(cwd, file).replaceAll(sep, '/'));
  checks.push(
    check(
      'dist',
      built.length === 1,
      built.length === 1
        ? `构建入口唯一：${builtRel[0]}`
        : built.length === 0
          ? 'dist/index-*.js 与 dist/assets/index-*.js 都不存在：还没构建，先 npm run build'
          : `实际找到 ${built.length} 个入口：${builtRel.join('、')}；旧产物混杂，先清 dist 再构建（闸门只读，不替你删）`,
    ),
  );

  if (checks.some((item) => !item.ok)) {
    if (!branchOk) hints.push('用法：node tools/check-gate.mjs deploy --branch test --receipt docs/汇报/<日期>.md');
    if (!headOk || !readRef('origin/test')) hints.push('先 `git fetch origin test release`，再跑闸门。');
    if (branch === 'main' && checks.some((item) => item.name === 'release-relation' && !item.ok)) {
      hints.push('正式站只能从 origin/release 的祖先提交构建：先把改动合进 release，再从 release 构建。');
    }
    if (branch === 'test' && checks.some((item) => item.name === 'test-relation' && !item.ok)) {
      hints.push('先把 origin/test 合进来（或从 origin/test 重新开工），再发 test。');
    }
    if (checks.some((item) => item.name === 'receipt' && !item.ok)) {
      hints.push('回执先过 `node tools/check-receipt.mjs <回执>` 再来发版；没取证不发。');
    }
    if (checks.some((item) => item.name === 'dist' && !item.ok)) {
      hints.push('干净构建一次（npm run build），dist 只留一个 index-*.js。');
    }
  }
  return { checks, warnings, hints };
}

/** Vite 入口可能在 dist/ 或 dist/assets/：两处都收，合计必须恰好 1 个。 */
export function findBuiltIndexes(distDir) {
  const found = [];
  for (const dir of [distDir, join(distDir, 'assets')]) {
    if (!isDir(dir)) continue;
    for (const name of readdirSync(dir)) {
      if (!/^index-.+\.js$/.test(name)) continue;
      const file = join(dir, name);
      if (isFile(file)) found.push(file);
    }
  }
  return found;
}

/** `deploy --self-test`：临时目录里跑三种布局，确认 dist 检查真能拦/放。 */
export function runDistSelfTest() {
  const root = mkdtempSync(join(tmpdir(), 'check-gate-dist-'));
  const dist = join(root, 'dist');
  const assets = join(dist, 'assets');
  mkdirSync(assets, { recursive: true });
  try {
    writeFileSync(join(assets, 'index-a.js'), 'a');
    const one = findBuiltIndexes(dist);
    if (one.length !== 1) throw new Error(`dist/assets 单入口应放行，实际 ${one.length}`);

    writeFileSync(join(dist, 'index-b.js'), 'b');
    const two = findBuiltIndexes(dist);
    if (two.length !== 2) throw new Error(`dist + dist/assets 两份应拒绝，实际 ${two.length}`);

    rmSync(join(assets, 'index-a.js'));
    rmSync(join(dist, 'index-b.js'));
    const zero = findBuiltIndexes(dist);
    if (zero.length !== 0) throw new Error(`无入口应拒绝，实际 ${zero.length}`);

    process.stdout.write('dist self-test: dist/assets 1 个 → 放行；dist + dist/assets 2 个 → 拒绝；0 个 → 拒绝\n');
    return true;
  } catch (error) {
    process.stderr.write(`dist self-test 失败：${error instanceof Error ? error.message : String(error)}\n`);
    return false;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** 跑一次闸门，返回结构化结果（供 CLI 与自测共用）。 */
export function runGate(argv, options = {}) {
  const flags = parseArgs(argv);
  const cwd = resolve(options.cwd ?? process.cwd());
  const action = flags._[0] ?? '';

  let result;
  switch (action) {
    case 'code':
      result = evaluateCode(cwd, flags);
      break;
    case 'ui':
      result = evaluateUi(cwd, flags);
      break;
    case 'deploy':
      result = evaluateDeploy(cwd, flags);
      break;
    default:
      result = {
        checks: [
          check(
            'action',
            false,
            action
              ? `未知动作「${action}」：只支持 ${ACTIONS.join(' / ')}`
              : `缺少动作：node tools/check-gate.mjs <${ACTIONS.join('|')}>`,
          ),
        ],
        hints: ['用法与场景见 docs/流程/闸门检查.md'],
      };
  }

  return {
    action,
    ok: result.checks.every((item) => item.ok),
    checks: result.checks,
    warnings: result.warnings ?? [],
    hints: result.hints ?? [],
  };
}

/** 人类可读输出：一条原因一行。 */
export function formatHuman(result) {
  const lines = [result.ok ? `✅ 放行：${result.action}` : `❌ 拒绝：${result.action}`];
  for (const item of result.checks) {
    lines.push(`  ${item.ok ? '✓' : '✗'} [${item.name}] ${item.detail}`);
  }
  for (const warning of result.warnings) lines.push(`  ${warning}`);
  for (const hint of result.hints) lines.push(`  → ${hint}`);
  if (!result.ok) lines.push('  被拦下不等于可以绕过：按上面的原因补齐证据，再跑一次。');
  return lines.join('\n');
}

/** 结构化输出（--json）。 */
export function formatJson(result) {
  return JSON.stringify(
    { action: result.action, ok: result.ok, checks: result.checks, warnings: result.warnings },
    null,
    2,
  );
}

/** CLI 入口。 */
export function main(argv = process.argv.slice(2)) {
  const asJson = argv.includes('--json');
  const flags = parseArgs(argv);
  if (flags._[0] === 'deploy' && flags['self-test'] === true) {
    return runDistSelfTest() ? 0 : 1;
  }
  const freshness = reportChecklists(CHECKLISTS, {
    strict: flags.strict === true,
    root: repoRoot(process.cwd()),
  });
  if (freshness.shouldExit) return 1;
  const result = runGate(argv);
  process.stdout.write(`${asJson ? formatJson(result) : formatHuman(result)}\n`);
  return result.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = main();
}
