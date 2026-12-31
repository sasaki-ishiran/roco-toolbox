import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * 图鉴响应式合同（2026-12-25）：宽屏 / 平板 / 手机横屏。
 * jsdom 不加载 index.css、也不计算容器查询，这里直接对源码做结构断言；
 * 真实像素与滚动行为由浏览器验收（375/390/667/844/1280/1440/1920）验证。
 */
const pokedexSrc = readFileSync(resolve(process.cwd(), 'src', 'ui', 'Pokedex.tsx'), 'utf8');
const cssNoComments = readFileSync(resolve(process.cwd(), 'src', 'index.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
);

describe('图鉴响应式合同（宽屏 / 手机横屏）', () => {
  it('外层 main 挂 pokedex-page 作横屏壳，内层 .pokedex-main 作为容器查询容器', () => {
    expect(pokedexSrc).toMatch(/data-testid="pokedex"\s+className="[^"]*pokedex-page/);
    expect(pokedexSrc).toMatch(/className="pokedex-main/);
    expect(pokedexSrc).toMatch(/className="pokedex-main collection-main browse"/);
    expect(cssNoComments).toMatch(
      /\.pokedex-main\s*\{[^}]*container-type:\s*inline-size/,
    );
    expect(cssNoComments).toMatch(/\.pokedex-main\s*\{[^}]*container-name:\s*pokedex/);
    // 容器查询不能再挂在外层壳上：右栏是外壳里 .pokedex-main 的兄弟节点，不能进容器。
    expect(cssNoComments).not.toMatch(
      /main\.pokedex-page\[data-testid="pokedex"\][^{]*\{[^}]*container-type:/,
    );
  });

  it('横屏列表态走收集页右栏：collection-layout + 右栏 pokedex-filter-panel（inventory-filter-only / collection-rail），主区 collection-main', () => {
    expect(pokedexSrc).toMatch(/useLandscape\b/);
    expect(pokedexSrc).toMatch(/useCollapsibleRailContext\b/);
    expect(pokedexSrc).toMatch(/useCollapsibleRailPanel\b/);
    expect(pokedexSrc).toMatch(/className="[^"]*collection-layout[^"]*"/);
    expect(pokedexSrc).toMatch(
      /className="[^"]*sp-panel inventory-filter-only pokedex-filter-panel"/,
    );
    expect(pokedexSrc).toMatch(/data-side="right"/);
    expect(pokedexSrc).toMatch(/data-testid="pokedex-filter-panel"/);
    expect(pokedexSrc).toMatch(/className="[^"]*collection-rail pokedex-filter-rail panel expanded"/);
    expect(pokedexSrc).toMatch(/className="pokedex-main collection-main browse"/);
  });

  it('横屏右栏样式：沿用收集页白底无内边线、独立纵向滚动；窄栏内搜索行换行，不触发宽容器规则', () => {
    expect(cssNoComments).toMatch(
      /@media \(orientation:\s*landscape\)\s*\{[\s\S]*?\.pokedex-filter-panel\s*>\s*\.collection-rail\.pokedex-filter-rail\s*\{[^}]*padding:[^}]*!important/,
    );
    expect(cssNoComments).toMatch(
      /\.pokedex-filter-panel\s*>\s*\.collection-rail\.pokedex-filter-rail\s*\{[^}]*overflow-y:\s*auto/,
    );
    expect(cssNoComments).toMatch(
      /\.pokedex-filter-rail\s+\.pokedex-search-row\s*\{[^}]*flex-wrap:\s*wrap/,
    );
    expect(cssNoComments).toMatch(
      /\.pokedex-filter-rail\s+\.pokedex-search-box\s*\{[^}]*flex:\s*1 1 100%/,
    );
  });

  it('详情在宽屏分为身份栏和内容栏（身份/特性/种族值/繁殖/动作），移除生态侧栏', () => {
    expect(pokedexSrc).toMatch(/className="pokedex-detail-grid columns"/);
    expect(pokedexSrc).toMatch(/pokedex-detail-main/);
    expect(pokedexSrc).not.toMatch(/pokedex-detail-side/);
    expect(pokedexSrc).not.toMatch(/title="生态"/);
    expect(pokedexSrc).not.toMatch(/pokedex-detail-ecology/);
    expect(cssNoComments).not.toMatch(/\.pokedex-detail-ecology/);
    expect(cssNoComments).toMatch(
      /@container pokedex \(min-width:\s*610px\)[\s\S]*?\.dex \.columns\s*\{[^}]*grid-template-columns:\s*36%\s+minmax\(0,\s*1fr\)/,
    );
  });

  it('列表卡片网格在宽容器与手机横屏下自动多列', () => {
    expect(pokedexSrc).toMatch(/data-testid="pokedex-list"\s+className="[^"]*pokedex-grid/);
    expect(cssNoComments).toMatch(
      /@container pokedex \(min-width:\s*600px\)[\s\S]*?\.pokedex-grid\s*\{[^}]*repeat\(auto-fill,\s*minmax\(7\.5rem,\s*1fr\)\)/,
    );
    expect(cssNoComments).toMatch(
      /@media \(orientation:\s*landscape\) and \(max-height:\s*540px\)[\s\S]*?\.pokedex-grid\s*\{[^}]*repeat\(auto-fill,\s*minmax\(6\.25rem,\s*1fr\)\)/,
    );
  });

  it('手机竖屏固定一行三张小卡，更宽容器自动增加列数', () => {
    expect(cssNoComments).toMatch(
      /\.pokedex-grid\s*\{[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/,
    );
    expect(cssNoComments).toMatch(
      /@container pokedex \(min-width:\s*460px\)[\s\S]*?\.pokedex-grid\s*\{[^}]*repeat\(auto-fill,\s*minmax\(6\.25rem,\s*1fr\)\)/,
    );
  });

  it('横屏外层壳固定视口不滚，内层 .pokedex-main 在左右栏之间自己纵向滚动；竖屏宽屏放宽 max-width', () => {
    expect(cssNoComments).toMatch(
      /@media \(orientation:\s*landscape\)\s*\{[\s\S]*?main\.pokedex-page\[data-testid="pokedex"\]\s*\{[^}]*height:\s*100dvh[^}]*overflow:\s*hidden/,
    );
    expect(cssNoComments).toMatch(
      /main\.pokedex-page\[data-testid="pokedex"\]\s*>\s*\.pokedex-main\s*\{[^}]*height:\s*100dvh[^}]*overflow-y:\s*auto/,
    );
    expect(cssNoComments).toMatch(
      /@media \(orientation:\s*landscape\)\s*\{[\s\S]*?main\.pokedex-page\[data-testid="pokedex"\]\s*>\s*\.pokedex-main\s*\{[^}]*overscroll-behavior:\s*contain/,
    );
    expect(cssNoComments).toMatch(
      /@media \(orientation:\s*portrait\) and \(min-width:\s*768px\)\s*\{[\s\S]*?main\.pokedex-page\[data-testid="pokedex"\]\s*\{[^}]*max-width:\s*66rem/,
    );
  });

  it('六维改为条形图，保持返回及精灵/技能滑块动效', () => {
    expect(pokedexSrc).toMatch(/className="pokedex-stats-grid"/);
    expect(cssNoComments).toMatch(
      /\.dex \.stat\s*\{[^}]*grid-template-columns:\s*34px 1fr 32px/,
    );
    expect(pokedexSrc).toMatch(/className="pokedex-detail-topbar row bar"/);
    expect(pokedexSrc).toMatch(/className="pokedex-detail-tabs seg tabs"/);
    expect(pokedexSrc).toMatch(/className="pokedex-detail-tab-thumb"/);
    expect(pokedexSrc).toMatch(/data-testid="pokedex-detail-tab-pets"/);
    expect(pokedexSrc).toMatch(/data-testid="pokedex-detail-tab-skills"/);
    expect(pokedexSrc).toMatch(/role="tablist"/);
    expect(pokedexSrc).toMatch(/role="tabpanel"/);
    expect(cssNoComments).toMatch(
      /\.pokedex-detail-topbar\s*\{[^}]*display:\s*flex[^}]*justify-content:\s*space-between/,
    );
    expect(cssNoComments).toMatch(
      /\.pokedex-detail-tab-thumb\s*\{[^}]*transition:\s*transform\s+320ms\s+cubic-bezier/,
    );
    expect(cssNoComments).toMatch(
      /\.pokedex-detail-tabs\[data-active="skills"\]\s+\.pokedex-detail-tab-thumb\s*\{[^}]*transform:\s*translateX\(100%\)/,
    );
  });
});

describe('图鉴响应式合同（2026-12-26 用户验收反馈：宽屏最多 6 列 + 横屏避让左侧主导航）', () => {
  const idx = (needle: string) => cssNoComments.indexOf(needle);

  it('卡片网格按容器宽度分档封顶：只在原本会排到第 7 列的 rem/gap 阈值才切成 6 等分', () => {
    // 阈值算术：n 列刚好排满需要 n×min + (n−1)×gap，第 7 列出现的最小宽度
    expect(7 * 6.25 + 6 * 0.5).toBeCloseTo(46.75, 5); // ≥460px 档：min 6.25rem / gap 0.5rem
    expect(7 * 7.5 + 6 * 0.6).toBeCloseTo(56.1, 5); // ≥600px 档：min 7.5rem / gap 0.6rem
    expect(7 * 6.25 + 6 * 0.45).toBeCloseTo(46.45, 5); // 矮横屏档：min 6.25rem / gap 0.45rem

    const sixColCap = (threshold: string) =>
      new RegExp(
        `@container pokedex \\(min-width:\\s*${threshold.replace('.', '\\.')}rem\\)\\s*\\{\\s*\\.pokedex-grid\\s*\\{[^}]*grid-template-columns:\\s*repeat\\(6,\\s*minmax\\(0,\\s*1fr\\)\\)`,
      );
    expect(cssNoComments).toMatch(sixColCap('46.75'));
    expect(cssNoComments).toMatch(sixColCap('56.1'));
    expect(cssNoComments).toMatch(sixColCap('46.45'));

    // 级联顺序：460 档 auto-fill → 46.75 封顶 → 600 档 auto-fill → 56.1 封顶 → 矮横屏 auto-fill（在文件最后）
    const idx460 = idx('@container pokedex (min-width: 460px)');
    const idxCap4675 = idx('@container pokedex (min-width: 46.75rem)');
    const idx600 = idx('@container pokedex (min-width: 600px)');
    const idxCap561 = idx('@container pokedex (min-width: 56.1rem)');
    const idxShort = idx('@media (orientation: landscape) and (max-height: 540px)');
    expect(idx460).toBeGreaterThan(-1);
    expect(idxCap4675).toBeGreaterThan(idx460);
    expect(idx600).toBeGreaterThan(idxCap4675);
    expect(idxCap561).toBeGreaterThan(idx600);
    expect(idxShort).toBeGreaterThan(idxCap561);

    // 矮横屏块内部：保留动态 auto-fill（窄容器自然落 2 列，不硬抬成 3 列），其后只有 46.45rem 的 6 列封顶，
    // 防止最后的 auto-fill 把上限冲回 7 列以上
    const shortBlock = cssNoComments.slice(idxShort, idx('@container pokedex (max-width: 359px)'));
    const shortAuto = shortBlock.indexOf('repeat(auto-fill, minmax(6.25rem, 1fr))');
    expect(shortAuto).toBeGreaterThan(-1);
    expect(shortBlock).toMatch(
      /@container pokedex \(min-width:\s*46\.45rem\)\s*\{\s*\.pokedex-grid\s*\{[^}]*repeat\(6,\s*minmax\(0,\s*1fr\)\)/,
    );
    expect(shortBlock.indexOf('repeat(6, minmax(0, 1fr))')).toBeGreaterThan(shortAuto);
    // 475px 以下不写死列数：667×375 展开右栏后主内容约 239–265px，强行 3 列会把卡片压到装不下头像
    expect(shortBlock).not.toMatch(/max-width:\s*19\.65rem/);
    expect(shortBlock).not.toContain('repeat(3, minmax(0, 1fr))');

    // 不按卡片数量（:has 第 7 张）切列：48 张卡时 :has 恒真，窄容器会被硬挤成 6 列
    expect(cssNoComments).not.toMatch(/\.pokedex-grid[^{]*:has\(/);
  });

  it('横屏外层壳左留 7rem 让开固定主导航（6.2rem），列表态（嵌套 .pokedex-main）与详情态同时生效；竖屏不加', () => {
    // 左侧主导航：横屏固定 6.2rem 宽，z-index 压在所有主内容之上
    expect(cssNoComments).toMatch(
      /div\.sticky\.top-0\s*\{[^}]*position:\s*fixed;[^}]*width:\s*6\.2rem;[^}]*z-index:\s*60/,
    );
    // 7rem 比 6.2rem 多留 0.8rem 余量（与 MyPets 的通用横屏主区内边距一致）
    expect(7).toBeGreaterThanOrEqual(6.2);

    // 列表态的 .pokedex-main.collection-main 嵌在 .collection-layout 内，不是 main 的直接子节点：
    // 所以左偏移必须落在横屏外层壳 main.pokedex-page 上，否则 `main > .pokedex-main` 规则漏掉列表卡片。
    expect(pokedexSrc.indexOf('collection-layout pokedex-layout')).toBeGreaterThan(-1);
    expect(pokedexSrc.indexOf('pokedex-main collection-main')).toBeGreaterThan(
      pokedexSrc.indexOf('collection-layout pokedex-layout'),
    );

    const outerRule =
      /@media \(orientation:\s*landscape\)\s*\{\s*main\.pokedex-page\[data-testid="pokedex"\]\s*\{([^}]*)\}/.exec(
        cssNoComments,
      );
    expect(outerRule).not.toBeNull();
    const outerDecls = outerRule![1];
    // 仍是固定视口壳：高 100dvh、隐藏溢出、自身不滚
    expect(outerDecls).toMatch(/height:\s*100dvh/);
    expect(outerDecls).toMatch(/overflow:\s*hidden/);
    // 左留 7rem，border-box 让这 7rem 算在 max-width:1680px / 视口宽之内，不向右溢出
    expect(outerDecls).toMatch(/box-sizing:\s*border-box/);
    expect(outerDecls).toMatch(/padding:\s*0\s*;[\s\S]*padding-left:\s*7rem\s*;/);
    expect(outerDecls).not.toMatch(/padding-left:\s*0(?:px|rem)?\s*;/);

    const landscapePokedex =
      /@media \(orientation:\s*landscape\)\s*\{\s*main\.pokedex-page\[data-testid="pokedex"\]\s*\{[^}]*max-width:\s*1680px[\s\S]*?main\.pokedex-page\[data-testid="pokedex"\]\s*>\s*\.pokedex-main\s*\{([^}]*)\}/.exec(
        cssNoComments,
      );
    expect(landscapePokedex).not.toBeNull();
    const mainRule = landscapePokedex![1];
    // 保持已验收能力：内层滚动、独立 overscroll、撑满视口高
    expect(mainRule).toMatch(/height:\s*100dvh/);
    expect(mainRule).toMatch(/overflow-y:\s*auto/);
    expect(mainRule).toMatch(/overscroll-behavior:\s*contain/);
    // 内层保留原有对称内边距（详情态），不重复叠加 7rem（列表态本就不匹配这条直接子节点规则）
    expect(mainRule).toMatch(/padding:\s*0\.55rem\s+0\.85rem\s+1\.25rem\s*;/);
    expect(mainRule).not.toMatch(/padding-left/);

    // 矮横屏块只收 top/bottom 间距，不能用 padding 简写或 padding-left 把 7rem 冲掉
    const shortMain =
      /@media \(orientation:\s*landscape\) and \(max-height:\s*540px\)[\s\S]*?main\.pokedex-page\[data-testid="pokedex"\]\s*>\s*\.pokedex-main\s*\{([^}]*)\}/.exec(
        cssNoComments,
      );
    expect(shortMain).not.toBeNull();
    expect(shortMain![1]).toMatch(/padding-top:/);
    expect(shortMain![1]).toMatch(/padding-bottom:/);
    expect(shortMain![1]).not.toMatch(/padding-left/);
    expect(shortMain![1]).not.toMatch(/padding\s*:/);

    // 竖屏宽屏规则只设左右 1.25rem，不加 7rem 主导航偏移
    const portraitRule =
      /@media \(orientation:\s*portrait\) and \(min-width:\s*768px\)\s*\{\s*main\.pokedex-page\[data-testid="pokedex"\]\s*\{([^}]*)\}/.exec(
        cssNoComments,
      );
    expect(portraitRule).not.toBeNull();
    expect(portraitRule![1]).not.toMatch(/padding-left:\s*7rem/);
  });
});
