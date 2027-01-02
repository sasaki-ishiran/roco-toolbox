#!/usr/bin/env node
/**
 * 单一待办总账（docs/backlog.json）硬检查脚本。
 *
 * 校验项（任一失败返回 ok=false，CLI 以非 0 退出）：
 *   1. docs/backlog.json 存在、合法 JSON、结构合法、无重复 id、必填字段与枚举值合法；
 *   2. status 为 test_ready 或 verified 的条目必须带合法 commit SHA，且默认校验
 *      `git merge-base --is-ancestor <commit> HEAD` 确认已合入当前 HEAD；
 *   3. 读取 docs/待决策.md，若表格中存在状态为 open 的条目但未在 docs/backlog.json
 *      中以 open 或 in_progress 登记对应 id，报错拦截；
 *   4. --strict 模式下，存在 priority === 'P0' 且状态为 open / in_progress 的条目，报错拦截。
 *
 * 用法：
 *   node tools/check-backlog.mjs
 *   node tools/check-backlog.mjs --strict
 *   node tools/check-backlog.mjs --skip-git
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const VALID_CATEGORIES = new Set(['feedback', 'bug', 'decision', 'chore']);
export const VALID_PRIORITIES = new Set(['P0', 'P1', 'P2']);
export const VALID_STATUSES = new Set(['open', 'in_progress', 'test_ready', 'verified', 'wontfix']);

const COMMIT_REQUIRED_STATUSES = new Set(['test_ready', 'verified']);
const ACTIVE_OPEN_STATUSES = new Set(['open', 'in_progress']);
const COMMIT_SHA_RE = /^[0-9a-f]{7,40}$/i;

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function stripMarkdownDecorations(text) {
  return text
    .replace(/\*\*/g, '')
    .replace(/__/g, '')
    .replace(/`/g, '')
    .trim();
}

function splitTableRow(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|')) return null;
  const withoutEdges = trimmed.replace(/^\|/, '').replace(/\|$/, '');
  return withoutEdges.split('|').map((cell) => cell.trim());
}

function isSeparatorRow(cells) {
  return cells.length > 0 && cells.every((cell) => /^:?-{2,}:?$/.test(cell));
}

/**
 * 解析 docs/待决策.md 中的 Markdown 表格，返回所有状态为 open 的条目。
 * @param {string} markdown
 * @returns {Array<{ id: string, status: string, line: number }>}
 */
export function parseOpenDecisions(markdown) {
  const lines = markdown.split(/\r?\n/);
  const openItems = [];

  for (let i = 0; i < lines.length; i += 1) {
    const headerCells = splitTableRow(lines[i]);
    if (!headerCells) continue;

    const idCol = headerCells.findIndex((c) => stripMarkdownDecorations(c) === '编号');
    const statusCol = headerCells.findIndex((c) => stripMarkdownDecorations(c) === '状态');
    if (idCol < 0 || statusCol < 0) continue;

    const sepLine = lines[i + 1];
    const sepCells = sepLine ? splitTableRow(sepLine) : null;
    if (!sepCells || !isSeparatorRow(sepCells)) continue;

    for (let j = i + 2; j < lines.length; j += 1) {
      const cells = splitTableRow(lines[j]);
      if (!cells) {
        i = j;
        break;
      }
      const id = stripMarkdownDecorations(cells[idCol] ?? '');
      const statusText = stripMarkdownDecorations(cells[statusCol] ?? '');
      if (!id) continue;

      if (/^open\b/i.test(statusText) || /^open[（(]/i.test(statusText)) {
        openItems.push({ id, status: statusText, line: j + 1 });
      }
      i = j;
    }
  }

  return openItems;
}

function defaultIsAncestor(root, commit) {
  const run = spawnSync('git', ['merge-base', '--is-ancestor', commit, 'HEAD'], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
  });
  if (run.error) {
    return { ok: false, reason: `git 执行失败：${run.error.message}` };
  }
  if (run.status === 0) {
    return { ok: true };
  }
  if (run.status === 1) {
    return { ok: false, reason: '提交未合入当前 HEAD' };
  }
  const stderr = (run.stderr ?? '').trim();
  return { ok: false, reason: stderr || `git 返回退出码 ${run.status}` };
}

/**
 * 校验 docs/backlog.json 与 docs/待决策.md 的一致性。
 *
 * @param {{
 *   root?: string,
 *   backlogPath?: string,
 *   decisionsPath?: string,
 *   strict?: boolean,
 *   skipGit?: boolean,
 *   isAncestor?: (root: string, commit: string) => { ok: boolean, reason?: string },
 * }} [options]
 */
export function checkBacklog(options = {}) {
  const root = resolve(options.root ?? process.cwd());
  const backlogPath = resolve(root, options.backlogPath ?? 'docs/backlog.json');
  const decisionsPath = resolve(root, options.decisionsPath ?? 'docs/待决策.md');
  const strict = Boolean(options.strict);
  const skipGit = Boolean(options.skipGit);
  const isAncestor = options.isAncestor ?? defaultIsAncestor;

  const errors = [];

  if (!existsSync(backlogPath)) {
    return {
      ok: false,
      errors: [`缺少待办总账文件：${backlogPath}`],
      counts: { open: 0, in_progress: 0, test_ready: 0, verified: 0, wontfix: 0 },
      items: [],
    };
  }

  let data;
  try {
    data = JSON.parse(readFileSync(backlogPath, 'utf8'));
  } catch (error) {
    return {
      ok: false,
      errors: [`docs/backlog.json 不是合法 JSON：${error.message}`],
      counts: { open: 0, in_progress: 0, test_ready: 0, verified: 0, wontfix: 0 },
      items: [],
    };
  }

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    errors.push('docs/backlog.json 根节点必须为 JSON 对象');
  } else {
    if (data.version !== 1) {
      errors.push(`docs/backlog.json 的 version 必须为 1，实际为 ${JSON.stringify(data.version)}`);
    }
    if (!isNonEmptyString(data.updatedAt)) {
      errors.push('docs/backlog.json 缺少有效的 updatedAt 字段');
    }
    if (!Array.isArray(data.items)) {
      errors.push('docs/backlog.json 的 items 必须为数组');
    }
  }

  const items = Array.isArray(data?.items) ? data.items : [];
  const seenIds = new Map();
  const counts = {
    open: 0,
    in_progress: 0,
    test_ready: 0,
    verified: 0,
    wontfix: 0,
  };

  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    const label = isNonEmptyString(item?.id) ? item.id : `items[${index}]`;

    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      errors.push(`${label} 必须为对象`);
      continue;
    }

    if (!isNonEmptyString(item.id)) {
      errors.push(`${label} 缺少非空字符串字段 id`);
    } else if (seenIds.has(item.id)) {
      errors.push(`存在重复 id：${item.id}`);
    } else {
      seenIds.set(item.id, item);
    }

    if (!VALID_CATEGORIES.has(item.category)) {
      errors.push(`${label} 的 category 非法：${JSON.stringify(item.category)}（允许：${[...VALID_CATEGORIES].join(' | ')}）`);
    }
    if (!VALID_PRIORITIES.has(item.priority)) {
      errors.push(`${label} 的 priority 非法：${JSON.stringify(item.priority)}（允许：${[...VALID_PRIORITIES].join(' | ')}）`);
    }
    if (!isNonEmptyString(item.title)) {
      errors.push(`${label} 缺少非空字符串字段 title`);
    }
    if (!VALID_STATUSES.has(item.status)) {
      errors.push(`${label} 的 status 非法：${JSON.stringify(item.status)}（允许：${[...VALID_STATUSES].join(' | ')}）`);
    } else {
      counts[item.status] += 1;
    }
    if (!isNonEmptyString(item.source)) {
      errors.push(`${label} 缺少非空字符串字段 source`);
    }
    if (item.note !== undefined && typeof item.note !== 'string') {
      errors.push(`${label} 的 note 若提供必须为字符串`);
    }

    if (COMMIT_REQUIRED_STATUSES.has(item.status)) {
      if (!isNonEmptyString(item.commit)) {
        errors.push(`${label} 状态为 ${item.status}，必须填写 commit（短 SHA）`);
      } else if (!COMMIT_SHA_RE.test(item.commit.trim())) {
        errors.push(`${label} 的 commit 格式非法：${item.commit}（应为 7~40 位十六进制 SHA）`);
      } else if (!skipGit) {
        const ancestry = isAncestor(root, item.commit.trim());
        if (!ancestry.ok) {
          errors.push(`${label} 的 commit ${item.commit} 未合入当前 HEAD（${ancestry.reason ?? '校验失败'}）`);
        }
      }
    } else if (item.commit !== undefined && item.commit !== null && item.commit !== '') {
      if (typeof item.commit !== 'string' || !COMMIT_SHA_RE.test(item.commit.trim())) {
        errors.push(`${label} 的 commit 格式非法：${JSON.stringify(item.commit)}`);
      }
    }

    if (strict && item.priority === 'P0' && ACTIVE_OPEN_STATUSES.has(item.status)) {
      errors.push(`--strict 拦截：存在未闭环 P0 条目 ${label}（${item.status}）：${item.title ?? ''}`);
    }
  }

  if (existsSync(decisionsPath)) {
    const markdown = readFileSync(decisionsPath, 'utf8');
    const openDecisions = parseOpenDecisions(markdown);
    for (const decision of openDecisions) {
      const matched = seenIds.get(decision.id);
      if (!matched) {
        errors.push(
          `docs/待决策.md 第 ${decision.line} 行的 open 条目 ${decision.id} 未在 docs/backlog.json 中登记（防止旧表与总账漂移）`,
        );
      } else if (!ACTIVE_OPEN_STATUSES.has(matched.status)) {
        errors.push(
          `docs/待决策.md 中的 open 条目 ${decision.id} 在 docs/backlog.json 中状态为 ${matched.status}（应为 open 或 in_progress）`,
        );
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    counts,
    items,
  };
}

/**
 * 格式化简洁的 3 行总账余额（按 open / test_ready / verified 计数，
 * 并逐行只列出 open 与 test_ready 条目的 id + title）。
 *
 * @param {ReturnType<typeof checkBacklog>} result
 */
export function formatBacklogSummary(result) {
  const { counts, items } = result;
  const openItems = items.filter((item) => item.status === 'open' || item.status === 'in_progress');
  const testReadyItems = items.filter((item) => item.status === 'test_ready');
  const openCount = counts.open + counts.in_progress;

  const lines = [];
  const openSuffix = counts.in_progress > 0 ? `（含 in_progress ${counts.in_progress}）` : '';
  lines.push(`open      : ${openCount}${openSuffix}`);
  for (const item of openItems) {
    lines.push(`  - ${item.id} ${item.title}`);
  }
  lines.push(`test_ready: ${counts.test_ready}`);
  for (const item of testReadyItems) {
    lines.push(`  - ${item.id} ${item.title}`);
  }
  const verifiedSuffix = counts.wontfix > 0 ? `（wontfix ${counts.wontfix}）` : '';
  lines.push(`verified  : ${counts.verified}${verifiedSuffix}`);
  return lines.join('\n');
}

function runCli() {
  const args = process.argv.slice(2);
  const strict = args.includes('--strict');
  const skipGit = args.includes('--skip-git');
  const result = checkBacklog({ root: process.cwd(), strict, skipGit });

  if (!result.ok) {
    console.error(`[待办总账检查失败] 共 ${result.errors.length} 项错误：`);
    for (const err of result.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  console.log(formatBacklogSummary(result));
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
  runCli();
}
