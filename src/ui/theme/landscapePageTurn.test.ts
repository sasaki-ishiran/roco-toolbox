import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

/**
 * 2026-12-28 横屏页面切换动画（用户口径：前 45° 0.08s，后 45° 0.40s）。
 * 只看 index.css（jsdom 不解析 @media/orientation），真实浏览器由 Playwright 复核。
 */
const rawCss = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8');
const css = rawCss.replace(/\r\n/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '');

function keyframes(name: string): string {
  const match = new RegExp(`@keyframes ${name}\\s*\\{([\\s\\S]*?)\\n\\}`).exec(css);
  expect(match, `缺少 @keyframes ${name}`).not.toBeNull();
  return match?.[1] ?? '';
}

function landscapeBlock(): string {
  const start = css.indexOf('@media (orientation: landscape) {\n  .roco-page-in[data-nav-dir=\'forward\']');
  expect(start, '缺少横屏页面切换 media 块').toBeGreaterThanOrEqual(0);
  let depth = 0;
  for (let i = css.indexOf('{', start); i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    if (css[i] === '}') {
      depth -= 1;
      if (depth === 0) return css.slice(start, i + 1);
    }
  }
  throw new Error('横屏页面切换 media 块未闭合');
}

describe('横屏页面切换动画 CSS', () => {
  test('forward：右缘铰点，-90° → -45°(16.6667%) → 0°，重播用 backwards', () => {
    const block = landscapeBlock();
    expect(block).toContain(".roco-page-in[data-nav-dir='forward'] {\n    transform-origin: right center;\n    animation: roco-page-in-landscape-forward 480ms linear backwards;\n  }");

    const frames = keyframes('roco-page-in-landscape-forward');
    expect(frames).toMatch(/from\s*\{\s*transform:\s*perspective\(1200px\)\s*rotateY\(-90deg\);\s*\}/);
    expect(frames).toMatch(/16\.6667%\s*\{\s*transform:\s*perspective\(1200px\)\s*rotateY\(-45deg\);\s*\}/);
    expect(frames).toMatch(/to\s*\{\s*transform:\s*perspective\(1200px\)\s*rotateY\(0deg\);\s*\}/);
  });

  test('backward：左缘铰点，+90° → +45°(16.6667%) → 0°', () => {
    const block = landscapeBlock();
    expect(block).toContain(".roco-page-in[data-nav-dir='backward'] {\n    transform-origin: left center;\n    animation: roco-page-in-landscape-backward 480ms linear backwards;\n  }");

    const frames = keyframes('roco-page-in-landscape-backward');
    expect(frames).toMatch(/from\s*\{\s*transform:\s*perspective\(1200px\)\s*rotateY\(90deg\);\s*\}/);
    expect(frames).toMatch(/16\.6667%\s*\{\s*transform:\s*perspective\(1200px\)\s*rotateY\(45deg\);\s*\}/);
    expect(frames).toMatch(/to\s*\{\s*transform:\s*perspective\(1200px\)\s*rotateY\(0deg\);\s*\}/);
  });

  test('时间：总 480ms，第一段 80ms(0.08s)、第二段 400ms(0.40s)，两段线性', () => {
    const block = landscapeBlock();
    expect(block).toContain('roco-page-in-landscape-forward 480ms linear backwards');
    expect(block).toContain('roco-page-in-landscape-backward 480ms linear backwards');
    for (const name of ['roco-page-in-landscape-forward', 'roco-page-in-landscape-backward']) {
      const percent = Number(/([\d.]+)%\s*\{[^}]*rotateY/.exec(keyframes(name))?.[1]);
      expect(percent).toBeCloseTo((0.08 / 0.48) * 100, 3);
      const firstMs = 480 * (percent / 100);
      const secondMs = 480 - firstMs;
      expect(firstMs).toBeCloseTo(80, 1);
      expect(secondMs).toBeCloseTo(400, 1);
    }
  });

  test('横屏里轻柔档仍只淡入、关闭档仍无动画（高优先级压回）', () => {
    const block = landscapeBlock();
    expect(block).toContain("html[data-motion='soft'] .roco-page-in[data-nav-dir='forward']");
    expect(block).toContain("html[data-motion='soft'] .roco-page-in[data-nav-dir='backward']");
    expect(block).toMatch(/html\[data-motion='soft'\][^{]*\{\s*animation:\s*roco-page-in-soft var\(--mo-tab\) ease-out backwards;\s*\}/);
    expect(block).toMatch(/html\[data-motion='off'\][^{]*\{\s*animation:\s*none;\s*\}/);

    // 竖屏原有滑入/淡入规则必须保留（横屏动画只追加在 media 里）
    expect(css).toContain(".roco-page-in[data-nav-dir='forward'] { animation-name: roco-page-in-forward; }");
    expect(css).toContain(".roco-page-in[data-nav-dir='backward'] { animation-name: roco-page-in-backward; }");
    expect(css).toContain("html[data-motion='soft'] .roco-page-in { animation-name: roco-page-in-soft; }");
    expect(css).toContain("html[data-motion='off'] .roco-page-in { animation: none; }");
  });
});
