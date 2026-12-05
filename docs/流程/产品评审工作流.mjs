// 产品方案评审工作流（PA v1）— 用 workflow 工具执行
// args: { planPath, prototypePath?, date? }
// 用法：把本文件内容作为 workflow 工具的 script 传入（去掉 export），args 见上。
// 产出：每视角 findings + 唯一判定 + 阻塞清单。

const planPath = args.planPath;
const prototypePath = args.prototypePath || '';
const date = args.date || 'today';

const findingSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['lens', 'verdict', 'summary', 'findings'],
  properties: {
    lens: { type: 'string' },
    verdict: { type: 'string', enum: ['pass', 'conditional', 'fail'] },
    summary: { type: 'string' },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'severity', 'evidence', 'fix'],
        properties: {
          title: { type: 'string' },
          severity: { type: 'string', enum: ['blocking', 'major', 'minor'] },
          evidence: { type: 'string' },
          fix: { type: 'string' },
        },
      },
    },
  },
};

const verdictSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['decision', 'rationale', 'blocking', 'conditions', 'notEvidenced', 'selfAudit'],
  properties: {
    decision: { type: 'string', enum: ['GO', 'CONDITIONAL', 'NO-GO'] },
    rationale: { type: 'string' },
    blocking: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['item', 'owner', 'doneWhen'],
        properties: {
          item: { type: 'string' },
          owner: { type: 'string' },
          doneWhen: { type: 'string' },
        },
      },
    },
    conditions: { type: 'array', items: { type: 'string' } },
    notEvidenced: { type: 'array', items: { type: 'string' } },
    selfAudit: { type: 'string' },
  },
};

const LENSES = [
  {
    id: 'value',
    name: '价值 / 用户',
    focus: `只审「值不值得做」：用户是谁、什么场景、多久一次、影响多少人；「不做会怎样」有没有写成可核对的代价；证据是用户原话/截图/日志/数据，还是作者的推断。
判据：
- 一句话价值说不清 → blocking
- 频率/规模没有量级（哪怕「每周 3 次」「约 5 个号」）→ major
- 不做的代价缺失或只是「体验不好」→ blocking
- 证据只有「我觉得/一般都会」→ blocking（未取证 = 不通过）`,
  },
  {
    id: 'scope',
    name: '范围 / 替代',
    focus: `只审「做哪一片」：最小可用切片是否明确；Must/Should/Could/Won't 是否分开，尤其「这一版不做什么」有没有写；有没有至少一个替代方案（包括「不做」）并说明为什么不选；和已确认原型/口径的关系（原型路径、哪些区块不动）是否写清。
判据：
- Won't 缺失 → blocking
- 替代方案缺失 → major
- 方案里出现原型没有的新控件却没说明 → blocking
- 范围里混进不相干改动（顺手重构、顺手改文案）→ major`,
  },
  {
    id: 'risk',
    name: '风险 / 预演',
    focus: `做 pre-mortem + red team：
- 假设上线两周后翻车，写 Tigers（真会发生的）、Paper Tigers（看着吓人其实不会）、Elephants（大家都看到但没人写进方案）；
- 找**承重假设**（不成立方案就塌），每条给最便宜的验证方式和成本；
- 有没有 kill criteria（什么信号出现就回滚/停做）。
判据：
- 没有 pre-mortem → blocking
- 承重假设没列或没有验证方式 → blocking
- 没有 kill criteria → major
- 只列风险不给缓解/验证 → major`,
  },
  {
    id: 'delivery',
    name: '交付 / 验收',
    focus: `只审「能不能验收」：验收用例表是否在（正向 AC + 反向 AC）；数据状态是否覆盖 S0 无数据 / S1 有数据；旧数据怎么迁移或按什么默认；回滚要退回哪几件。
判据：
- 没有 AC 表 → blocking
- 没有反向 AC → blocking
- 只覆盖一种数据状态 → major
- 旧数据兼容没写 → major
- 回滚没写 → major`,
  },
  {
    id: 'tech',
    name: '技术 / 数据',
    focus: `只审「做得起吗、会不会伤到别处」：涉及的数据结构/存储键变化；跨页联动（改这里会不会让别的页面数字变）；性能（列表规模、渲染次数）；对既有口径的破坏（例如之前明确要求两页互不影响，现在要合并）。
判据：
- 数据结构变更但没写迁移 → blocking
- 跨页联动没写影响面 → major
- 明显性能风险（全量重算、逐条渲染大列表）没提 → major
- 与既有决策/口径冲突却没引用旧决策 → blocking`,
  },
];

function lensPrompt(l) {
  return `你是产品方案评审的一个独立视角：**${l.name}**。只从这个视角审，不要越界。

要审的方案文件：\`${planPath}\`（在工作区 D:\\roco-build\\wt-phase15 下，用 read 工具读全文）。
${prototypePath ? `相关原型/设计资产：\`${prototypePath}\`（需要时读）。` : ''}

${l.focus}

规则：
1. 每条 finding 必须带 evidence：文件里的原文/行号、或明确写「方案未写」；
2. 不要编造方案里没有的内容；拿不准就写「未取证」；
3. **未取证 = 不通过**，按 blocking 算；
4. 只报能改变结论的问题，不要凑数；findings 最多 6 条；
5. verdict：pass（本视角无阻塞）/ conditional（有可补的阻塞）/ fail（本视角根本性不成立）；
6. 全部用中文，summary ≤ 80 字。`;
}

function synthPrompt(runs) {
  const blocks = runs
    .map((r, i) => `### 视角 ${i + 1}：${r.lens}（${r.verdict}）\n${r.summary}\n` + r.findings.map((f) => `- [${f.severity}] ${f.title}｜证据：${f.evidence}｜建议：${f.fix}`).join('\n'))
    .join('\n\n');
  return `你是产品方案评审的汇总者。下面是 5 个独立视角的结论，请**去重、排序、给唯一判定**。

${blocks}

判定规则：
- 任一是 fail 或存在 blocking → **NO-GO**（方向不成立）或 **CONDITIONAL**（方向对、补完可做）；两者区别：能否在不改方向的前提下补齐；
- 只有 minor/major、没有 blocking → **GO**（conditions 里列建议）；
- 「方案未写」类问题一律算 blocking（未取证 = 不通过）；
- blocking 最多 5 条，每条给归属（作者/用户/评审）和补齐标准（doneWhen 可核对）。

selfAudit 写一行：这轮里有没有「上一版方案本该写而没写、我们差点放过」的项。`;
}

phase('多视角评审');
log(`方案：${planPath}；视角 ${LENSES.length} 个`);
const runs = await parallel(
  LENSES.map((l) => () =>
    agent(lensPrompt(l), { schema: findingSchema, label: l.id, phase: '多视角评审' }),
  ),
);
const found = runs.filter(Boolean);
log(`完成 ${found.length}/${LENSES.length} 个视角`);

phase('综合判定');
const verdict = await agent(synthPrompt(found), { schema: verdictSchema, phase: '综合判定' });

return { planPath, date, lenses: found, verdict };
